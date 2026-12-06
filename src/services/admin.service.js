import { hasSupabaseConfig, supabase } from '../lib/supabase.js';
import { ADMIN_PAGE_SIZE, adminErrorMessage, ilikeTerm } from '../lib/admin-access.js';
import { READ_TTL, cachedRead, invalidateReadCache, peekReadCache, readCacheKey } from '../lib/read-cache.js';
import { readStoredSessionUser } from '../lib/session-user.js';
import { ANALYTICS_SUMMARY_LIMIT, analyticsFilter, summarizeAnalytics } from '../lib/analytics-report.js';
import { pickLatestPerBucket } from './device.service.js';
import { roundDeviceWindows } from '../lib/round-device-attribution.js';

const USER_FIELDS = 'id, system_user_id, role, is_super_admin, email, display_name, created_at, invite_quota, invited_count, invited_by, gender, birth_date, profile_identity';
const DEVICE_FIELDS = 'device_id, name, model, firmware_version, bind_code, last_seen_at, created_at, updated_at';
const MEASUREMENT_FIELDS = 'id, recorded_at, temperature_c, height_mm, height_delta_mm, humidity_percent, battery_percent, mode, sensor_error';
const MEASUREMENT_PAGE = 1000;
const MEASUREMENT_MAX_PAGES = 60;

// 后台列表按当前登录账号分开缓存，避免换号后看到上一位管理员的页。
const adminParts = {
  overview: () => ['overview'],
  users: ({ query = '', role = 'all', page = 0 } = {}) => ['users', query, role, page],
  bindings: ({ query = '', page = 0 } = {}) => ['bindings', query, page],
  starterLinks: ({ query = '', active = 'active', page = 0 } = {}) => ['starter-links', query, active, page],
  rounds: ({ query = '', status = 'all', page = 0 } = {}) => ['rounds', query, status, page],
  devices: ({ query = '', presence = 'all', page = 0 } = {}) => ['devices', query, presence, page],
  starters: ({ query = '', archived = 'active', page = 0 } = {}) => ['starters', query, archived, page],
  diagnoses: ({ query = '', page = 0 } = {}) => ['diagnoses', query, page],
  feedback: ({ query = '', page = 0 } = {}) => ['feedback', query, page],
  inquiries: ({ query = '', page = 0 } = {}) => ['inquiries', query, page]
};

function adminCacheKey(parts) {
  const userId = readStoredSessionUser()?.id || '';
  return userId ? readCacheKey(['admin', userId, ...parts]) : '';
}

function cachedAdmin(parts, loader) {
  const key = adminCacheKey(parts);
  if (!key) return loader();
  return cachedRead(key, loader, { ttl: READ_TTL.records, persist: true, cacheable: (value) => value != null });
}

export function peekAdminList(kind, args) {
  const build = adminParts[kind];
  const key = build ? adminCacheKey(build(args)) : '';
  return key ? peekReadCache(key, { stale: true }) : undefined;
}

function wroteAdmin() {
  invalidateReadCache('admin');
}

function requireClient() {
  if (!hasSupabaseConfig || !supabase) throw new Error('Supabase 尚未配置。');
  return supabase;
}

async function run(operation) {
  try {
    return await operation();
  } catch (error) {
    const wrapped = new Error(adminErrorMessage(error));
    wrapped.cause = error;
    throw wrapped;
  }
}

async function assertAdmin(client) {
  const userResult = await client.auth.getUser();
  if (userResult.error) throw userResult.error;
  const userId = userResult.data.user?.id;
  if (!userId) {
    const error = new Error('AUTH_REQUIRED');
    error.code = 'PGRST301';
    throw error;
  }
  const result = await client.from('profiles').select('id, role, is_super_admin').eq('id', userId).single();
  if (result.error) throw result.error;
  if (result.data.role !== 'A') {
    const error = new Error('FORBIDDEN');
    error.code = '42501';
    throw error;
  }
  return result.data;
}

function assertSuper(actor) {
  if (!actor.is_super_admin) {
    const error = new Error('FORBIDDEN');
    error.code = '42501';
    throw error;
  }
}

