<script setup>
import { computed, inject, onScopeDispose, ref, watch } from 'vue';
import iconScales from '../../assets/device/icon-scales.svg';
import iconTimer from '../../assets/device/icon-timer.svg';
import { useRoute, useRouter } from 'vue-router';
import { useAuth } from '../../composables/useAuth.js';
import { deleteCareRecord, getCareRecord, listStarters } from '../../services/care.service.js';
import { expansionSeries, formatExpansionMultiple, formatExpansionRatio, loadFeedingEvidence } from '../../services/feeding-analysis.service.js';
import { describeField } from '../../services/mobile-diagnosis.service.js';
import { CLOSE_REASON_LABELS, feedingEvidenceCacheKey, roundState } from '../../lib/mobile-records.js';
import { READ_TTL, cachedRead } from '../../lib/read-cache.js';
import { NO_SAMPLE_HINT, clipRoundMeasurements, curveCopy, roundDurationText, roundWindow } from '../../lib/record-detail.js';
import MDraggableChart from '../../components/mobile/MDraggableChart.vue';
import MConfirmDialog from '../../components/mobile/MConfirmDialog.vue';
import MSheet from '../../components/mobile/MSheet.vue';

const route = useRoute();
const router = useRouter();
const headerAside = inject('mobileHeaderAside', null);
const { user } = useAuth();
const record = ref(null);
const evidence = ref(null);
const evidenceError = ref('');
const name = ref('名称不可用');
const error = ref('');
const loading = ref(false);
const deleteOpen = ref(false);
const expansionHelpOpen = ref(false);
const deleting = ref(false);
const summary = computed(() => evidence.value?.summary || null);
const state = computed(() => summary.value ? roundState(summary.value) : null);
const returnTo = computed(() => {
  const value = route.query.returnTo;
  const fallback = '/diary';
  if (typeof value !== 'string' || /[\\\u0000-\u0020\u007f]/.test(value)) return fallback;
  try {
    const url = new URL(value, window.location.origin);
    return url.origin === window.location.origin && url.pathname === '/diary' ? `${url.pathname}${url.search}${url.hash}` : fallback;
  } catch { return fallback; }
});
const when = computed(() => record.value ? new Date(record.value.occurred_at).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }) : '');
// 有摘要时只认摘要的基线：旧版 device 基线已被摘要忽略，详情页不能再拿它偷偷算出倍数，
// 否则首个有效高度迟到时卡片说「起始高度未知」，曲线却仍然画出一条精确倍数。
const baseline = computed(() => summary.value
  ? summary.value.baselineHeightMm ?? null
  : record.value?.input?.baseline_height_mm ?? record.value?.feed_event?.baseline_height_mm ?? null);
