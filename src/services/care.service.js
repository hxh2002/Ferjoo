import { hasSupabaseConfig, supabase } from '../lib/supabase.js';
import { READ_TTL, cachedRead, invalidateReadCache, readCacheKey } from '../lib/read-cache.js';

const RECORD_FIELDS = 'id, kind, starter_id, occurred_at, input, result, ratio';
const STARTER_FIELDS = 'id, name, created_at, archived_at';
// 027 之前的库没有 archived_at：该错误码表示列不存在，列表需要回退到「不过滤归档」。
const MISSING_COLUMN_CODES = ['42703', 'PGRST204'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requireClient() {
  if (!hasSupabaseConfig || !supabase) {
    throw new Error('记录服务尚未启用，请稍后重试。');
  }
  return supabase;
}

function fail(message) {
  throw new Error(message);
}

function requiredUuid(value, label) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) fail(`${label}格式不正确。`);
  return value;
}

function queryTime(value) {
  if (typeof value !== 'string' || !value.trim() || !Number.isFinite(Date.parse(value))) {
    fail('记录时间格式不正确。');
  }
  return new Date(value).toISOString();
}

function occurredAt(value) {
  const time = queryTime(value);
  if (new Date(time) > new Date()) fail('记录时间不能晚于当前时间。');
  return time;
}