function pageWindow(page) {
  const safePage = Number.isInteger(page) && page > 0 ? page : 0;
  const from = safePage * ADMIN_PAGE_SIZE;
  return { page: safePage, from, to: from + ADMIN_PAGE_SIZE - 1 };
}

function paged(rows, count, page) {
  return { rows: rows || [], total: count || 0, page };
}

async function profilesByIds(client, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const { data, error } = await client.from('profiles').select('id, system_user_id, display_name, email, role, is_super_admin').in('id', unique);
  if (error) throw error;
  return new Map((data || []).map((row) => [row.id, row]));
}

async function startersByIds(client, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const { data, error } = await client.from('starters').select('id, name, archived_at, user_id').in('id', unique);
  if (error) throw error;
  return new Map((data || []).map((row) => [row.id, row]));
}

async function devicesByIds(client, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const { data, error } = await client.from('devices').select(DEVICE_FIELDS).in('device_id', unique);
  if (error) throw error;
  return new Map((data || []).map((row) => [row.device_id, row]));
}

async function matchingProfileIds(client, term) {
  const { data, error } = await client
    .from('profiles')
    .select('id')
    .or(`email.ilike.%${term}%,display_name.ilike.%${term}%,system_user_id.ilike.%${term}%`)
    .limit(100);
  if (error) throw error;
  return (data || []).map((row) => row.id);
}

async function matchingStarterIds(client, term) {
  const { data, error } = await client.from('starters').select('id').ilike('name', `%${term}%`).limit(100);
  if (error) throw error;
  return (data || []).map((row) => row.id);
}

async function matchingDeviceIds(client, term) {
  const { data, error } = await client.from('devices').select('device_id').or(`device_id.ilike.%${term}%,name.ilike.%${term}%`).limit(100);
  if (error) throw error;
  return (data || []).map((row) => row.device_id);
}

function applyIdSearch(query, term, groups) {
  if (!term) return { query, empty: false };
  const parts = groups.filter((group) => group.ids.length).map((group) => `${group.column}.in.(${group.ids.join(',')})`);
  if (!parts.length) return { query, empty: true };
  return { query: query.or(parts.join(',')), empty: false };
}

export function fetchOverview() {
  return cachedAdmin(adminParts.overview(), () => run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const { data, error } = await client.rpc('admin_overview');
    if (error) throw error;
    return data || {};
  }));
}

export function listUsers({ query = '', role = 'all', page = 0 } = {}) {
  return cachedAdmin(adminParts.users({ query, role, page }), () => run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const window = pageWindow(page);
    const term = ilikeTerm(query);
    let request = client.from('profiles').select(USER_FIELDS, { count: 'exact' });
    if (role === 'A' || role === 'U') request = request.eq('role', role);
    if (term) request = request.or(`email.ilike.%${term}%,display_name.ilike.%${term}%,system_user_id.ilike.%${term}%`);
    const { data, error, count } = await request.order('created_at', { ascending: false }).range(window.from, window.to);
    if (error) throw error;
    return paged(data, count, window.page);
  }));
}

export function getUser(userId) {
  return run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const { data: profile, error } = await client.from('profiles').select(USER_FIELDS).eq('id', userId).maybeSingle();
    if (error) throw error;
    if (!profile) {
      const missing = new Error('NOT_FOUND');
      throw missing;
    }
    const [members, starters, feedings, inviter] = await Promise.all([
      client.from('device_members').select('device_id, role, created_at').eq('user_id', userId).order('created_at', { ascending: false }),
      client.from('starters').select('id, name, created_at, archived_at').eq('user_id', userId).order('created_at', { ascending: false }),
      client.from('care_records').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('kind', 'feeding'),
      profile.invited_by
        ? client.from('profiles').select('id, system_user_id, display_name, email').eq('id', profile.invited_by).maybeSingle()
        : Promise.resolve({ data: null, error: null })
    ]);
    if (members.error) throw members.error;
    if (starters.error) throw starters.error;
    if (feedings.error) throw feedings.error;
    if (inviter.error) throw inviter.error;
    const devices = await devicesByIds(client, (members.data || []).map((row) => row.device_id));
    return {
      profile,
      inviter: inviter.data,
      feedingCount: feedings.count || 0,
      starters: starters.data || [],
      bindings: (members.data || []).map((row) => ({ ...row, device: devices.get(row.device_id) || null }))
    };
  });
}

