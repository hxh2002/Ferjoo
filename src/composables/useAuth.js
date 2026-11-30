import { ref } from 'vue';
import { hasSupabaseConfig, supabase } from '../lib/supabase.js';
import { getCurrentSession, getProfile, signOut as serviceSignOut } from '../services/auth.service.js';
import { removeHeightPush } from '../services/web-push.service.js';
import { READ_TTL, clearReadCache, peekReadCache, primeReadCache, readCacheKey } from '../lib/read-cache.js';
import { readStoredSessionUser } from '../lib/session-user.js';

const user = ref(null);
const profile = ref(null);
const ready = ref(false);
let initPromise = null;
let subscribed = false;

const profileKey = (userId) => readCacheKey(['profile', userId]);

function persistedProfile(value) {
  if (!value || value.id !== user.value?.id) return null;
  // 邀请码只在当次读取后留在内存里，不写进页面缓存。
  const rest = { ...value };
  delete rest.invite_code;
  return rest;
}

function hydrateProfile(userId) {
  const saved = peekReadCache(profileKey(userId), { stale: true });
  if (saved?.id === userId) profile.value = saved;
}

function rememberProfile(value) {
  const next = persistedProfile(value);
  if (next) primeReadCache(profileKey(next.id), next, { ttl: READ_TTL.profile, persist: true });
}

function revokePush() {
  if (typeof navigator === 'undefined') return;
  void navigator.serviceWorker?.getRegistration?.('/').then(async (registration) => {
    const subscription = await registration?.pushManager?.getSubscription();
    await subscription?.unsubscribe();
  }).catch(() => {});
}

// 只有真正离开一个已登录账号时才清缓存和推送。null → 用户（冷启动恢复、首次登录）不能把刚恢复的页面缓存清掉。
function adoptUser(nextUser) {
  const previousId = user.value?.id || '';
  const nextId = nextUser?.id || '';
  if (previousId && previousId !== nextId) {
    profile.value = null;
    clearReadCache();
    revokePush();
  }
  user.value = nextUser || null;
  if (nextId) hydrateProfile(nextId);
  else profile.value = null;
}

async function loadProfile() {
  const userId = user.value?.id;
  if (!userId || !hasSupabaseConfig) {
    if (!userId) profile.value = null;
    return;
  }
  try {
    const nextProfile = await getProfile(userId);
    if (user.value?.id !== userId) return;
    if (nextProfile?.id === userId) {
      profile.value = nextProfile;
      rememberProfile(nextProfile);
    }
  } catch {
    // 网络失败时保留同一账号上次的资料，避免刷新后名字和头像先变成空。
    if (user.value?.id === userId && profile.value?.id !== userId) profile.value = null;
  }
}

async function syncSession() {
  let session = null;
  try {
    session = await getCurrentSession();
  } catch {
    // 刷新令牌时的瞬时失败不应当把仍在本地的会话判成登出。
    if (user.value?.id && readStoredSessionUser()?.id === user.value.id) {
      ready.value = true;
      void loadProfile();
      return null;
    }
    session = null;
  }
  adoptUser(session?.user || null);
  ready.value = true;
  if (user.value) void loadProfile();
  return session;
}

function subscribe() {
  if (!supabase || subscribed) return;
  subscribed = true;
  supabase.auth.onAuthStateChange((_event, nextSession) => {
    const nextUser = nextSession?.user || null;
    const previousId = user.value?.id || '';
    // 非登出事件，或本地会话还在：忽略一次空会话，避免刷新令牌的竞态把人踢下线。
    if (!nextUser && previousId && (_event !== 'SIGNED_OUT' || readStoredSessionUser()?.id === previousId)) return;
    adoptUser(nextUser);
    if (nextUser?.id && profile.value?.id !== nextUser.id) setTimeout(() => { loadProfile(); }, 0);
  });
}

async function init() {
  if (initPromise) return initPromise;
  const pending = (async () => {
    await syncSession();
    subscribe();
  })();
  initPromise = pending;
  pending.catch(() => { if (initPromise === pending) initPromise = null; });
  return pending;
}

async function refreshProfile() {
  await loadProfile();
}

async function logout() {
  try { await removeHeightPush(); } catch { /* Always complete auth logout after revoking the browser subscription. */ }
  await serviceSignOut();
  adoptUser(null);
  ready.value = true;
  clearReadCache();
}

const storedUser = readStoredSessionUser();
if (storedUser) {
  user.value = storedUser;
  hydrateProfile(storedUser.id);
}

export function useAuth() {
  return { user, profile, ready, init, syncSession, refreshProfile, logout, configured: hasSupabaseConfig };
}
