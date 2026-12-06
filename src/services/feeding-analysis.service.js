import { heightBand } from '../lib/height-band.js';
import { risePhase } from '../lib/rise-phase.js';
import { READ_MESSAGES, classifyReadError } from '../lib/read-errors.js';
import { coverageGaps, linkCoveringInstant, readPlans, rowInWindows, starterWindows, windowsOverlapping } from '../lib/starter-link-windows.js';
import { roundDeviceWindows } from '../lib/round-device-attribution.js';

// 起始基线取本轮最早的 5 个采样点：首个有效高度即可用，收满 5 个点后用 MAD 剔除离群值再冻结。
// 首个有效高度也必须在开喂后的新鲜度窗口内，否则不能把已经上涨的高度当作起始基线。
const BASELINE_POINTS = 5;
const BASELINE_MIN = 3;
export const BASELINE_FRESH_MS = 40 * 60 * 1000;
const FRESH_MS = BASELINE_FRESH_MS;
const MAX_FEEDING_ROWS = 40000;
const time = (value) => value == null || value === '' ? NaN : new Date(value).getTime();
const number = (value) => value == null || value === '' || typeof value === 'boolean' ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const mean = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
export function expansionPercentFrom(heightMm, baselineMm) {
  const height = Number(heightMm);
  const baseline = Number(baselineMm);
  return baseline > 0 && height > 0 ? (height / baseline - 1) * 100 : null;
}
// 内部百分比字段保持兼容，界面统一展示“当前高度 / 基线”的膨胀倍数。
export function formatExpansionRatio(multiple) {
  if (multiple == null || multiple === '') return '—';
  const ratio = Number(multiple);
  return Number.isFinite(ratio) ? `${ratio.toFixed(2)}倍` : '—';
}
export function formatExpansionMultiple(expansionPercent) {
  if (expansionPercent == null || expansionPercent === '') return '—';
  const percent = Number(expansionPercent);
  return Number.isFinite(percent) ? formatExpansionRatio(1 + percent / 100) : '—';
}
export function expansionMultipleFrom(heightMm, baselineMm) {
  const height = Number(heightMm);
  const baseline = Number(baselineMm);
  return baseline > 0 && height > 0 ? height / baseline : null;
}
export function expansionSeries(points, baselineMm) {
  return (points || []).map((point) => ({ t: point.t, v: expansionMultipleFrom(point.v, baselineMm) }));
}
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * 喂养轮次摘要。设备归属取该酵种的「全部历史关联窗口」：
 * - links：该酵种全部关联（含已关闭窗口），轮次期间任何一段窗口内、且设备一致的读数都计入；
 * - link：兼容旧调用，只给一条关联时等价于 links=[link]。
 * 窗口可以晚于喂养时刻开始（重绑后继续的同一轮），coverageStartsLate 只描述关联覆盖；
 * 自动基线是否可用则由首个有效发酵高度决定，晚于 BASELINE_FRESH_MS 时 baselineStatus='late'。
 * @param {{ measurements?: any[], feeding?: any, link?: any, links?: any[], now?: number, nextFeedingAt?: any, windowEndedAt?: any, windowEndedReason?: 'manual' | 'auto' }} [options]
 * windowEndedAt / windowEndedReason 来自 fermentation_window_closures 的 ended_at / reason（'manual' 或 'auto'）。
 */
export function summarizeFeedingMeasurements(options = {}) {
  const base = buildSummary(options, NaN);
  const autoEndAt = findAutoEnd(base, options);
  return Number.isFinite(autoEndAt) ? buildSummary(options, autoEndAt).summary : base.summary;
}

// 自动结束：last-peak 已触发后，设备连续 AUTO_END_GAP_MS 无任何读数，本轮在最后一条读数处结束。
// 中途出现的长断档同样生效（断档前已锁定峰值）；末尾断档只对仍在进行中的轮次判定，
// 已被手动 / 下一次喂养结束的轮次保持原结束原因。返回结束时刻（含最后一条读数），无则 NaN。
export const AUTO_END_GAP_MS = 2 * 60 * 60 * 1000;
function findAutoEnd({ summary, rows }, { now = Date.now() } = {}) {
  const currentTime = time(now);
  const baseline = summary.baselineHeightMm;
  if (!(baseline > 0) || !rows.length) return NaN;
  const stamps = rows.map((row) => time(row.recorded_at));
  const heights = rows
    .filter((row) => row.mode === 'fer' && !row.sensor_error && number(row.height_mm) > 0)
    .map((row) => ({ t: time(row.recorded_at), v: number(row.height_mm) }));
  for (let index = 0; index < stamps.length; index += 1) {
    const last = index === stamps.length - 1;
    if (last && (summary.windowClosed || !(currentTime - stamps[index] >= AUTO_END_GAP_MS))) continue;
    if (!last && !(stamps[index + 1] - stamps[index] >= AUTO_END_GAP_MS)) continue;
    const before = heights.filter((point) => point.t <= stamps[index]);
    if (risePhase(before, baseline).peakAt) return stamps[index] + 1;
  }
  return NaN;
}