export function setUserRole(userId, role) {
  return run(async () => {
    const client = requireClient();
    assertSuper(await assertAdmin(client));
    const { data, error } = await client.rpc('admin_set_role', { p_user_id: userId, p_role: role });
    if (error) throw error;
    wroteAdmin();
    return data;
  });
}

export function createAccount({ email, password, displayName }) {
  return run(async () => {
    const client = requireClient();
    assertSuper(await assertAdmin(client));
    const { data, error } = await client.rpc('admin_create_account', {
      p_email: String(email || '').trim(),
      p_password: password,
      p_display_name: String(displayName || '').trim() || null
    });
    if (error) throw error;
    wroteAdmin();
    return data;
  });
}

export function listBindings({ query = '', page = 0 } = {}) {
  return cachedAdmin(adminParts.bindings({ query, page }), () => run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const window = pageWindow(page);
    const term = ilikeTerm(query);
    let request = client.from('device_members').select('device_id, user_id, role, created_at', { count: 'exact' });
    if (term) {
      const [userIds, deviceIds] = await Promise.all([matchingProfileIds(client, term), matchingDeviceIds(client, term)]);
      const applied = applyIdSearch(request, term, [{ column: 'user_id', ids: userIds }, { column: 'device_id', ids: deviceIds }]);
      if (applied.empty) return paged([], 0, window.page);
      request = applied.query;
    }
    const { data, error, count } = await request.order('created_at', { ascending: false }).range(window.from, window.to);
    if (error) throw error;
    const [profiles, devices] = await Promise.all([
      profilesByIds(client, (data || []).map((row) => row.user_id)),
      devicesByIds(client, (data || []).map((row) => row.device_id))
    ]);
    return paged((data || []).map((row) => ({
      ...row,
      profile: profiles.get(row.user_id) || null,
      device: devices.get(row.device_id) || null
    })), count, window.page);
  }));
}

export function listStarterLinks({ query = '', active = 'active', page = 0 } = {}) {
  return cachedAdmin(adminParts.starterLinks({ query, active, page }), () => run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const window = pageWindow(page);
    const term = ilikeTerm(query);
    let request = client.from('starter_device_links').select('id, starter_id, device_id, user_id, active_from, active_to, created_at', { count: 'exact' });
    if (active === 'active') request = request.is('active_to', null);
    if (active === 'ended') request = request.not('active_to', 'is', null);
    if (term) {
      const [userIds, deviceIds, starterIds] = await Promise.all([
        matchingProfileIds(client, term),
        matchingDeviceIds(client, term),
        matchingStarterIds(client, term)
      ]);
      const applied = applyIdSearch(request, term, [
        { column: 'user_id', ids: userIds },
        { column: 'device_id', ids: deviceIds },
        { column: 'starter_id', ids: starterIds }
      ]);
      if (applied.empty) return paged([], 0, window.page);
      request = applied.query;
    }
    const { data, error, count } = await request.order('active_from', { ascending: false }).range(window.from, window.to);
    if (error) throw error;
    const [profiles, devices, starters] = await Promise.all([
      profilesByIds(client, (data || []).map((row) => row.user_id)),
      devicesByIds(client, (data || []).map((row) => row.device_id)),
      startersByIds(client, (data || []).map((row) => row.starter_id))
    ]);
    return paged((data || []).map((row) => ({
      ...row,
      profile: profiles.get(row.user_id) || null,
      device: devices.get(row.device_id) || null,
      starter: starters.get(row.starter_id) || null
    })), count, window.page);
  }));
}

export function listRounds({ query = '', status = 'all', page = 0 } = {}) {
  return cachedAdmin(adminParts.rounds({ query, status, page }), () => run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const window = pageWindow(page);
    const { data, error } = await client.rpc('admin_list_rounds', {
      p_query: String(query || '').trim().slice(0, 80),
      p_status: status === 'active' || status === 'closed' ? status : 'all',
      p_limit: ADMIN_PAGE_SIZE,
      p_offset: window.from
    });
    if (error) throw error;
    return { rows: data?.rows || [], total: data?.total || 0, page: window.page };
  }));
}