function objectSnapshot(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label}必须是对象。`);
  return value;
}

function mapError(error) {
  const message = String(error?.message || '');
  if (error?.code === '42P01' || error?.code === 'PGRST205' || /relation .* does not exist|Could not find the table/i.test(message)) {
    return new Error('记录服务尚未启用，请先完成数据库迁移。');
  }
  if (error?.code === '42501' || /permission denied|JWT/i.test(message)) return new Error('当前账号没有访问这份记录的权限。');
  // .single() 查不到行时 PostgREST 抛 PGRST116（"JSON object requested, multiple (or no) rows returned"）。
  // 已删除 / 非本人的记录会走到这里，不能把英文原文直接当成用户文案。
  if (error?.code === 'PGRST116' || /no rows returned|multiple \(or no\) rows/i.test(message)) return new Error('这条记录不存在，可能已被删除或不属于当前账号。');
  if (message.includes('REQUEST_ID_CONFLICT')) return new Error('请求编号已用于另一条记录，原记录不会被覆盖。');
  if (message.includes('STARTER_ARCHIVED')) return new Error('这个酵种已归档，不能再关联设备；历史记录仍可查看。');
  if (message.includes('STARTER_NOT_FOUND')) return new Error('找不到这份酵种，可能已被移除。');
  if (message.includes('AUTH_REQUIRED')) return new Error('请先登录后再保存记录。');
  return error;
}

async function run(operation) {
  try {
    return await operation();
  } catch (error) {
    throw mapError(error);
  }
}

function record(row) {
  return {
    id: row.id,
    kind: row.kind,
    starter_id: row.starter_id,
    occurred_at: row.occurred_at,
    input: row.input,
    result: row.result,
    ratio: row.ratio ?? null
  };
}

export function listStarters({ userId, includeArchived = false } = {}) {
  const key = readCacheKey(['care', 'starters', userId ?? 'all', includeArchived ? 'all' : 'active']);
  return cachedRead(key, () => run(async () => {
    const client = requireClient();
    const select = async (fields, filterArchived) => {
      let query = client.from('starters').select(fields).order('created_at', { ascending: false });
      if (userId !== undefined) query = query.eq('user_id', requiredUuid(userId, '账号 ID'));
      if (filterArchived && !includeArchived) query = query.is('archived_at', null);
      return query;
    };
    let { data, error } = await select(STARTER_FIELDS, true);
    // 027 未执行时没有 archived_at：回退到不带归档字段、也不带归档过滤的原查询，历史口径保持不变。
    if (error && MISSING_COLUMN_CODES.includes(error.code)) ({ data, error } = await select('id, name, created_at', false));
    if (error) throw error;
    return (data || []).map(({ id, name, created_at, archived_at }) => ({
      id, name, created_at, archived: !!archived_at, archived_at: archived_at ?? null
    }));
  }), { ttl: READ_TTL.starter, persist: true });
}

// 归档（软删除）：starters 永远没有 delete 授权，物理删除会级联清空 care_records / feed_events /
// starter_device_links。archive_starter（027）只写 archived_at，同一事务关闭活跃关联，历史全部保留。
// 有喂养/观察记录或设备关联历史的酵种同样允许归档，返回值区分 hasHistory 供界面说明历史仍在。
export function archiveStarter(starterId) {
  return run(async () => {
    const id = requiredUuid(starterId, '酵种 ID');
    const client = requireClient();
    const { data, error } = await client.rpc('archive_starter', { p_starter_id: id });
    if (error) {
      if (['42883', 'PGRST202'].includes(error.code)) fail('归档功能尚未启用，请先执行最新数据库迁移（027_archive_starters.sql）。');
      throw error;
    }
    const row = Array.isArray(data) ? data[0] : data;
    invalidateReadCache('care:starters');
    invalidateReadCache('care:records');
    invalidateReadCache('links');
    return {
      id,
      archived: true,
      alreadyArchived: !!row?.already_archived,
      hasHistory: !!(row?.has_records || row?.has_links),
      linksClosed: Number(row?.links_closed) || 0
    };
  });
}

// 兼容旧调用点：删除语义在 027 之后统一执行归档，绝不物理删除。
// 保留这个名字只为避免旧页面在升级瞬间报错，新代码请直接用 archiveStarter。
export function deleteStarter(starterId) {
  return archiveStarter(starterId);
}

export function createStarter(name) {
  return run(async () => {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) fail('酵种名称需为 1 至 80 个字符。');
    const { data, error } = await requireClient().from('starters').insert({ name: name.trim() }).select('id, name').single();
    if (error) throw error;
    invalidateReadCache('care:starters');
    return { id: data.id, name: data.name };
  });
}

export function listCareRecords({ starterId, from, to, kind, limit, offset = 0, userId, ascending = false, diagnosisOnly = false } = {}) {
  const key = readCacheKey(['care', 'records', userId ?? 'all', starterId ?? '', from ?? '', to ?? '', kind ?? '', limit ?? '', offset, ascending === true, diagnosisOnly === true]);
  return cachedRead(key, () => run(async () => {
    const client = requireClient();
    let query = client.from('care_records').select(RECORD_FIELDS).order('occurred_at', { ascending: ascending === true }).order('id', { ascending: ascending === true });
    if (userId !== undefined) query = query.eq('user_id', requiredUuid(userId, '账号 ID'));
    if (starterId !== undefined && starterId !== null && starterId !== '') query = query.eq('starter_id', requiredUuid(starterId, '酵种 ID'));
    if (from !== undefined) query = query.gte('occurred_at', queryTime(from));
    if (to !== undefined) query = query.lt('occurred_at', queryTime(to));
    if (from !== undefined && to !== undefined && new Date(from) >= new Date(to)) fail('查询开始时间必须早于结束时间。');
    if (kind !== undefined) {
      if (!['feeding', 'observation'].includes(kind)) fail('记录类型不正确。');
      query = query.eq('kind', kind);
    }
    // feedingId 只由酵种医生流程写入 input；在库里过滤，分页与条数才对得上，旧版通用观察不会混进诊断记录。
    if (diagnosisOnly === true) query = query.eq('kind', 'observation').not('input->>feedingId', 'is', null);
    if (!Number.isSafeInteger(offset) || offset < 0) fail('查询偏移量不正确。');
    if (limit !== undefined) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) fail('每页记录数应为 1 至 200。');
      query = query.range(offset, offset + limit - 1);
    } else if (offset !== 0) fail('分页查询需要指定每页记录数。');
    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map(record);
  }), { ttl: READ_TTL.records });
}

function saveRecord({ requestId, starterId, occurredAt: when, ratio, input = {}, result = {} }, kind) {
  return run(async () => {
    const request = requiredUuid(requestId, '请求编号');
    const starter = requiredUuid(starterId, '酵种 ID');
    const time = occurredAt(when);
    const inputSnapshot = objectSnapshot(input, '输入快照');
    if (kind === 'feeding') {
      const baseline = inputSnapshot.baseline_height_mm;
      if (baseline != null && baseline !== '' && (!Number.isFinite(Number(baseline)) || Number(baseline) <= 0)) {
        fail('起始高度必须是大于零的数值。');
      }
      if (inputSnapshot.baseline_source != null && !['device', 'manual'].includes(inputSnapshot.baseline_source)) {
        fail('起始高度来源不正确。');
      }
      for (const key of ['starter_g', 'water_g', 'flour_g', 'total_g']) {
        const value = inputSnapshot[key];
        if (value != null && (!Number.isFinite(Number(value)) || Number(value) <= 0)) fail('投喂重量必须是大于零的数值。');
      }
    }
    const resultSnapshot = objectSnapshot(result, '结果快照');
    const normalizedRatio = kind === 'feeding'
      ? (typeof ratio === 'string' && ratio.trim() ? ratio.trim() : fail('喂养比例不能为空。'))
      : null;
    if (normalizedRatio && normalizedRatio.length > 80) fail('喂养比例不能超过 80 个字符。');
    const { data, error } = await requireClient().rpc('save_care_record', {
      p_request_id: request,
      p_starter_id: starter,
      p_kind: kind,
      p_occurred_at: time,
      p_input: inputSnapshot,
      p_result: resultSnapshot,
      p_ratio: normalizedRatio
    });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) fail('记录保存失败，请稍后重试。');
    // 新记录会改变轮次边界与最近一次喂养，相关读取必须重新取。
    invalidateReadCache('care:records');
    invalidateReadCache('care:record');
    return record(row);
  });
}

export function saveFeeding(args = {}) {
  return saveRecord(args, 'feeding');
}

export function saveObservation(args = {}) {
  return saveRecord(args, 'observation');
}

export function getCareRecord(id, { userId } = {}) {
  const key = readCacheKey(['care', 'record', userId ?? 'all', id ?? '']);
  return cachedRead(key, () => run(async () => {
    let query = requireClient().from('care_records').select(RECORD_FIELDS).eq('id', requiredUuid(id, '记录 ID'));
    if (userId !== undefined) query = query.eq('user_id', requiredUuid(userId, '账号 ID'));
    const { data, error } = await query.single();
    if (error) throw error;
    return record(data);
  }), { ttl: READ_TTL.records });
}

// 删除单条喂养/观察记录：数据库只授予 delete（无 update），RLS 限制到本人行（见 029_care_record_delete.sql）。
// 依赖表（feed_events / fermentation_window_closures / height_alert_*）靠外键级联一并清理，这里不需要额外调用。
export function deleteCareRecord(id, { userId } = {}) {
  return run(async () => {
    const recordId = requiredUuid(id, '记录 ID');
    let query = requireClient().from('care_records').delete().eq('id', recordId);
    // 与 getCareRecord 一致：带上 user_id 让「不是本人的记录」表现为删不到，而不是依赖 RLS 的静默空结果。
    if (userId !== undefined) query = query.eq('user_id', requiredUuid(userId, '账号 ID'));
    const { error } = await query;
    if (error) throw error;
    // 记录消失会改变当天列表、详情与轮次边界；轮次证据的键是 care:record:evidence:…（feedingEvidenceCacheKey），
    // 前缀也在 care:record 下，但仍显式清一次，避免今后改键前缀后让已删除轮次的证据继续命中缓存。
    invalidateReadCache('care:records');
    invalidateReadCache('care:record');
    invalidateReadCache('care:record:evidence');
    return { id: recordId };
  });
}

export function listDeviceRoles() {
  return run(async () => {
    const client = requireClient();
    const { data: authData, error: authError } = await client.auth.getUser();
    if (authError) throw authError;
    if (!authData?.user?.id) fail('请先登录后再查看设备角色。');
    const { data, error } = await client.from('device_members').select('device_id, role').eq('user_id', authData.user.id).order('device_id');
    if (error) throw error;
    return data || [];
  });
}
