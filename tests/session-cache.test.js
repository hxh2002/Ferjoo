#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clearReadCache, peekReadCache, primeReadCache, readCacheKey } from '../src/lib/read-cache.js';
import { readStoredSessionUser } from '../src/lib/session-user.js';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const auth = read('src/composables/useAuth.js');
const router = read('src/router/index.js');
const session = read('src/services/auth.service.js');

assert.match(auth, /onAuthStateChange\(\(_event, nextSession\)/);
assert.doesNotMatch(auth, /onAuthStateChange\(async/);
assert.match(auth, /previousId && previousId !== nextId/, 'cache and push are dropped only when leaving an account');
assert.match(auth, /void loadProfile\(\)/, 'profile refresh does not block the first paint');
assert.doesNotMatch(auth, /await loadProfile\(\);\s*ready\.value = true/);
assert.match(auth, /delete rest\.invite_code/, 'invite codes stay out of the page cache');
assert.match(session, /if \(data\?\.session\) return data\.session/);
assert.match(session, /if \(error\) return null/);
assert.match(router, /void auth\.init\(\)/);
assert.match(router, /authScreen\) return auth\.user\.value \? accountDestination/);
assert.match(router, /profile\.value\?\.role !== 'A'/);
assert.match(read('src/services/mobile-device.service.js'), /listDevices: \(userId\) => cachedRead\([\s\S]*persist: true/);
assert.match(read('src/services/care.service.js'), /ttl: READ_TTL\.starter, persist: true/);
assert.match(read('src/services/starter-device.service.js'), /ttl: READ_TTL\.links, persist: true/);
assert.match(read('src/services/admin.service.js'), /readCacheKey\(\['admin', userId, \.\.\.parts\]\)/);
assert.match(read('src/services/admin.service.js'), /invalidateReadCache\('admin'\)/);
assert.match(read('src/components/MobileShell.vue'), /\['MobileDeviceHome', 'MobileDiary', 'MobileMe'\]/);

const store = new Map();
globalThis.localStorage = {
  get length() { return store.size; },
  key(index) { return [...store.keys()][index] ?? null; },
  getItem(key) { return store.get(key) ?? null; },
  setItem(key, value) { store.set(key, String(value)); },
  removeItem(key) { store.delete(key); }
};

try {
  clearReadCache();
  store.set('sb-ferjoo-auth-token-code-verifier', JSON.stringify({ refresh_token: 'verifier', user: { id: 'verifier' } }));
  store.set('unrelated', 'keep-me');
  assert.equal(readStoredSessionUser(), null, 'a verifier or a session without a refresh token is not a login');

  store.set('sb-ferjoo-auth-token', JSON.stringify({
    access_token: 'secret-access',
    refresh_token: 'secret-refresh',
    user: { id: 'user-a', email: 'a@example.com', app_metadata: { provider: 'email' } }
  }));
  const restored = readStoredSessionUser();
  assert.deepEqual(restored, { id: 'user-a', email: 'a@example.com' });
  assert.equal(JSON.stringify(restored).includes('secret'), false, 'restored identity does not copy tokens');

  primeReadCache(readCacheKey(['profile', 'user-a']), { id: 'user-a', display_name: '甲', role: 'U' }, { persist: true });
  primeReadCache(readCacheKey(['profile', 'user-b']), { id: 'user-b', display_name: '乙', role: 'A' }, { persist: true });
  assert.equal(peekReadCache(readCacheKey(['profile', 'user-a']), { stale: true }).display_name, '甲');
  assert.equal(peekReadCache(readCacheKey(['profile', 'user-b']), { stale: true }).role, 'A');
  assert.notEqual(peekReadCache(readCacheKey(['profile', 'user-a']), { stale: true }).id, 'user-b');

  const adminKey = (userId) => readCacheKey(['admin', userId, 'users', '', 'all', 0]);
  primeReadCache(adminKey('user-a'), { rows: [{ id: 'row-a' }], total: 1, page: 0 }, { persist: true });
  primeReadCache(adminKey('user-b'), { rows: [{ id: 'row-b' }], total: 1, page: 0 }, { persist: true });
  const visibleAdmin = (userId) => peekReadCache(adminKey(userId), { stale: true });
  assert.equal(visibleAdmin(readStoredSessionUser().id).rows[0].id, 'row-a', 'admin cache is read with the stored account id');
  assert.equal(visibleAdmin('user-b').rows[0].id, 'row-b');

  store.set('sb-ferjoo-auth-token', JSON.stringify({
    access_token: 'secret-access-b',
    refresh_token: 'secret-refresh-b',
    user: { id: 'user-b', email: 'b@example.com' }
  }));
  assert.equal(readStoredSessionUser().id, 'user-b');
  assert.equal(visibleAdmin(readStoredSessionUser().id).rows[0].id, 'row-b', 'switching accounts does not reveal the previous admin page');

  clearReadCache();
  assert.equal(visibleAdmin('user-a'), undefined, 'logout removes persisted admin pages');
  assert.equal(peekReadCache(readCacheKey(['profile', 'user-a']), { stale: true }), undefined, 'logout removes persisted profiles');
  assert.equal(store.get('unrelated'), 'keep-me', 'logout does not touch unrelated storage');
  assert.equal(store.has('sb-ferjoo-auth-token'), true, 'page cache cleanup does not delete the auth client session');
} finally {
  clearReadCache();
  delete globalThis.localStorage;
}

console.log('session cache: boot identity, per-account profile/admin cache and logout cleanup passed');