export function getRound(id) {
  return run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const { data, error } = await client.rpc('admin_get_round', { p_id: id });
    if (error) throw error;
    return data;
  });
}

export function listDevices({ query = '', presence = 'all', page = 0 } = {}) {
  return cachedAdmin(adminParts.devices({ query, presence, page }), () => run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const window = pageWindow(page);
    const term = ilikeTerm(query);
    const cutoff = new Date(Date.now() - 40 * 60 * 1000).toISOString();
    let request = client.from('devices').select(DEVICE_FIELDS, { count: 'exact' });
    if (presence === 'online') request = request.gte('last_seen_at', cutoff);
    if (presence === 'offline') request = request.lt('last_seen_at', cutoff);
    if (presence === 'never') request = request.is('last_seen_at', null);
    if (term) request = request.or(`device_id.ilike.%${term}%,name.ilike.%${term}%`);
    const { data, error, count } = await request.order('created_at', { ascending: false }).range(window.from, window.to);
    if (error) throw error;
    const ids = (data || []).map((row) => row.device_id);
    let memberRows = [];
    if (ids.length) {
      const members = await client.from('device_members').select('device_id').in('device_id', ids);
      if (members.error) throw members.error;
      memberRows = members.data || [];
    }
    const counts = new Map();
    for (const row of memberRows) counts.set(row.device_id, (counts.get(row.device_id) || 0) + 1);
    return paged((data || []).map((row) => ({ ...row, member_count: counts.get(row.device_id) || 0 })), count, window.page);
  }));
}

export function getDevice(deviceId) {
  return run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const [device, members, links, latest] = await Promise.all([
      client.from('devices').select(DEVICE_FIELDS).eq('device_id', deviceId).maybeSingle(),
      client.from('device_members').select('device_id, user_id, role, created_at').eq('device_id', deviceId).order('created_at', { ascending: true }),
      client.from('starter_device_links').select('id, starter_id, user_id, active_from, active_to').eq('device_id', deviceId).order('active_from', { ascending: false }).limit(20),
      client.from('device_latest_measurements').select('device_id, recorded_at, temperature_c, height_mm, humidity_percent, battery_percent').eq('device_id', deviceId).maybeSingle()
    ]);
    if (device.error) throw device.error;
    if (!device.data) throw new Error('NOT_FOUND');
    if (members.error) throw members.error;
    if (links.error) throw links.error;
    if (latest.error) throw latest.error;
    const [profiles, starters] = await Promise.all([
      profilesByIds(client, [...(members.data || []), ...(links.data || [])].map((row) => row.user_id)),
      startersByIds(client, (links.data || []).map((row) => row.starter_id))
    ]);
    return {
      device: device.data,
      latest: latest.data,
      members: (members.data || []).map((row) => ({ ...row, profile: profiles.get(row.user_id) || null })),
      links: (links.data || []).map((row) => ({
        ...row,
        profile: profiles.get(row.user_id) || null,
        starter: starters.get(row.starter_id) || null
      }))
    };
  });
}

export function renameDevice(deviceId, name) {
  return run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const next = String(name || '').trim();
    if (next.length > 80) throw new Error('INVALID_NAME');
    const { data, error } = await client.from('devices').update({ name: next || null }).eq('device_id', deviceId).select('device_id, name').single();
    if (error) throw error;
    wroteAdmin();
    invalidateReadCache('device');
    return data;
  });
}

function parseBound(value) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? time : NaN;
}

function rangesOverlap(fromA, toA, fromB, toB) {
  return Number.isFinite(fromA) && Number.isFinite(fromB) && toA > fromB && toB > fromA;
}