function buildSummary({ measurements = [], feeding, link, links, now = Date.now(), nextFeedingAt, windowEndedAt, windowEndedReason } = {}, autoEndAt = NaN) {
  const fedAt = time(feeding?.occurred_at);
  const currentTime = time(now);
  const nextAt = time(nextFeedingAt);
  const manualAt = time(windowEndedAt);
  // 业务结束点只来自下一次喂养或用户手动结束；设备断线只缩短可观测范围，不结束本轮。
  const scheduledEnd = Number.isFinite(nextAt) && Number.isFinite(fedAt) && nextAt >= fedAt ? nextAt : NaN;
  const manualEnd = Number.isFinite(manualAt) && Number.isFinite(fedAt) && manualAt >= fedAt ? Math.min(manualAt, currentTime) : NaN;
  const autoEnd = Number.isFinite(autoEndAt) && Number.isFinite(fedAt) && autoEndAt >= fedAt ? Math.min(autoEndAt, currentTime) : NaN;
  const closedAt = Math.min(Number.isFinite(scheduledEnd) ? scheduledEnd : Infinity, Number.isFinite(manualEnd) ? manualEnd : Infinity, Number.isFinite(autoEnd) ? autoEnd : Infinity);
  const windowClosed = Number.isFinite(closedAt) && closedAt <= currentTime;
  // 并列时人工结束 > 下一次喂养 > 自动结束，保证自动结束只在更早时才占用结束原因。
  const windowEndReason = !windowClosed ? null
    : Number.isFinite(manualEnd) && manualEnd === closedAt ? (windowEndedReason === 'auto' ? 'auto' : 'manual')
      : Number.isFinite(scheduledEnd) && scheduledEnd === closedAt ? 'next_feeding' : 'auto';
  const roundEnd = Math.min(currentTime, Number.isFinite(closedAt) ? closedAt : Infinity);
  const allWindows = starterWindows(Array.isArray(links) && links.length ? links : link ? [link] : [], { starterId: feeding?.starter_id ?? null });
  // 只保留与本轮 [喂养时刻, 轮次终点] 有交集的窗口：别的时段的关联与本轮无关。
  const windows = Number.isFinite(fedAt) && Number.isFinite(roundEnd) ? windowsOverlapping(allWindows, fedAt, roundEnd) : [];
  const matches = windows.length > 0;
  const lastWindowEnd = matches ? Math.max(...windows.map((window) => window.to)) : NaN;
  const unlinkedAt = Number.isFinite(lastWindowEnd) ? lastWindowEnd : NaN;
  const end = Math.min(currentTime, Number.isFinite(closedAt) ? closedAt : Infinity, Number.isFinite(unlinkedAt) ? unlinkedAt : Infinity);
  const coverage = matches ? coverageGaps(windows, fedAt, end) : { gaps: [], gapMs: 0, firstCoveredAt: null };
  // 关联覆盖与基线可信度分开：前者描述设备归属，后者只看实际有效发酵高度。
  const coverageStartsLate = matches && Number.isFinite(coverage.firstCoveredAt) && coverage.firstCoveredAt - fedAt > FRESH_MS;
  // 起始空窗单独由 coverageStartsLate 表达；coverageBroken 只指已有关联之后的中途断档。
  const coverageMidRoundGapMs = coverage.gaps.reduce((sum, gap) => sum + (gap.from === fedAt ? 0 : gap.to - gap.from), 0);
  const coverageBroken = matches && coverageMidRoundGapMs > FRESH_MS;
  const inWindow = (row) => {
    const at = time(row.recorded_at);
    return at >= fedAt && at <= currentTime && at < (Number.isFinite(closedAt) ? closedAt : Infinity) && rowInWindows(row, windows);
  };
  const scoped = matches ? measurements.filter(inWindow).sort((a, b) => time(a.recorded_at) - time(b.recorded_at)) : [];
  const rows = scoped.filter((row) => row.mode === 'fer' && !row.sensor_error);
  const heights = rows.filter((row) => number(row.height_mm) > 0);
  const firstHeightAt = time(heights[0]?.recorded_at);
  // 是否迟到由实际首个有效高度证明，不能仅凭关联记录的创建时间否定正常采样。
  const firstHeightLate = Number.isFinite(fedAt) && Number.isFinite(firstHeightAt) && firstHeightAt - fedAt > BASELINE_FRESH_MS;
  const baselineStartsLate = firstHeightLate;
  // 基线只从有效发酵高度累计：休眠、故障、零值和其他设备的行既不占名额，也不参与离群值复核。
  const startPoints = heights.slice(0, BASELINE_POINTS);
  const validStart = startPoints.map((row) => ({ row, value: number(row.height_mm) }));
  // 本轮结束或设备关联失效后不再有新点，此时才允许判定点数不足。
  const scanComplete = startPoints.length >= BASELINE_POINTS || windowClosed
    || (Number.isFinite(unlinkedAt) && unlinkedAt <= currentTime);
  const startValues = validStart.map(({ value }) => value);
  // 离群值只在收满五个点后判定：中位数中心 + MAD 阈值，最多剔除到只剩三个有效点。
  let excludedStart = [];
  if (scanComplete && startValues.length > BASELINE_MIN) {
    const center = median(startValues);
    const mad = median(startValues.map((value) => Math.abs(value - center)));
    const threshold = Math.max(5, center * 0.25, 3 * 1.4826 * mad);
    const removable = Math.min(2, startValues.length - BASELINE_MIN);
    excludedStart = startValues.map((value, index) => ({ index, distance: Math.abs(value - center) }))
      .filter(({ distance }) => distance > threshold).sort((a, b) => b.distance - a.distance)
      .slice(0, removable).map(({ index }) => index);
  }
  const retainedStart = validStart.filter((_, index) => !excludedStart.includes(index));
  const manualBaseline = feeding?.input?.baseline_source === 'manual' ? number(feeding.input.baseline_height_mm) : null;
  const hasManualBaseline = manualBaseline > 0;
  // 有效点不足三个时沿用既有最低点回退；但首点已经迟到时，任何自动回退都不诚实。
  const baselineFallback = !firstHeightLate && scanComplete && retainedStart.length < BASELINE_MIN && startValues.length > 0;
  const automaticBaseline = firstHeightLate ? null : baselineFallback ? Math.min(...startValues)
    : retainedStart.length ? mean(retainedStart.map(({ value }) => value)) : null;
  const baselineHeightMm = hasManualBaseline ? manualBaseline : automaticBaseline;
  const baselineSource = manualBaseline > 0 ? 'manual'
    : automaticBaseline == null ? null
      : baselineFallback ? 'sensor-min' : 'sensor-mean';
  // 有读数却始终没有可用高度：过了新鲜度窗口还显示「等待基线」会骗人，应如实降为数据不足。
  const baselineMissed = rows.length > 0 && !heights.length && Number.isFinite(fedAt) && Number.isFinite(currentTime)
    && currentTime - fedAt > BASELINE_FRESH_MS;
  const baselinePending = Number.isFinite(fedAt) && Number.isFinite(currentTime) && currentTime >= fedAt
    && !hasManualBaseline && automaticBaseline == null && !firstHeightLate && !scanComplete && !baselineMissed
    && (!Number.isFinite(manualEnd) || currentTime < manualEnd);
  const baselineIncomplete = !hasManualBaseline && automaticBaseline != null
    && (!scanComplete || baselineFallback);
  // 当前高度取最近一次有效读数：首个基线点对应 1.00 倍，之后缺测也沿用上一个点算出的膨胀倍数。
  const freshest = heights.at(-1);
  const freshestAt = time(freshest?.recorded_at);
  const historicalRound = windowClosed;
  const heightStale = !!freshest && (historicalRound ? end - freshestAt > FRESH_MS : currentTime - freshestAt > FRESH_MS);
  const currentHeightMm = number(freshest?.height_mm);
  const expansionPercent = expansionPercentFrom(currentHeightMm, baselineHeightMm);
  // 卡片峰值与当前倍数共用同一份受保护的基线，不能再从原始采样绕过首点迟到判定。
  // 用循环而不是 Math.max(...heights)：一轮最多 40000 行，展开成参数有栈上限风险。
  let peakHeight = null;
  for (const row of heights) {
    const value = number(row.height_mm);
    if (peakHeight == null || value > peakHeight) peakHeight = value;
  }
  const peakExpansionPercent = expansionPercentFrom(peakHeight, baselineHeightMm);
  // 只映射实测涨幅；峰值、回落或液层需要用户确认。
  const height = heightBand(baselineHeightMm, currentHeightMm)?.value || '';
  // 上涨/到顶/回落只给设备页做定性展示，不回填诊断里需要用户确认的「回落」。
  const rise = risePhase(heights.map((row) => ({ t: time(row.recorded_at), v: number(row.height_mm) })), baselineHeightMm);
  const temperatureRows = rows.filter((row) => number(row.temperature_c) != null);
  const temperatures = temperatureRows.map((row) => number(row.temperature_c));
  const latestTemperature = temperatureRows.at(-1);
  const temperatureStale = !!latestTemperature
    && (historicalRound ? end - time(latestTemperature.recorded_at) > FRESH_MS : currentTime - time(latestTemperature.recorded_at) > FRESH_MS);
  const meanTempC = mean(temperatures);
  const humidities = rows.map((row) => number(row.humidity_percent)).filter((value) => value != null);
  const meanHumidityPercent = mean(humidities);
  // 轮次均温用于估时必须覆盖起点、终点及中间区间，任一缺口不得超过 40 分钟。
  const temperatureCoverageReliable = temperatureRows.length > 0 && end >= fedAt
    && time(temperatureRows[0].recorded_at) - fedAt <= FRESH_MS
    && end - time(latestTemperature.recorded_at) <= FRESH_MS
    && temperatureRows.every((row, index) => !index || time(row.recorded_at) - time(temperatureRows[index - 1].recorded_at) <= FRESH_MS);
  // 窗口状态与设备观测状态分开：设备缺测只降低数据质量，不结束本轮。
  const windowStatus = !Number.isFinite(fedAt) ? 'not_started' : windowClosed ? 'closed' : 'in_progress';
  const baselineStatus = !Number.isFinite(fedAt) ? null
    : hasManualBaseline ? 'manual'
      : firstHeightLate ? 'late'
        : automaticBaseline != null ? 'established'
          : baselinePending ? 'pending' : 'insufficient';
  const dataQuality = !Number.isFinite(fedAt) ? null
    : !matches || !heights.length ? 'insufficient'
      : heightStale ? 'stale'
        : baselineHeightMm == null ? (baselinePending || firstHeightLate ? 'partial' : 'insufficient')
          : baselineIncomplete || coverageStartsLate || coverageBroken ? 'partial' : 'complete';
  const dataQualityReason = dataQuality == null || dataQuality === 'complete' ? null
    : dataQuality === 'insufficient' ? 'no_valid_heights'
      : dataQuality === 'stale' ? 'stale_heights'
        : firstHeightLate && !hasManualBaseline ? 'first_height_late'
          : baselineHeightMm == null ? (baselinePending ? 'baseline_pending' : 'baseline_insufficient')
            : baselineIncomplete ? 'baseline_incomplete'
              : coverageStartsLate ? 'coverage_starts_late'
                : coverageBroken ? 'coverage_broken' : null;
  const coverageReason = coverageStartsLate ? 'starts_late' : coverageBroken ? 'gap' : null;
  const summary = {
    baselineHeightMm, baselinePending, baselineSource, expansionPercent, peakExpansionPercent, height, currentHeightMm,
    tempC: temperatureStale || !temperatureCoverageReliable ? null : meanTempC, meanTempC, meanHumidityPercent, temperatureCoverageReliable, heightStale, temperatureStale, staleEvidence: heightStale || temperatureStale,
    elapsedHours: Number.isFinite(fedAt) && end >= fedAt ? (end - fedAt) / 3600000 : null,
    measurementCount: rows.length, heightCount: heights.length, temperatureCount: temperatures.length,
    baselineSampleCount: firstHeightLate ? 0 : startPoints.length, baselineUsedCount: automaticBaseline == null || baselineFallback ? 0 : retainedStart.length, baselineExcludedCount: firstHeightLate ? 0 : excludedStart.length,
    latestMeasurementAt: freshest?.recorded_at || null,
    latestTemperatureAt: latestTemperature?.recorded_at || null,
    historicalRound, windowStatus, windowActive: Number.isFinite(fedAt) && !windowClosed, windowClosed,
    windowFrom: Number.isFinite(fedAt) ? new Date(fedAt).toISOString() : null,
    windowTo: Number.isFinite(end) && Number.isFinite(fedAt) && end >= fedAt ? new Date(end).toISOString() : null,
    windowClosedAt: windowClosed ? new Date(closedAt).toISOString() : null,
    windowEndReason, nextFeedingAt: Number.isFinite(scheduledEnd) ? new Date(scheduledEnd).toISOString() : null,
    baselineStatus, dataQuality, dataQualityReason, baselineIncomplete, baselineStartsLate, firstHeightLate, firstHeightAt: heights[0]?.recorded_at || null,
    linkedWindowCount: windows.length, coverageGapMs: coverageMidRoundGapMs, totalCoverageGapMs: coverage.gapMs, coverageStartsLate, coverageBroken, coverageReason,
    risePhase: rise.phase, trendHeightMm: rise.trendHeightMm, highHeightMm: rise.highHeightMm, peakHeightMm: rise.peakHeightMm, peakAt: rise.peakAt,
  };
  return { summary, rows: scoped };
}