const baselineSource = computed(() => summary.value ? summary.value.baselineSource : record.value?.input?.baseline_source ?? record.value?.feed_event?.baseline_source);
const baselineSourceText = computed(() => {
  if (summary.value?.baselineStatus === 'late') return '首个有效高度晚于开喂';
  if (summary.value?.baselinePending) return '正在采样';
  return { manual: '手工记录', 'sensor-mean': '设备自动', 'sensor-min': '设备自动', device: '设备读取' }[baselineSource.value] || '来源未记录';
});
const currentHeight = computed(() => Number.isFinite(summary.value?.currentHeightMm) ? summary.value.currentHeightMm : null);
const expansionText = computed(() => formatExpansionMultiple(summary.value?.expansionPercent));
const endReasonText = computed(() => {
  const value = summary.value;
  if (value?.windowStatus !== 'closed') return '';
  if (value.windowEndReason === 'next_feeding') return '下一次喂养';
  if (value.windowEndReason === 'auto') return '自动结束';
  return CLOSE_REASON_LABELS[evidence.value?.closure?.detail] || '手动结束';
});
const weights = computed(() => {
  const input = record.value?.input || {};
  const parts = [['老种', input.starter_g], ['水', input.water_g], ['面粉', input.flour_g], ['合计', input.total_g]];
  const items = parts.filter(([, value]) => Number.isFinite(Number(value)) && Number(value) > 0).map(([label, value]) => `${label} ${Number(value)} g`);
  return items.length ? items.join(' · ') : '';
});
function pad(value) { return String(value).padStart(2, '0'); }
function clockText(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : '--';
}
// 跨天窗口用偏移小标提示，时间本身只保留时分。
const windowRange = computed(() => {
  const value = summary.value;
  const { from, to, closed } = roundWindow(value, record.value);
  if (!Number.isFinite(from)) return null;
  const fromDate = new Date(from);
  const toDate = new Date(Number.isFinite(to) ? to : from);
  const offset = Number.isFinite(to) ? Math.round((new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate()) - new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate())) / 86400000) : 0;
  return {
    from: clockText(from),
    to: !Number.isFinite(to) ? '—' : closed ? clockText(to) : '现在',
    offset: offset ? `${offset > 0 ? '+' : '−'}${Math.abs(offset)}` : '',
    title: Number.isFinite(to) ? `${fromDate.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} – ${toDate.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''
  };
});
// 已发酵 / 历时与记录页同一窗口口径；summary.elapsedHours 会被设备解绑时间截断，只留给诊断预填。
const durationText = computed(() => roundDurationText(summary.value, record.value));
const asideDate = computed(() => {
  const date = new Date(record.value?.occurred_at);
  return Number.isFinite(date.getTime()) ? `${date.getMonth() + 1} 月 ${date.getDate()} 日` : '';
});
const roundMeta = computed(() => {
  const from = Date.parse(summary.value?.windowFrom || record.value?.occurred_at);
  if (!Number.isFinite(from)) return '';
  return `${clockText(from)} 开始 · ${summary.value?.windowClosed ? '已结束' : '进行中'}`;
});
function averageText(points, digits, suffix) {
  const values = (points || []).map((point) => point.v).filter((value) => Number.isFinite(value));
  if (!values.length) return '';
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return `${mean.toFixed(digits)}${suffix}`;
}
const temperatureText = computed(() => Number.isFinite(summary.value?.tempC) ? `${summary.value.tempC.toFixed(1)} °C` : '');
function chartSeries(rows, key) {
  return rows.map((row) => {
    // 缺测必须保持为空，不能让 Number(null) 在曲线上伪装成 0。
    const value = row[key] == null || row[key] === '' ? null : Number(row[key]);
    return { t: row.recorded_at, v: Number.isFinite(value) ? value : null };
  });
}
function chartHasValue(points) {
  return points.some((point) => Number.isFinite(point.v));
}
const roundCharts = computed(() => {
  const rows = clipRoundMeasurements(evidence.value?.measurements, summary.value, record.value);
  if (!rows.length) return null;
  const height = chartSeries(rows, 'height_mm');
  const expansion = expansionSeries(height, baseline.value);
  const charts = {
    from: rows[0].recorded_at,
    to: rows.at(-1).recorded_at,
    expansion: chartHasValue(expansion) ? expansion : null,
    temperature: chartHasValue(chartSeries(rows, 'temperature_c')) ? chartSeries(rows, 'temperature_c') : null,
    humidity: chartHasValue(chartSeries(rows, 'humidity_percent')) ? chartSeries(rows, 'humidity_percent') : null
  };
  return charts.expansion || charts.temperature || charts.humidity ? charts : null;
});
const peakExpansion = computed(() => {
  const values = (roundCharts.value?.expansion || []).map((point) => point.v).filter((value) => Number.isFinite(value));
  return values.length ? formatExpansionRatio(Math.max(...values)) : '';
});
const deviceTrendTarget = computed(() => {
  const deviceId = evidence.value?.link?.device_id;
  if (!deviceId || !record.value) return null;
  const date = new Date(record.value.occurred_at);
  const day = Number.isFinite(date.getTime()) ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` : '';
  return { path: `/devices/${encodeURIComponent(deviceId)}/trend`, query: { ...(day ? { day } : {}), starter: record.value.starter_id } };
});
const evidenceText = computed(() => {
  const value = summary.value;
  if (!value) return '';
  return [
    value.measurementCount ? `${value.measurementCount} 条采样` : '',
    value.temperatureCoverageReliable ? '温度覆盖完整' : ''
  ].filter(Boolean).join(' · ');
});
// 窗口状态、设备观测质量和喂养事实分开说明，缺失设备数据不等于发酵结束。
const hint = computed(() => {
  if (evidenceError.value) return evidenceError.value;
  const value = summary.value;
  if (!evidence.value) return '';
  if (evidence.value.unavailableReason) return evidence.value.unavailableReason;
  if (!value) return '';
  if (value.baselineStatus === 'pending') return '基线计算中…';
  if (value.baselineStatus === 'late') return '首个有效高度晚于开喂超过 40 分钟，起始高度未知，无法计算膨胀倍数。';
  if (value.baselineStatus === 'insufficient') return '基线采样不足，暂无法计算膨胀倍数。';
  if (value.coverageStartsLate) return value.baselineSource === 'manual'
    ? '设备关联晚于本轮喂养开始；已按手工起始高度计算膨胀倍数。'
    : '设备关联晚于本轮喂养开始，本轮设备覆盖不完整。';
  if (value.coverageBroken) return '本轮中间有一段时间设备未关联（换绑空窗期），这段时间的读数未计入；已有起始基线不受影响。';
  if (evidence.value.readNotice) return evidence.value.readNotice;
  if (value.heightStale) return '设备数据已中断，膨胀倍数沿用上次读数。';
  if (value.baselineIncomplete) return '基线采样未满，膨胀倍数仅供参考。';
  if (!value.measurementCount) return NO_SAMPLE_HINT;
  return '';
});
const curveText = computed(() => curveCopy({ evidence: evidence.value, evidenceError: evidenceError.value, hint: hint.value, hasCharts: !!roundCharts.value }));
watch(asideDate, (value) => { if (headerAside) headerAside.value = value; }, { immediate: true });
let generation = 0;
watch([() => user.value?.id, () => route.params.id], async ([userId, id]) => {
  const token = ++generation;
  record.value = null; evidence.value = null; evidenceError.value = '';
  name.value = '名称不可用'; error.value = ''; loading.value = false;
  deleteOpen.value = false; deleting.value = false; expansionHelpOpen.value = false;
  if (!userId) { error.value = '请登录后查看云端记录。'; return; }
  loading.value = true;
  try {
    const value = await getCareRecord(id, { userId });
    if (token !== generation) return;
    if (value?.kind === 'observation') {
      await router.replace({ path: `/reports/${value.id}`, query: { returnTo: returnTo.value } });
      return;
    }
    if (value?.kind !== 'feeding') throw new Error('记录类型不支持，请返回记录列表查看。');
    record.value = value;
    // 轮次详情与记录页共用同一份证据，避免列表和详情对状态给出不同结论。
    const [starters, proof] = await Promise.all([
      listStarters({ userId, includeArchived: true }).catch(() => []),
      // 证据包含整轮采样，短时间内重复进入直接复用；任何写入都会推进修订号使旧结果失效。
      cachedRead(
        feedingEvidenceCacheKey(userId, value.starter_id, value.id),
        () => loadFeedingEvidence(userId, value.starter_id, value.id),
        { ttl: READ_TTL.records }
      ).catch((cause) => ({ error: cause }))
    ]);
    if (token !== generation) return;
    name.value = starters.find((item) => item.id === value.starter_id)?.name || '名称不可用';
    if (proof?.error) evidenceError.value = proof.error?.message || '设备证据读取失败，本轮仅保留喂养事实。';
    else evidence.value = proof;
  } catch (cause) { if (token === generation) error.value = cause.message || '记录加载失败。'; }
  finally { if (token === generation) loading.value = false; }
}, { immediate: true });
// 删除是硬删除（见 029_care_record_delete.sql）：先二次确认，再按当前记录/账号提交；
// 提交期间禁用按钮并复用 generation 防止「切到另一条记录后旧请求才返回」把用户带走。
async function removeRecord() {
  const target = record.value;
  const userId = user.value?.id;
  if (!target || !userId || deleting.value) return;
  const token = generation;
  deleting.value = true;
  error.value = '';
  try {
    await deleteCareRecord(target.id, { userId });
    deleteOpen.value = false;
    if (token !== generation) return;
    // 回到日记（returnTo 已在 computed 里校验为 /diary 路径），用 replace 让返回键不再回到已删除的记录。
    await router.replace(returnTo.value);
  } catch (cause) {
    if (token !== generation) return;
    deleteOpen.value = false;
    error.value = cause?.message || '删除记录失败，请重试。';
  } finally {
    if (token === generation) deleting.value = false;
  }
}
onScopeDispose(() => { generation++; if (headerAside) headerAside.value = ''; });
</script>