async function listAdminMeasurements(client, deviceId, { from, to }) {
  const rows = [];
  let truncated = false;
  let page = 0;
  for (; page < MEASUREMENT_MAX_PAGES; page += 1) {
    let query = client
      .from('device_measurements')
      .select(MEASUREMENT_FIELDS)
      .eq('device_id', deviceId)
      .order('recorded_at', { ascending: true })
      .order('id', { ascending: true })
      .range(page * MEASUREMENT_PAGE, page * MEASUREMENT_PAGE + MEASUREMENT_PAGE - 1);
    if (from) query = query.gte('recorded_at', from);
    if (to) query = query.lte('recorded_at', to);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < MEASUREMENT_PAGE) break;
  }
  truncated = page >= MEASUREMENT_MAX_PAGES;
  return { rows, incomplete: truncated };
}

async function deviceRoundsForRange(client, deviceId, links, { fromMs, toMs }) {
  const starterIds = [...new Set((links || []).map((row) => row.starter_id).filter(Boolean))];
  if (!starterIds.length || !Number.isFinite(fromMs) || !Number.isFinite(toMs) || !(toMs > fromMs)) return [];

  // 往前多取一段，避免「开在区间前、结束落在区间内」的轮次被漏掉。
  const lookback = new Date(fromMs - 60 * 24 * 60 * 60 * 1000).toISOString();
  const toIso = new Date(toMs).toISOString();
  const feedingsResult = await client
    .from('care_records')
    .select('id, user_id, starter_id, occurred_at, ratio, kind, input')
    .eq('kind', 'feeding')
    .in('starter_id', starterIds)
    .gte('occurred_at', lookback)
    .lte('occurred_at', toIso)
    .order('occurred_at', { ascending: true })
    .limit(1000);
  if (feedingsResult.error) throw feedingsResult.error;
  const feedings = (feedingsResult.data || []).map((row) => ({ ...row, kind: 'feeding' }));
  if (!feedings.length) return [];

  const feedingIds = feedings.map((row) => row.id);
  const closuresResult = await client
    .from('fermentation_window_closures')
    .select('id, starter_id, feeding_id, ended_at, reason, detail')
    .in('feeding_id', feedingIds)
    .limit(1000);
  if (closuresResult.error) throw closuresResult.error;
  const closures = closuresResult.data || [];
  const closureByFeeding = new Map(closures.map((row) => [row.feeding_id, row]));

  const profiles = await profilesByIds(client, feedings.map((row) => row.user_id));
  const starters = await startersByIds(client, starterIds);
  const now = Math.min(toMs, Date.now());
  const rounds = [];

  for (const starterId of starterIds) {
    const starterFeedings = feedings
      .filter((row) => row.starter_id === starterId)
      .sort((a, b) => parseBound(a.occurred_at) - parseBound(b.occurred_at));
    starterFeedings.forEach((feeding, index) => {
      const closure = closureByFeeding.get(feeding.id) || null;
      const windows = roundDeviceWindows(links, {
        feeding,
        feedings,
        nextFeedingAt: starterFeedings[index + 1]?.occurred_at,
        windowEndedAt: closure?.ended_at,
        allLinks: links,
        now
      }).filter((window) => window.deviceId === deviceId && rangesOverlap(window.from, window.to, fromMs, toMs));
      for (const window of windows) {
        const nextAt = starterFeedings[index + 1]?.occurred_at || null;
        rounds.push({
          feeding_id: feeding.id,
          starter_id: starterId,
          user_id: feeding.user_id,
          occurred_at: feeding.occurred_at,
          ended_at: closure?.ended_at || null,
          next_feeding_at: nextAt,
          reason: closure?.reason || null,
          detail: closure?.detail || null,
          ratio: feeding.ratio || null,
          baseline_height_mm: feeding.input?.baseline_height_mm ?? feeding.input?.baselineHeightMm ?? null,
          window_from: new Date(window.from).toISOString(),
          window_to: new Date(window.to).toISOString(),
          profile: profiles.get(feeding.user_id) || null,
          starter: starters.get(starterId) || null
        });
      }
    });
  }
  return rounds.sort((a, b) => parseBound(b.window_from) - parseBound(a.window_from));
}