/**
 * 读取一轮喂养的设备证据。设备归属取该酵种的全部历史关联窗口（含已关闭窗口）：
 * 轮次期间每一段窗口各读一次（只读该酵种自己的时段），再按窗口过滤，别的酵种占用的时段不会混入。
 * 读取失败时降级：登录过期直接抛出（需要重新登录）；无权限（已退出共享且 RPC 不可用）给出 unavailableReason。
 */
export async function loadFeedingEvidence(userId, starterId, feedingId) {
  const [{ getCareRecord, listCareRecords }, { listStarterDeviceLinks }, { listMeasurementsRange }, { loadWindowClosure, persistAutoClosure: persist }] = await Promise.all([
    import('./care.service.js'), import('./starter-device.service.js'), import('./device.service.js'),
    import('./fermentation-window.service.js'),
  ]);
  const feeding = await getCareRecord(feedingId, { userId });
  if (feeding.kind !== 'feeding' || feeding.starter_id !== starterId) throw new Error('喂养记录与当前酵种不匹配。');
  const now = Date.now();
  // 关联只是设备可用范围；同账号全部喂养用于判断共享设备何时被另一酵种的轮次接管。
  const [links, feedings] = await Promise.all([
    listStarterDeviceLinks({ userId }),
    listCareRecords({ userId, kind: 'feeding' })
  ]);
  const closure = await loadWindowClosure(userId, feedingId).catch(() => null);
  const fedAt = time(feeding.occurred_at);
  const nextFeedingAt = feedings
    .filter((row) => row.starter_id === starterId && time(row.occurred_at) > fedAt)
    .sort((a, b) => time(a.occurred_at) - time(b.occurred_at))[0]?.occurred_at || null;
  const manualAt = time(closure?.ended_at);
  const end = Math.min(now, nextFeedingAt ? time(nextFeedingAt) - 1 : Infinity, Number.isFinite(manualAt) && manualAt >= fedAt ? manualAt : Infinity);
  const windows = roundDeviceWindows(links, { feeding, feedings, nextFeedingAt, windowEndedAt: closure?.ended_at, now });
  const link = linkCoveringInstant(links, fedAt, { starterId }) || windows[0] || null;
  let measurements = [];
  let readNotice = '';
  let unavailableReason = !windows.length ? '本轮没有可核实的设备归属，未使用其他酵种轮次的读数。' : '';
  if (windows.length && end >= fedAt) {
    const plans = readPlans(windows, { from: fedAt, to: end + 1 });
    const settled = await Promise.allSettled(plans.map((plan) => listMeasurementsRange(plan.deviceId, { from: plan.from, to: plan.to, bucketed: false, starterId })));
    const denied = [];
    settled.forEach((outcome, index) => {
      if (outcome.status === 'fulfilled') {
        measurements.push(...outcome.value.filter((row) => {
          const at = time(row.recorded_at);
          return windows.some((window) => window.deviceId === plans[index].deviceId && at >= window.from && at < window.to);
        }).map((row) => ({ ...row, device_id: row.device_id || plans[index].deviceId })));
        return;
      }
      const kind = classifyReadError(outcome.reason);
      if (kind === 'auth') throw new Error(READ_MESSAGES.authExpired);
      if (kind !== 'denied') throw outcome.reason;
      denied.push(plans[index]);
    });
    if (denied.length === plans.length) unavailableReason = READ_MESSAGES.deniedHistory;
    else if (denied.length) readNotice = '部分关联时段的设备读数无权读取，曲线只包含已读到的时段。';
    measurements.sort((a, b) => time(a.recorded_at) - time(b.recorded_at));
    if (measurements.length >= 40000) throw new Error('测量记录达到 40000 行，结果可能不完整，请缩短查询范围后重试。');
  }
  const summary = summarizeFeedingMeasurements({ measurements, feeding, links: windows, now, nextFeedingAt, windowEndedAt: closure?.ended_at, windowEndedReason: closure?.reason });
  // 自动结束一经判定就归档，数据库由此区分手动 / 自动；归档失败不影响本次结果。
  if (!closure && summary.windowEndReason === 'auto') void persist?.({ feedingId, summary, closure });
  return { feeding, link, links: windows, measurements, nextFeedingAt, now, closure, summary, unavailableReason, readNotice };
}