<template>
  <main class="m-page mobile-record-detail">
    <p v-if="roundMeta" class="round-meta">{{ roundMeta }}</p>
    <div v-if="loading" class="m-skeleton" role="status" aria-label="正在加载"><span></span><span></span><span></span></div>
    <p v-if="error" class="m-error" role="alert">{{ error }}</p>
    <section v-if="record" class="feed-summary" aria-label="本次喂养">
      <span class="feed-cell">
        <span class="feed-head"><span class="disc"><img :src="iconScales" alt="" width="16" height="16" /></span><span class="feed-label">喂养比例</span></span>
        <strong class="feed-value">{{ describeField('ratio', record.ratio) }}</strong>
      </span>
      <span class="feed-cell">
        <span class="feed-head"><span class="disc"><img :src="iconTimer" alt="" width="16" height="16" /></span><span class="feed-label">已发酵</span></span>
        <strong class="feed-value">{{ durationText }}</strong>
      </span>
    </section>
    <section v-if="record" class="round-curves" aria-label="本轮曲线">
      <h2 class="curve-title">本轮曲线</h2>
      <p v-if="curveText.hint" class="window-hint">{{ curveText.hint }}</p>
      <div v-if="roundCharts" class="metric-stack">
        <div v-if="roundCharts.expansion" class="metric-chart is-rise">
        <MDraggableChart label="膨胀倍数" caption="最高" unit="倍" :value-text="peakExpansion" :digits="2" color="var(--brand-primary)" :height="200" :points="roundCharts.expansion" :from="roundCharts.from" :to="roundCharts.to">
          <template #label-action>
            <button type="button" class="expansion-help-trigger" aria-label="了解膨胀倍数如何计算" aria-haspopup="dialog" :aria-expanded="expansionHelpOpen" @click="expansionHelpOpen = true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1.5 1-1.5 1.9V14" /><path d="M12 17h.01" /></svg>
            </button>
          </template>
        </MDraggableChart>
      </div>
      <div v-if="roundCharts.temperature" class="metric-chart is-temp">
        <MDraggableChart label="温度" caption="平均" :value-text="averageText(roundCharts.temperature, 1, '°C')" unit="°C" color="var(--brand-primary)" :height="126" :points="roundCharts.temperature" :from="roundCharts.from" :to="roundCharts.to" />
      </div>
      <div v-if="roundCharts.humidity" class="metric-chart is-humidity">
        <MDraggableChart label="湿度" caption="平均" :value-text="averageText(roundCharts.humidity, 0, '%')" unit="%" :digits="0" color="var(--brand-primary)" :height="126" :points="roundCharts.humidity" :from="roundCharts.from" :to="roundCharts.to" />
      </div>
      </div>
      <div v-else class="curve-empty">
        <p>{{ curveText.emptyMessage }}</p>
        <RouterLink v-if="deviceTrendTarget" class="curve-link" :to="deviceTrendTarget">查看当日设备数据</RouterLink>
      </div>
    </section>
    <details v-if="record" class="detail-more">
      <summary>本轮记录</summary>
      <p class="m-muted">{{ name }}<template v-if="when"> · {{ when }}</template></p>
      <div class="window-head">
        <div><strong>{{ describeField('ratio', record.ratio) }}</strong><small>喂养比例（老种 : 水 : 面粉）</small></div>
        <span v-if="state" class="window-state" :data-tone="state.tone">{{ state.label }}</span>
      </div>
      <div class="window-grid">
        <div><span>开始</span><strong>{{ windowRange?.from || '--' }}</strong></div>
        <div>
          <span>{{ summary?.windowClosed ? '结束' : '现在' }}</span>
          <strong>{{ windowRange?.to || '--' }}<span v-if="windowRange?.offset" class="day-offset">{{ windowRange.offset }}</span></strong>
        </div>
        <div><span>{{ summary?.windowClosed ? '历时' : '已发酵' }}</span><strong>{{ durationText }}</strong></div>
      </div>
      <p v-if="endReasonText" class="window-end">结束原因：{{ endReasonText }}</p>
      <div class="measure-grid">
        <div><span>起始高度</span><strong>{{ baseline == null ? '—' : `${Number(baseline).toFixed(1)} mm` }}</strong><small>{{ baselineSourceText }}</small></div>
        <div><span>{{ summary?.windowClosed ? '结束高度' : '当前高度' }}</span><strong>{{ currentHeight == null ? '—' : `${currentHeight.toFixed(1)} mm` }}</strong></div>
        <div><span>膨胀倍数</span><strong>{{ expansionText }}</strong></div>
      </div>
      <p v-if="temperatureText" class="window-meta">轮次均温 {{ temperatureText }}</p>
      <!-- 提示只在「本轮曲线」里说一次，这里不再重复。 -->
      <p v-if="evidenceText" class="window-meta">{{ evidenceText }}</p>
    </details>
    <section v-if="record" class="m-card">
      <template v-if="weights"><h2>投喂重量</h2><p>{{ weights }}</p></template>
      <div class="card-actions">
        <RouterLink class="m-secondary" :to="{ path: '/checkin', query: { starter: record.starter_id, feeding: record.id, mode: 'diagnosis' } }">诊断本次喂养</RouterLink>
        <button type="button" class="m-secondary m-danger" :disabled="deleting" @click="deleteOpen = true">{{ deleting ? '正在删除…' : '删除记录' }}</button>
      </div>
    </section>
    <MSheet :open="expansionHelpOpen" title="膨胀倍数怎么算？" description="用高度的变化，直观了解酵种涨到多大。" @close="expansionHelpOpen = false">
      <div class="expansion-help">
        <figure class="expansion-help-figure">
          <svg viewBox="0 0 280 112" role="img" aria-labelledby="expansion-help-figure-title">
            <title id="expansion-help-figure-title">起始高度 100 毫米，当前高度 200 毫米，200 除以 100 等于 2.00 倍</title>
            <g fill="none" stroke="var(--text-secondary)" stroke-width="1.4" stroke-linejoin="round">
              <path d="M50 18h48l-4 82H54z M50 29h48" />
              <path d="M184 18h48l-4 82h-40z M184 29h48" />
            </g>
            <path d="M55 69h38l2 29H54z" fill="var(--m-chart-rise)" stroke="var(--brand-primary)" stroke-width="1.2" stroke-linejoin="round" />
            <path d="M189 39h38l2 59h-40z" fill="var(--m-chart-rise)" stroke="var(--brand-primary)" stroke-width="1.2" stroke-linejoin="round" />
            <g stroke="var(--brand-action)" stroke-width="1" stroke-dasharray="3 3">
              <path d="M100 69h45 M100 100h45 M235 39h30 M235 100h30" />
            </g>
            <g fill="var(--brand-primary)"><path d="m112 81 5 5-5 5z M126 81l-5 5 5 5z M247 56l5 5-5 5z M260 56l-5 5 5 5z" /></g>
            <g fill="var(--text-primary)" font-size="11" text-anchor="middle">
              <text x="74" y="54">100 mm</text><text x="208" y="29">200 mm</text>
              <text x="122" y="66" font-size="9">高度</text><text x="253" y="49" font-size="9">高度</text>
              <text x="74" y="112">起始</text><text x="208" y="112">当前</text>
            </g>
          </svg>
          <figcaption>200 mm ÷ 100 mm = <strong>2.00倍</strong></figcaption>
        </figure>
        <p class="expansion-help-formula">膨胀倍数 = 当前高度 ÷ 起始高度</p>
        <p class="expansion-help-note">起始高度为 1.00倍；涨到原来的两倍高，就是 2.00倍。</p>
        <div class="expansion-help-heights">
          <h3>查看原始高度</h3>
          <p>展开本页「本轮记录」，可查看起始高度与{{ summary?.windowClosed ? '结束' : '当前' }}高度（mm）。</p>
          <template v-if="deviceTrendTarget">
            <p>原始高度曲线位于「设备数据」页面，可在上方日期切换历史数据。</p>
            <RouterLink class="m-secondary expansion-help-link" :to="deviceTrendTarget" @click="expansionHelpOpen = false">查看原始高度曲线<span aria-hidden="true">›</span></RouterLink>
          </template>
          <p v-else>本轮没有可查看的设备数据；可在首页关联设备后，进入「详情 → 数据详情」查看「高度」曲线。</p>
        </div>
      </div>
    </MSheet>
    <MConfirmDialog :open="deleteOpen" danger title="删除记录" message="删除后，这次喂养记录以及本轮的设备证据与曲线都会一并移除，且无法恢复。相邻两轮会按剩余的记录重新计算。" confirm-label="删除" cancel-label="取消" @cancel="deleteOpen = false" @confirm="removeRecord" />
  </main>