// 设备历史：任意日期内的完整采样 + 绑定成员 / 酵种关联窗口 / 落在该设备上的发酵轮次起止。
export function getDeviceHistory(deviceId, { from, to } = {}) {
  return run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const id = String(deviceId || '').trim();
    if (!id) throw new Error('NOT_FOUND');
    const fromMs = parseBound(from);
    const toMs = parseBound(to);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || !(toMs > fromMs)) {
      throw new Error('INVALID_RANGE');
    }
    const fromIso = new Date(fromMs).toISOString();
    const toIso = new Date(toMs).toISOString();

    const [device, members, links, measured] = await Promise.all([
      client.from('devices').select(DEVICE_FIELDS).eq('device_id', id).maybeSingle(),
      client.from('device_members').select('device_id, user_id, role, created_at').eq('device_id', id).order('created_at', { ascending: true }),
      client.from('starter_device_links')
        .select('id, starter_id, user_id, active_from, active_to, created_at')
        .eq('device_id', id)
        .order('active_from', { ascending: false }),
      listAdminMeasurements(client, id, { from: fromIso, to: toIso })
    ]);
    if (device.error) throw device.error;
    if (!device.data) throw new Error('NOT_FOUND');
    if (members.error) throw members.error;
    if (links.error) throw links.error;

    const allLinks = (links.data || []).map((row) => ({ ...row, device_id: id }));
    const rangeLinks = allLinks.filter((row) => {
      const start = parseBound(row.active_from);
      const end = row.active_to == null ? Infinity : parseBound(row.active_to);
      return rangesOverlap(start, end, fromMs, toMs);
    });
    const [profiles, starters, rounds] = await Promise.all([
      profilesByIds(client, [
        ...(members.data || []).map((row) => row.user_id),
        ...allLinks.map((row) => row.user_id)
      ]),
      startersByIds(client, allLinks.map((row) => row.starter_id)),
      deviceRoundsForRange(client, id, allLinks, { fromMs, toMs })
    ]);

    const rows = measured.rows;
    return {
      device: device.data,
      from: fromIso,
      to: toIso,
      incomplete: measured.incomplete,
      members: (members.data || []).map((row) => ({ ...row, profile: profiles.get(row.user_id) || null })),
      links: rangeLinks.map((row) => ({
        ...row,
        profile: profiles.get(row.user_id) || null,
        starter: starters.get(row.starter_id) || null
      })),
      rounds,
      measurements: rows,
      chartRows: pickLatestPerBucket(rows, 'asc')
    };
  });
}

export function listStarters({ query = '', archived = 'active', page = 0 } = {}) {
  return cachedAdmin(adminParts.starters({ query, archived, page }), () => run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const window = pageWindow(page);
    const term = ilikeTerm(query);
    let request = client.from('starters').select('id, user_id, name, created_at, archived_at', { count: 'exact' });
    if (archived === 'active') request = request.is('archived_at', null);
    if (archived === 'archived') request = request.not('archived_at', 'is', null);
    if (term) {
      const userIds = await matchingProfileIds(client, term);
      const parts = [`name.ilike.%${term}%`];
      if (userIds.length) parts.push(`user_id.in.(${userIds.join(',')})`);
      request = request.or(parts.join(','));
    }
    const { data, error, count } = await request.order('created_at', { ascending: false }).range(window.from, window.to);
    if (error) throw error;
    const profiles = await profilesByIds(client, (data || []).map((row) => row.user_id));
    const starterIds = (data || []).map((row) => row.id);
    let linkRows = [];
    if (starterIds.length) {
      const links = await client.from('starter_device_links').select('starter_id, device_id').in('starter_id', starterIds).is('active_to', null);
      if (links.error) throw links.error;
      linkRows = links.data || [];
    }
    const devices = await devicesByIds(client, linkRows.map((row) => row.device_id));
    const linkByStarter = new Map(linkRows.map((row) => [row.starter_id, row]));
    return paged((data || []).map((row) => {
      const link = linkByStarter.get(row.id);
      return { ...row, profile: profiles.get(row.user_id) || null, device: link ? devices.get(link.device_id) || { device_id: link.device_id } : null };
    }), count, window.page);
  }));
}

export function listDiagnoses({ query = '', page = 0 } = {}) {
  return cachedAdmin(adminParts.diagnoses({ query, page }), () => run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const window = pageWindow(page);
    const term = ilikeTerm(query);
    let request = client.from('care_records').select('id, user_id, starter_id, occurred_at, created_at, result', { count: 'exact' }).eq('kind', 'observation');
    if (term) {
      const [userIds, starterIds] = await Promise.all([matchingProfileIds(client, term), matchingStarterIds(client, term)]);
      const applied = applyIdSearch(request, term, [{ column: 'user_id', ids: userIds }, { column: 'starter_id', ids: starterIds }]);
      if (applied.empty) return paged([], 0, window.page);
      request = applied.query;
    }
    const { data, error, count } = await request.order('occurred_at', { ascending: false }).range(window.from, window.to);
    if (error) throw error;
    const [profiles, starters] = await Promise.all([
      profilesByIds(client, (data || []).map((row) => row.user_id)),
      startersByIds(client, (data || []).map((row) => row.starter_id))
    ]);
    return paged((data || []).map((row) => ({
      ...row,
      profile: profiles.get(row.user_id) || null,
      starter: starters.get(row.starter_id) || null
    })), count, window.page);
  }));
}

export function listFeedback({ query = '', page = 0 } = {}) {
  return cachedAdmin(adminParts.feedback({ query, page }), () => run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const window = pageWindow(page);
    const term = ilikeTerm(query);
    let request = client.from('user_feedback').select('id, user_id, content, contact, created_at', { count: 'exact' });
    if (term) {
      const userIds = await matchingProfileIds(client, term);
      const parts = [`content.ilike.%${term}%`];
      if (userIds.length) parts.push(`user_id.in.(${userIds.join(',')})`);
      request = request.or(parts.join(','));
    }
    const { data, error, count } = await request.order('created_at', { ascending: false }).range(window.from, window.to);
    if (error) throw error;
    const profiles = await profilesByIds(client, (data || []).map((row) => row.user_id));
    return paged((data || []).map((row) => ({ ...row, profile: profiles.get(row.user_id) || null })), count, window.page);
  }));
}

export function listWelcomeInquiries({ query = '', page = 0 } = {}) {
  return cachedAdmin(adminParts.inquiries({ query, page }), () => run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const window = pageWindow(page);
    const term = ilikeTerm(query);
    let request = client.from('welcome_inquiries').select('id, kind, email, name, message, created_at', { count: 'exact' });
    if (term) request = request.or(`email.ilike.%${term}%,name.ilike.%${term}%,message.ilike.%${term}%`);
    const { data, error, count } = await request.order('created_at', { ascending: false }).range(window.from, window.to);
    if (error) throw error;
    return paged(data, count, window.page);
  }));
}

const ANALYTICS_FIELDS = 'id, user_id, event_name, session_id, page, properties, occurred_at';

export function listAnalyticsEvents({ since, event = '', pageName = '', page = 0 } = {}) {
  return run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    const window = pageWindow(page);
    const eventName = analyticsFilter(event, 'event');
    const pageFilter = analyticsFilter(pageName, 'page');
    let request = client.from('analytics_events').select(ANALYTICS_FIELDS, { count: 'exact' });
    if (since) request = request.gte('occurred_at', since);
    if (eventName) request = request.eq('event_name', eventName);
    if (pageFilter) request = request.eq('page', pageFilter);
    const { data, error, count } = await request.order('occurred_at', { ascending: false }).range(window.from, window.to);
    if (error) throw error;
    const profiles = await profilesByIds(client, (data || []).map((row) => row.user_id));
    return paged((data || []).map((row) => ({ ...row, profile: profiles.get(row.user_id) || null })), count, window.page);
  });
}

export function loadAnalyticsSummary({ since } = {}) {
  return run(async () => {
    const client = requireClient();
    await assertAdmin(client);
    let request = client.from('analytics_events').select('user_id, event_name, page, properties, occurred_at');
    if (since) request = request.gte('occurred_at', since);
    const { data, error } = await request.order('occurred_at', { ascending: false }).limit(ANALYTICS_SUMMARY_LIMIT);
    if (error) throw error;
    const rows = data || [];
    return { ...summarizeAnalytics(rows), truncated: rows.length >= ANALYTICS_SUMMARY_LIMIT };
  });
}