</template>

<style scoped>
.mobile-record-detail{overflow-wrap:anywhere}
.round-meta{margin:0;color:var(--text-secondary);font-size:11px;line-height:16px}
.feed-summary{display:grid;grid-template-columns:1fr 1fr;min-height:76px;padding:8px 0;border-radius:var(--radius-card);background:var(--surface-card);box-shadow:var(--m-shadow)}
.feed-cell{display:grid;gap:4px;align-content:start;min-width:0;padding:0 18px}
.feed-cell+.feed-cell{border-left:1px solid var(--border-warm)}
.feed-head{display:flex;align-items:center;gap:6px;min-width:0}
.disc{display:grid;place-items:center;flex:none;width:26px;height:26px;border-radius:50%;background:var(--m-icon-disc)}
.disc img{display:block}
.feed-label{font-size:14px;line-height:21px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.feed-value{font-size:16px;line-height:24px;font-weight:500}
.round-curves{display:grid;gap:12px}
.curve-title{margin:0;font-size:14px;line-height:21px;font-weight:500;color:var(--text-secondary)}
.metric-stack{display:grid;gap:12px}
.curve-empty{display:grid;gap:8px;padding:16px;border-radius:var(--radius-card);background:var(--surface-card);color:var(--text-secondary);font-size:13px;line-height:19px}
.curve-empty p{margin:0}
.curve-link{color:var(--brand-action);font-weight:500;text-decoration:none}
.metric-chart{padding:12px 16px 16px;border:0;border-radius:var(--radius-card);background:var(--m-chart-rise)}
.metric-chart.is-temp{background:var(--m-chart-warm)}
.metric-chart.is-humidity{background:var(--m-chart-pale)}
.metric-chart :deep(.series-head){display:flex;align-items:baseline;justify-content:space-between;margin-bottom:8px}
.metric-chart :deep(.series-label){display:flex;align-items:center;min-width:0;font-size:14px;font-weight:500;letter-spacing:0;line-height:20px;color:var(--text-primary)}
.metric-chart :deep(.series-value){font-size:16px;font-weight:500;line-height:23px;color:var(--text-primary)}
.metric-chart :deep(.series-delta),.metric-chart :deep(.series-now){display:none}
.metric-chart :deep(.series-value-label),.metric-chart :deep(.series-time-label){color:var(--m-chart-ink);border-radius:6px;font-weight:500;box-shadow:none}
.expansion-help-trigger{display:grid;place-items:center;flex:none;width:32px;height:32px;min-height:32px;margin:-6px -4px -6px 2px;padding:5px;border:0;border-radius:50%;background:transparent;color:var(--text-secondary);cursor:pointer}
.expansion-help-trigger svg{display:block;width:18px;height:18px}
.expansion-help{display:grid;gap:12px;font-size:14px;line-height:21px}
.expansion-help p,.expansion-help h3,.expansion-help-figure{margin:0}
.expansion-help-figure{overflow:hidden;border-radius:var(--radius-card);background:var(--m-chart-rise);text-align:center}
.expansion-help-figure svg{display:block;width:100%;height:auto}
.expansion-help-figure figcaption{padding:0 12px 14px;font-variant-numeric:tabular-nums}
.expansion-help-figure strong{font-weight:500;color:var(--brand-action)}
.expansion-help-formula{text-align:center;font-size:16px;font-weight:500}
.expansion-help-note{color:var(--text-secondary)}
.expansion-help-heights{display:grid;gap:8px;padding-top:12px;border-top:1px solid var(--border-warm)}
.expansion-help-heights h3{font-size:14px;line-height:21px;font-weight:500}
.expansion-help-heights p{color:var(--text-secondary)}
.expansion-help-link{justify-content:space-between;width:100%;margin-top:4px;color:var(--brand-action)}
.expansion-help-link span{font-size:20px;line-height:1}
.detail-more{border-top:1px solid var(--border-warm);border-bottom:1px solid var(--border-warm)}
.detail-more summary{display:flex;align-items:center;min-height:44px;cursor:pointer;font-size:14px;font-weight:500}
.m-card{margin:1rem 0;padding:1rem;border:1px solid var(--border-default);background:var(--surface-card)}
.m-card h2{margin:0 0 .35rem;font-size:.9rem}
.m-card p{margin:.2rem 0 .6rem}
header h1{margin:0}
header p{margin:.25rem 0 0;font-size:.8rem}
.window-head{display:flex;align-items:flex-start;justify-content:space-between;gap:.6rem}
.window-head strong{display:block;font-size:1rem}
.window-head small{display:block;margin-top:.15rem;font-size:.7rem;color:var(--text-secondary)}
.window-state{padding:.15rem .5rem;border-radius:var(--radius-badge);background:var(--info-bg);color:var(--info-text);font-size:.7rem;font-weight:600;white-space:nowrap}
.window-state[data-tone="closed"]{background:var(--success-bg);color:var(--success-text)}
.window-state[data-tone="pending"]{background:var(--warning-bg);color:var(--warning-text)}
.window-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.5rem;margin-top:.85rem}
.window-grid > div{display:grid;gap:.1rem;min-width:0}
.window-grid span{font-size:.68rem;color:var(--text-secondary)}
.window-grid strong{font-size:.95rem;font-variant-numeric:tabular-nums;white-space:nowrap}
.window-grid .day-offset{display:inline-grid;place-items:center;min-width:.85rem;height:.75rem;margin-left:.2rem;padding:0 .12rem;border-radius:var(--radius-badge);background:var(--danger-bg);color:var(--danger-text);font-size:.52rem;line-height:1;font-weight:600}
.window-end{margin:.6rem 0 0;font-size:.75rem;color:var(--text-secondary)}
.measure-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.5rem;margin-top:.85rem;padding-top:.75rem;border-top:1px solid var(--border-subtle)}
.measure-grid > div{display:grid;gap:.1rem;min-width:0}
.measure-grid span{font-size:.68rem;color:var(--text-secondary)}
.measure-grid strong{font-size:1rem;font-variant-numeric:tabular-nums;white-space:nowrap}
.measure-grid small{font-size:.62rem;color:var(--text-secondary)}
.window-meta{margin:.6rem 0 0;font-size:.72rem;color:var(--text-secondary)}
.window-hint{margin:.6rem 0 0;padding:.5rem .6rem;border-radius:var(--radius-control);background:var(--warning-bg);font-size:.72rem;line-height:1.5;color:var(--warning-text)}
.metric-chart :deep(.series-plot){height:var(--m-chart-height,126px)}
.metric-chart :deep(.series-body svg){display:block;width:100%;height:var(--m-chart-height,126px)}
.m-secondary{display:inline-flex;align-items:center;min-height:48px;padding:0 1rem;border:1px solid var(--border-input);color:inherit;text-decoration:none}
/* 诊断入口在左、删除在右并始终同一行；空间不足时省略诊断文案，两个标签均不换行。 */
.card-actions{display:flex;align-items:stretch;flex-wrap:nowrap;gap:.5rem}
.card-actions .m-secondary{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card-actions .m-danger{flex:0 0 auto;margin-left:auto;padding:0 .85rem;border-color:var(--border-input);color:var(--danger-text);white-space:nowrap}
.card-actions .m-danger:active:not(:disabled){background:var(--danger-bg)}
.card-actions .m-danger:disabled{opacity:.55;cursor:not-allowed}
.m-error{color:var(--danger-text)}
</style>
