import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc';
import * as Vue from 'vue';
import { recentRecordDays, validLocalDay, recordDayRange, normalizeRecordsQuery, recordsDetailTarget, recordsDayModel, recordDeviceMetrics, roundState, createRecordsLoader, formalMeasurementDays, markReadRange } from '../src/lib/mobile-records.js';
import { formatExpansionRatio } from '../src/services/feeding-analysis.service.js';

const source = await readFile(new URL('../src/views/mobile/MobileDiary.vue', import.meta.url), 'utf8');
const trendSource = await readFile(new URL('../src/views/mobile/MobileTrend.vue', import.meta.url), 'utf8');
const { descriptor, errors } = parse(source);
assert.deepEqual(errors, []);
compileScript(descriptor, { id: 'records-test' });
assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: 'MobileDiary.vue', id: 'records-test' }).errors, []);
const tokens = await readFile(new URL('../src/assets/tokens.css', import.meta.url), 'utf8');
const mobileCss = await readFile(new URL('../src/assets/mobile.css', import.meta.url), 'utf8');
assert.match(tokens, /--radius-badge:\s*4px/);
for (const css of [mobileCss, source, await readFile(new URL('../src/views/mobile/MobileDeviceHome.vue', import.meta.url), 'utf8'), trendSource]) {
  assert.doesNotMatch(css, /border-radius:\s*999px/i, 'pill radius must use shape tokens');
}
assert.match(source, /\.date-cell\{[^}]*border-radius:var\(--radius-control\)/);
assert.match(source, /\.date-grid-shared \.date-cell\{[^}]*min-height:0;height:36px/);
assert.doesNotMatch(source, /\.date-cell\{[^}]*border-radius:\s*\d+%/);
assert.match(source, /recentRecordDays\(\)/);
assert.match(source, /展开日历/);
assert.match(source, /class="month-row"[\s\S]*class="date-calendar"/);
assert.match(source, /class="date-grid date-grid-shared"[\s\S]*v-for="item in dateCells"/);
assert.match(source, /:key="item\.value" :data-date="item\.value"/);
assert.match(source, /const firstRects = new Map[\s\S]*first\.left - last\.left[\s\S]*first\.top - last\.top/);
assert.match(source, /cell\.animate\(\[\{ opacity: 0 \}, \{ opacity: 1 \}\]/);
assert.match(source, /grid-template-rows:82px/);
assert.match(source, /height:82px/);
assert.match(source, /shiftWeek/);
assert.match(source, /aria-label="选择年月"/);
assert.match(source, /MWheelPicker/);
assert.doesNotMatch(source, /week-rows|weekLabel|compactWeek|blank-|repeat\(6,34px\)|auto-fit/);
assert.match(source, /weekday-row weekday-row-shared[\s\S]*v-for="item in weekdayColumns"[\s\S]*class="date-grid date-grid-shared"/);
assert.match(source, /weekdayRects = new Map[\s\S]*weekdayRow\.children[\s\S]*duration: moveDuration, easing/);
assert.match(source, /--motion-move/);
assert.match(source, /--ease-expand/);
assert.doesNotMatch(source, /<small>\{\{ item\.weekday \}\}<\/small>/);
assert.match(source, /prefers-reduced-motion: reduce/);
assert.match(source, /selectStarter/);
assert.doesNotMatch(source, /全部酵种|所有酵种|m-filters|类型筛选|对象<select|legend=/);
// 日记标题留在页首；酵种医生跟着当天摘要，并沿用选中酵种进入轮次选择。
assert.match(source, /class="diary-head"[\s\S]*<h1>日记<\/h1>/);
assert.match(source, /class="doctor-link"[\s\S]*path: '\/doctor\/rounds'/);
assert.match(source, /selectedStarterId \? \{ starter: selectedStarterId \}/);
assert.match(source, /酵种医生/);
assert.match(source, /\.diary-head\{[^}]*min-height:36px/);
assert.match(source, /当天喂养/);
// 观察/诊断页头部与步骤条。
const checkinSource = await readFile(new URL('../src/views/mobile/MobileCheckin.vue', import.meta.url), 'utf8');
assert.match(checkinSource, /class="checkin-head"[\s\S]*class="observe-index"/);
assert.match(checkinSource, /class="step-track"[\s\S]*stepMeta\.total/);
assert.match(checkinSource, /\.step-track li\.active \.step-dot\s*\{\s*background:\s*var\(--brand-action\)/);
assert.match(checkinSource, /checkin-starter/);
// 一级页面不再逐台列出设备：只留一个「本日全部数据 ›」胶囊入口，曲线下放到各轮次，采样明细走设备二级页。
assert.match(source, /deviceBlocks/);
assert.match(source, /本日全部数据 ›/);
assert.doesNotMatch(source, />单日数据</);
assert.doesNotMatch(source, /本日设备数据|在线 \{\{ item\.online \}\}|\{\{ item\.count \}\} 条采样|device-row|chart-group/, 'the old per-device rows are gone');
assert.match(source, /<RouterLink class="day-data-pill" :to="dayDataBlock\.to">/);
assert.match(source, /const dayDataBlock = computed\(\(\) => deviceBlocks\.value\.reduce\(\(best, item\) => \(!best \|\| item\.count > best\.count \? item : best\), null\)\)/, 'multiple devices link to the one with the most samples');
assert.match(source, /<small v-if="dayDataPartial" class="day-data-note">部分采样未完整加载/);
assert.match(source, /\.day-data-pill\{[^}]*border-radius:var\(--radius-pill\);background:var\(--m-disc\);color:var\(--m-text-link\)/, 'pill uses existing tokens only');
assert.doesNotMatch(source.match(/\.day-data-pill\{[^}]*\}/)[0], /#[0-9a-f]{3,8}/i);
// 年月白卡：滚轮渐隐用卡片底色；「完成」在文档流里并压在渐隐之上，不再绝对定位到滚轮底部。
assert.match(source, /\.month-wheels\{--m-wheel-fade-bg:var\(--surface-card\);[^}]*isolation:isolate/);
assert.match(source, /\.month-wheel-done\{position:relative;z-index:3;grid-column:1 \/ -1;justify-self:end/);
assert.match(await readFile(new URL('../src/components/mobile/MWheelPicker.vue', import.meta.url), 'utf8'), /\.m-wheel-fade-top \{[^}]*var\(--m-wheel-fade-bg, var\(--surface-page\)\)/);
assert.match(source, /最高膨胀倍数/);
assert.match(source, /平均温度/);
assert.match(source, /平均湿度/);
// 轮次卡片是当天的主线，「本日全部数据」胶囊排在卡片之后、观察记录之前。
// 跨日标记真正渲染到卡片上（原来只拼进 sub 却没有模板消费），计数把当天开始与跨日延续分开。
assert.match(source, /<span v-if="item\.carried" class="feed-card-carried">跨日延续<\/span>/, 'a carried round is visibly marked');
assert.match(source, /\.feed-card-carried\{/);
assert.match(source, /跨日延续 \$\{carried\} 轮/);
assert.match(source, /model\.value\?\.continuationCount \?\? model\.value\?\.continuations\?\.length/, 'old persisted snapshots without the new field still get a caption');
assert.match(source, /开始前设备已停止上传|结束前设备已停止上传|设备已停止上传/);
assert.doesNotMatch(source, /沿用上次读数/, 'the card no longer claims the three metrics are frozen');
assert.ok(source.indexOf('record-group round-group') < source.indexOf('record-group day-data-group'), 'rounds appear above the day-data pill');
assert.ok(source.indexOf('record-group day-data-group') < source.indexOf('record-group observation-group'), 'the pill stays where the old group sat');
assert.match(source, /class="feed-card"/);
assert.match(source, /metrics: roundMetrics\(item\)/);
assert.match(source, /<span v-if="item\.hint" class="feed-card-hint">\{\{ item\.hint \}\}<\/span>/, 'the card renders its quality reason');

// 执行真实 MobileDiary setup：卡片倍数只能来自 summary 的可信基线，不能绕过迟到判定重算。
{
  const compiledDiary = compileScript(descriptor, { id: 'diary-card-test' });
  const setupCode = compiledDiary.content.replace(/import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/g, (_, bindings, path) => {
    if (bindings.trim().startsWith('{')) return `const ${bindings.replace(/\bas\b/g, ':')} = modules[${JSON.stringify(path)}];`;
    return `const ${bindings.trim()} = modules[${JSON.stringify(path)}];`;
  }).replace('export default', 'return');
  const route = Vue.reactive({ name: 'other', query: {} });
  const noopModule = new Proxy({}, { get: () => () => {} });
  const modules = new Proxy({
    vue: { ...Vue, onMounted: () => {}, onActivated: () => {}, onUnmounted: () => {} },
    'vue-router': { useRoute: () => route, useRouter: () => ({ resolve: ({ path, query }) => ({ fullPath: `${path}?${new URLSearchParams(query)}` }), replace: async () => {} }) },
    '../../composables/useAuth.js': { useAuth: () => ({ user: Vue.ref(null), init() {} }) },
    '../../composables/useDesktopLayout.js': { useDesktopLayout: () => ({ isDesktop: Vue.ref(false) }) },
    '../../services/feeding-analysis.service.js': { formatExpansionRatio },
    '../../lib/mobile-records.js': await import('../src/lib/mobile-records.js'),
    '../../lib/read-cache.js': { peekReadCache: () => null, primeReadCache() {}, readCacheKey: (parts) => parts.join(':'), readRevision: () => 0 },
    '../../lib/mobile-selection.js': { readSelectedStarter: () => '', rememberSelectedStarter() {} },
    '../../lib/mobile-guest.js': { guestLoginTarget: () => '/login', guestRegisterTarget: () => '/register', isAuthPending: () => false, isGuest: () => true }
  }, { get: (target, path) => path in target ? target[path] : noopModule });
  const component = new Function('modules', setupCode)(modules);
  const scope = Vue.effectScope();
  const page = Vue.proxyRefs(scope.run(() => component.setup({}, { expose() {} })));
  const at = (minutes) => new Date(Date.UTC(2026, 11, 4, 5, 30) + minutes * 60000).toISOString();
  const feed = { id: 'late-feed', kind: 'feeding', starter_id: 's1', occurred_at: at(0), ratio: '1:2:2', input: {} };
  const link = { starter_id: 's1', device_id: 'd1', active_from: at(-1), active_to: null };
  // 真实 13:30 案例：13:33 / 13:43 / 13:53 / 14:03 / 14:13 的首五个有效高度均值 51.42mm。
  const heights = [51.1, 50.7, 51.4, 49.6, 54.3, 70.1];
  const samples = heights.map((height_mm, index) => ({ starter_id: 's1', device_id: 'd1', recorded_at: at(index < 5 ? 3 + index * 10 : 135), mode: 'fer', sensor_error: false, height_mm, temperature_c: 27, humidity_percent: 90 }));
  const dayModel = (rows, now, input = {}, links = [link]) => recordsDayModel({
    day: '2026-12-04', facts: [{ ...feed, input }], now: Date.parse(now),
    context: { feedings: [{ ...feed, input }], closures: [], closuresComplete: true, notices: [] },
    devices: { links, samples: rows, summaries: [{ id: 'day-device', device_id: 'd1', samples: rows, partial: false }] }
  });
  page.model = dayModel(samples, at(135));
  await Vue.nextTick();
  assert.equal(page.roundCards.length, 1);
  assert.equal(page.roundCards[0].metrics.peak, '1.36倍', 'healthy card uses the established 51.42mm baseline');
  assert.equal(page.roundCards[0].metrics.temp, '27°C');
  assert.equal(page.roundCards[0].metrics.humidity, '90%');
  assert.equal(page.roundCards[0].state, '进行中');
  assert.equal(page.roundCards[0].hint, '');
  const expectedLateDuration = page.roundCards[0].durationLabel;
  const actualNow = Date.now(); const restoreNow = page.model.asOf;
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(page.roundCards[0].durationLabel, expectedLateDuration, 'restored snapshot duration stays at the summary cutoff instead of wall clock');
  assert.equal(Date.parse(restoreNow) <= actualNow, true);

  // 真实 12-04 13:30 案例：设备在开喂后才绑定，但此前这台设备没有任何别的酵种在用。
  // 归属回填到开喂时刻后，首五点均值 51.42mm 照旧建立基线 → 1.36 倍、进行中，不再是「数据不足」。
  const lateLink = [{ ...link, active_from: at(60) }];
  page.model = dayModel(samples, at(135), {}, lateLink);
  await Vue.nextTick();
  assert.equal(page.roundCards[0].metrics.peak, '1.36倍', 'a late bind with no competing owner backfills the head samples');
  assert.equal(page.roundCards[0].state, '进行中');
  assert.equal(page.roundCards[0].hint, '', 'no coverage warning when the head gap provably belongs to this round');

  // 设备确实从开喂后才开始传数据（本轮没有任何设备在观测）：基线取最早可见的五点，倍数照算。
  const lateSamples = [56.8, 61.4, 61.7, 62.8, 66.8, 70.1].map((height_mm, index) => ({ ...samples[index], height_mm, recorded_at: at(65 + index * 14) }));
  page.model = dayModel(lateSamples, at(139));
  await Vue.nextTick();
  assert.equal(page.roundCards[0].metrics.peak, '1.13倍', 'the baseline still averages the first visible points (61.90mm)');
  assert.equal(page.roundCards[0].metrics.temp, '27°C', 'environment metrics survive a late first height');
  assert.equal(page.roundCards[0].metrics.humidity, '90%');

  page.model = dayModel(lateSamples, at(139), { baseline_source: 'manual', baseline_height_mm: 51.42 });
  await Vue.nextTick();
  assert.equal(page.roundCards[0].metrics.peak, '1.36倍', 'a valid manual baseline survives late sampling');
  assert.equal(page.roundCards[0].state, '进行中');
  assert.doesNotMatch(page.roundCards[0].hint, /关联有中断/);

  // 关联晚于开喂且期间设备被别的酵种占用：不能回填，徽章与原因照实说覆盖不完整。
  const otherStarter = { starter_id: 's2', device_id: 'd1', active_from: at(-30), active_to: at(55) };
  page.model = dayModel(samples, at(139), { baseline_source: 'manual', baseline_height_mm: 51.42 }, [{ ...link, active_from: at(55) }, otherStarter]);
  await Vue.nextTick();
  assert.equal(page.roundCards[0].metrics.peak, '1.36倍', 'the manual ratio still comes from the summary');
  assert.equal(page.roundCards[0].state, '关联晚于开喂');
  assert.match(page.roundCards[0].hint, /关联晚于开喂/);

  // 中途断档：基线不动，倍数照算，徽章说明中断而不是把它归成数据不足。
  const gapLinks = [{ ...link, active_to: at(52) }, { ...link, active_from: at(95) }];
  const gapRows = [51.1, 50.7, 51.4, 49.6, 54.3].map((height_mm, index) => ({ ...samples[index], recorded_at: at(3 + index * 10) }))
    .concat([{ ...samples[5], recorded_at: at(100) }]);
  page.model = dayModel(gapRows, at(105), {}, gapLinks);
  await Vue.nextTick();
  assert.equal(page.roundCards[0].metrics.peak, '1.36倍', 'a mid-round gap keeps the frozen baseline and the ratio');
  assert.equal(page.roundCards[0].state, '关联有中断');
  assert.match(page.roundCards[0].hint, /关联有中断/);
  assert.doesNotMatch(page.roundCards[0].hint, /起始高度未知/);

  // 读缓存恢复：旧快照没有 asOf 时不能拿来配当前时钟。
  assert.match(source, /!saved\.model\?\.asOf/, 'snapshots without a cutoff are re-read instead of rendered against wall clock');
  scope.stop();
}
// 结束时间留在独立字段，标题和链接都不能误用路由对象 to。
assert.match(source, /toLabel: closed \? range\.to : '现在'/);
assert.match(source, /:to="item\.to"/);
assert.doesNotMatch(source, /\{\{ item\.to \}\}/);
assert.doesNotMatch(source, /to: closed \? range\.to : '现在'/);
// 跨日不再用 +/- 天圆标：轮次标题直接补日期前缀（startedLabel），一级卡片只回答「几点到几点」。
assert.match(source, /startedLabel: carried \? `\$\{new Date\(from\)\.getMonth\(\) \+ 1\} 月 \$\{new Date\(from\)\.getDate\(\)\} 日 \$\{range\.from\}`/);
assert.doesNotMatch(source, /dayOffsetText|fromOffset|toOffset|day-offset/);
assert.doesNotMatch(source, /chartGroups|windowBands|dayStartIso|dayEndIso/);
assert.match(source, /详情 ›/);
assert.doesNotMatch(source, /deviceItem|device-metrics/);
assert.match(trendSource, /设备状态/);
assert.match(trendSource, /deviceStatus/);
// 全天曲线属于设备二级页，一级记录页只留文字摘要。
assert.match(trendSource, /全天数据/);
// 采样明细默认折叠，用户点开才展开。
assert.match(trendSource, /<details class="table-details">[\s\S]*<summary class="chart-title">/);
assert.doesNotMatch(trendSource, /<details[^>]*\sopen[\s>]/);
assert.doesNotMatch(trendSource, /window-list/);
assert.deepEqual(roundState({ windowStatus: 'closed', windowEndReason: 'next_feeding' }), { label: '已结束', tone: 'closed' });
assert.deepEqual(roundState({ windowStatus: 'closed', windowEndReason: 'manual' }), { label: '手动结束', tone: 'closed' });
assert.deepEqual(roundState({ windowStatus: 'closed', windowEndReason: 'auto' }), { label: '自动结束', tone: 'closed' });
assert.deepEqual(roundState({ windowStatus: 'in_progress', baselineStatus: 'pending' }), { label: '基线计算中', tone: 'pending' });
assert.deepEqual(roundState({ windowStatus: 'in_progress', dataQuality: 'stale' }), { label: '数据中断', tone: 'pending' });
assert.deepEqual(roundState({ windowStatus: 'in_progress', dataQuality: 'insufficient' }), { label: '数据不足', tone: 'pending' });
assert.deepEqual(roundState({ windowStatus: 'in_progress', dataQuality: 'partial', coverageStartsLate: true }), { label: '关联晚于开喂', tone: 'pending' });
assert.deepEqual(roundState({ windowStatus: 'in_progress', dataQuality: 'partial', coverageBroken: true }), { label: '关联有中断', tone: 'pending' });
assert.deepEqual(roundState({ windowStatus: 'in_progress', dataQuality: 'partial', baselineIncomplete: true }), { label: '基线采样未满', tone: 'pending' });
assert.deepEqual(roundState({ windowStatus: 'in_progress', dataQuality: 'partial' }), { label: '数据不完整', tone: 'pending' });
assert.deepEqual(roundState({ windowStatus: 'in_progress', baselineStatus: 'established', dataQuality: 'complete' }), { label: '进行中', tone: 'active' });
// 离开记录页后 query 必然变化；读取与规范化都必须限定在本页，否则会把详情页或今日页顶回列表。
assert.match(source, /onRecordsPage/);
// 再次进入只有写入过数据才丢弃当日缓存，否则直接复用，避免每次进页都重新加载。
assert.match(source, /const changed = readRevision\(\) !== loadedRevision/);
assert.match(source, /if \(changed\) loader\.clear\(\)/);
assert.match(source, /const keep = !!model\.value && loadedPosition === position/);
const days = recentRecordDays(new Date(2026, 9, 22, 23, 45));
assert.equal(days.length, 14);
assert.equal(days[0], '2026-10-09');
assert.equal(days.at(-1), '2026-10-22');
assert.equal(validLocalDay('2026-10-22'), true);
assert.equal(validLocalDay('2026-02-30'), false);
const range = recordDayRange('2026-10-22');
assert.equal(new Date(range.from).getHours(), 0);
assert.equal(new Date(range.to).getDate(), 23);
assert.deepEqual(normalizeRecordsQuery({ starter: 'old', type: 'device', from: 'bad', to: 'bad', page: '1' }, new Date(2026, 9, 22)), { from: '2026-10-22', to: '2026-10-22', page: '1', starter: 'old' });
assert.deepEqual(normalizeRecordsQuery({ starter:'s1', type:'feeding', from:'2026-10-18', to:'2026-10-20', page:'2' }, new Date(2026,9,22)), { from:'2026-10-18', to:'2026-10-18', page:'2', starter:'s1' });
const returnTarget = recordsDetailTarget({ kind: 'device', device_id: 'dev/1', starter_id: 's1', day: days[0] }, '/diary?from=2026-10-09');
assert.equal(returnTarget.path, '/devices/dev%2F1/trend');
assert.equal(returnTarget.query.returnTo, '/diary?from=2026-10-09');
const feeding = { id: 'f1', kind: 'feeding', starter_id: 's1', occurred_at: '2026-10-22T09:00:00Z', ratio: '1:2:2', input: {} };
const next = { id: 'f2', kind: 'feeding', starter_id: 's1', occurred_at: '2026-10-22T15:00:00Z', input: {} };
const observation = { id: 'o1', kind: 'observation', starter_id: 's1', occurred_at: '2026-10-22T11:00:00Z' };
const model = recordsDayModel({ day: '2026-10-22', facts: [feeding, next, observation], context: { feedings: [feeding, next], closures: [{ feeding_id: 'f1', ended_at: '2026-10-22T13:00:00Z', reason: 'manual', detail: 'fallen' }], closuresComplete: true, notices: [] }, devices: { links: [], samples: [], summaries: [] } });
assert.equal(model.feedingCount, 2);
assert.equal(model.events.filter(row => row.kind === 'feeding').length, 2, 'each feeding is a distinct round anchor');
assert.equal(model.events.find(row => row.id === 'f1').summary.windowEndReason, 'manual');
assert.equal(model.events.find(row => row.id === 'f1').closure.detail, 'fallen');
assert.equal(model.events.find(row => row.id === 'f1').summary.measurementCount, 0, 'no device evidence does not erase feeding facts');
const linkedRound = recordsDayModel({
  day: '2026-10-22', facts: [feeding],
  context: { feedings: [feeding], closures: [], closuresComplete: true, notices: [] },
  devices: { links: [{ starter_id: 's1', device_id: 'd1', active_from: '2026-10-20T00:00:00Z', active_to: null }], samples: [], summaries: [] },
  now: Date.parse('2026-10-22T12:00:00Z')
}).events[0];
assert.equal(linkedRound.deviceId, 'd1');
assert.equal(linkedRound.linked, true);
const overnight = recordsDayModel({ day: '2026-10-22', facts: [], context: { feedings: [{ ...feeding, occurred_at: '2026-10-20T12:00:00Z' }], closures: [], closuresComplete: true, notices: [] }, devices: { links: [], samples: [], summaries: [] }, now: Date.parse('2026-10-22T01:00:00Z') });
assert.equal(overnight.continuations.length, 1, 'prior-day active round is a continuation, never a second main entry');
assert.equal(recordDeviceMetrics([]), '暂无有效指标，缺测/休眠/故障样本不作为数值结论');
const excluded = recordDeviceMetrics([{mode:'sleep',sensor_error:false,height_mm:20},{mode:'fer',sensor_error:true,height_mm:40}]);
assert.match(excluded, /暂无有效指标/);
let careCalls = 0;
const loader = createRecordsLoader({ listCareRecords: async ({ limit }) => { careCalls++; return limit ? [feeding] : []; } });
await loader.facts('u1', '2026-10-22', 1);
await loader.facts('u1', '2026-10-22', 1);
assert.equal(careCalls, 1, 'cached day facts avoid repeat reads');
loader.clear(); await loader.facts('u1', '2026-10-22', 1);
assert.equal(careCalls, 2, 'clearing invalidates fact cache');
const scopedStarterIds = [];
const scopedLoader = createRecordsLoader({ listCareRecords: async ({ starterId }) => { scopedStarterIds.push(starterId); return []; } });
await scopedLoader.facts('u1', '2026-10-22', 1, 's1');
await scopedLoader.facts('u1', '2026-10-22', 1, 's2');
assert.deepEqual(scopedStarterIds, ['s1', 's2'], 'a page reads one starter at a time and never reuses another jar cache');
const clock = new Date();
// 取前一完整日：当天刚过零点时不足十分钟，读取摘要会被合理跳过而误伤用例。
const deviceDay = recentRecordDays(clock).at(-2);
const dayStart = new Date(`${deviceDay}T00:00:00`);
const sampleAt = new Date(dayStart.getTime() + 3600000).toISOString();
const activeFrom = new Date(dayStart.getTime() - 86400000).toISOString();
const failingLoader = createRecordsLoader({
  listStarterDeviceLinks: async () => ['ok', 'broken'].map((id) => ({ starter_id: id, device_id: id, active_from: activeFrom, active_to: null })),
  mobileDeviceService: async () => ({ range: async (deviceId) => { if (deviceId === 'broken') throw new Error('offline'); return { complete:true, rows:[{id:'sample',device_id:deviceId,recorded_at:sampleAt,mode:'fer',sensor_error:false,height_mm:30}] }; } }),
  // 设备采样按喂养轮次归属：每个酵种在当天之前有一次喂养，轮次延续到当天。
  // 整天索引（无 from/to）返回全部喂养，让摘要与日历标记使用同一套轮次边界。
  listCareRecords: async ({ starterId, from, to }) => {
    const feed = (id) => ({ id: `feed-${id}`, starter_id: id, kind: 'feeding', occurred_at: activeFrom, input: {}, ratio: '1:2:2' });
    if (from && to) return starterId === 'ok' ? [feed('broken')] : [];
    if (starterId && to) return [feed(starterId)];
    return [feed('ok'), feed('broken')];
  },
  loadWindowClosures: async () => []
});
const partial = await failingLoader.devices('u1',deviceDay,['ok','broken']);
assert.equal(partial.summaries.length,1,'one device failure does not prevent the working linked device summary');
assert.ok(partial.notices.some(value => value.includes('设备数据读取失败')));
assert.equal(partial.samples[0].device_id,'ok','only linked device sample is used');

// 日记的设备读取与日历采样标记同一口径：按全部历史轮次窗口读取，空窗期不读、也不混入别的酵种时段。
// 与当天有交集的轮次按整轮窗口读取（轮次证据），「本日全部数据」入口仍只收当天。
{
  const day = (d) => recordDayRange(d).from;
  const noon = new Date(`${'2026-10-21'}T12:00:00`).toISOString();
  const evening = new Date(`${'2026-10-21'}T18:00:00`).toISOString();
  const history = [
    { starter_id: 's1', device_id: 'd1', active_from: day('2026-10-19'), active_to: noon },
    { starter_id: 's1', device_id: 'd1', active_from: evening, active_to: null }
  ];
  const roundFeed = { id: 'f1', starter_id: 's1', kind: 'feeding', occurred_at: day('2026-10-18'), input: {}, ratio: '1:2:2' };
  const reads = [];
  const rowAt = (hour) => ({ device_id: 'd1', recorded_at: `2026-10-21T${String(hour).padStart(2, '0')}:00:00`, mode: 'fer', sensor_error: false });
  const loader = createRecordsLoader({
    // 关联按账号整体读取（与 marks 一致），因此不依赖 starterId 参数。
    listStarterDeviceLinks: async () => history,
    listCareRecords: async ({ kind }) => kind === 'feeding' ? [roundFeed] : [],
    loadWindowClosures: async () => [],
    mobileDeviceService: async () => ({ range: async (deviceId, range) => {
      reads.push({ deviceId, from: range.from, to: range.to, starterId: range.starterId });
      return { complete: true, rows: [rowAt(8), rowAt(15), rowAt(20)] };
    } })
  });
  const summary = await loader.devices('u1', '2026-10-21', ['s1']);
  assert.equal(reads.length, 2, 'one read per historical window instead of one read for the whole day');
  // 轮次证据按整轮读取：与当天有交集的窗口从喂养时刻读起（基线要看到本轮起点），不再裁到当天零点。
  assert.deepEqual([reads[0].from, reads[0].to], [day('2026-10-18'), noon], 'a round window touching the day is read whole, starting at the feeding moment');
  assert.equal(reads[1].from, evening, 'the reopened window still starts at its own edge; the unbound gap is never requested');
  assert.ok(reads.every((read) => read.starterId === 's1'), 'every read is scoped to the starter');
  const hours = summary.samples.map((row) => new Date(row.recorded_at).getHours()).sort((a, b) => a - b);
  assert.deepEqual(hours, [8, 20], 'the sample inside the unbound gap is not attributed to the starter');
  assert.equal(summary.summaries.length, 1, 'both windows share one daily device summary');
  assert.deepEqual(summary.summaries[0].samples.map((row) => new Date(row.recorded_at).getHours()).sort((a, b) => a - b), [8, 20], 'the day entry still only holds that day\'s samples');
}

// 跨天喂养回归：12-10 22:54 开喂、12-11 11:12 手动结束，午夜 00:00–00:50 读数异常偏低。
// 旧实现把采样裁到所选自然日：10 号只看到前 66 分钟、11 号把午夜低读数当基线算出 ~20 倍假峰值。
// 现在两天都按整轮读取，指标、基线、提示必须完全一致，且不再误报「数据偏旧」。
{
  const localIso = (value) => new Date(value).toISOString();
  const fedAt = localIso('2026-12-10T22:54:00');
  const closedAt = localIso('2026-12-11T11:12:00');
  const feedingCross = { id: 'cross-feed', kind: 'feeding', starter_id: 's1', occurred_at: fedAt, ratio: '1:5:5', input: {} };
  const links = [{ starter_id: 's1', device_id: 'd1', active_from: localIso('2026-12-01T00:00:00'), active_to: null }];
  const closure = { feeding_id: 'cross-feed', ended_at: closedAt, reason: 'manual' };
  // 10 分钟一个点；午夜前五个点掉到 5mm，其余按 20mm 线性涨到 100mm。
  const rows = [];
  for (let at = Date.parse(fedAt); at <= Date.parse(closedAt); at += 10 * 60000) {
    const minutes = (at - Date.parse(fedAt)) / 60000;
    const low = at >= Date.parse(localIso('2026-12-11T00:00:00')) && at <= Date.parse(localIso('2026-12-11T00:50:00'));
    rows.push({
      id: `m${minutes}`, device_id: 'd1', starter_id: 's1', recorded_at: new Date(at).toISOString(),
      mode: 'fer', sensor_error: false, height_mm: low ? 5 : 20 + (80 * minutes) / 738,
      temperature_c: 25 - minutes / 738, humidity_percent: 100
    });
  }
  const lastBucketAt = Date.parse(rows.at(-1).recorded_at);
  const api = {
    listStarterDeviceLinks: async () => links,
    listCareRecords: async ({ kind, from, to, starterId }) => {
      if (kind !== 'feeding') return [];
      return [feedingCross].filter((row) => (!from || row.occurred_at >= from) && (!to || row.occurred_at < to)
        && (!starterId || row.starter_id === starterId));
    },
    loadWindowClosures: async () => [closure],
    mobileDeviceService: async () => ({ range: async (deviceId, { from, to }) => ({
      complete: true,
      rows: rows.filter((row) => row.recorded_at >= from && row.recorded_at <= to)
    }) })
  };
  const reads = [];
  const countedApi = { ...api, mobileDeviceService: async () => ({ range: async (deviceId, range) => {
    reads.push({ from: range.from, to: range.to });
    return api.mobileDeviceService().then((service) => service.range(deviceId, range));
  } }) };
  const loader = createRecordsLoader(countedApi);
  const startDay = await loader.devices('u1', '2026-12-10', ['s1']);
  const nextDay = await loader.devices('u1', '2026-12-11', ['s1']);
  assert.ok(reads.every((read) => read.from === fedAt), 'both days read from the feeding moment, not from midnight');
  const summaries = {};
  for (const [day, devices, facts] of [['2026-12-10', startDay, [feedingCross]], ['2026-12-11', nextDay, []]]) {
    const model = recordsDayModel({
      day, facts, now: Date.parse(localIso('2026-12-12T12:00:00')),
      context: { feedings: [feedingCross], closures: [closure], closuresComplete: true, notices: [] },
      devices
    });
    const round = [...model.events, ...model.continuations].find((row) => row.id === 'cross-feed');
    assert.ok(round, `${day} still shows the round`);
    assert.equal(round.summary.windowClosedAt, closedAt);
    summaries[day] = { model, summary: round.summary, linked: round.linked };
  }
  const keys = ['baselineHeightMm', 'baselineSource', 'peakExpansionPercent', 'meanTempC', 'meanHumidityPercent', 'heightStale', 'dataQuality', 'baselineIncomplete'];
  for (const key of keys) {
    assert.deepEqual(summaries['2026-12-10'].summary[key], summaries['2026-12-11'].summary[key], `${key} must agree across the two days`);
  }
  assert.ok(summaries['2026-12-10'].summary.baselineHeightMm > 15, 'the midnight dip is no longer mistaken for the baseline');
  assert.ok(summaries['2026-12-10'].summary.peakExpansionPercent < 400, 'no ~19x phantom multiple from a midnight baseline');
  assert.equal(summaries['2026-12-10'].summary.heightStale, false, 'no stale false alarm from a day-clipped read');
  assert.equal(summaries['2026-12-11'].model.feedingCount, 0);
  assert.equal(summaries['2026-12-11'].model.continuationCount, 1, 'the carried round is counted separately');
  assert.equal(summaries['2026-12-10'].model.feedingCount, 1);
  assert.equal(summaries['2026-12-10'].model.continuationCount, 0);
  assert.ok(nextDay.samples.length > 0, 'next-day samples include the pre-midnight evidence needed by the round');
  assert.ok(nextDay.summaries[0].samples.every((row) => row.recorded_at >= localIso('2026-12-11T00:00:00')), 'the day-data entry still only holds that day');
  // 开始日的卡片与次日的卡片取同一份摘要，展示值一致。
  assert.equal(formatExpansionRatio(1 + summaries['2026-12-10'].summary.peakExpansionPercent / 100),
    formatExpansionRatio(1 + summaries['2026-12-11'].summary.peakExpansionPercent / 100));
  // 真实中断仍然要报：删掉最后两小时的读数后，两天都应提示设备停止上传。
  const truncated = rows.filter((row) => Date.parse(row.recorded_at) <= Date.parse(closedAt) - 2 * 3600000);
  const interrupted = createRecordsLoader({ ...api, mobileDeviceService: async () => ({ range: async (deviceId, { from, to }) => ({
    complete: true, rows: truncated.filter((row) => row.recorded_at >= from && row.recorded_at <= to)
  }) }) });
  const staleDay = await interrupted.devices('u1', '2026-12-11', ['s1']);
  const staleModel = recordsDayModel({
    day: '2026-12-11', facts: [], now: Date.parse(localIso('2026-12-12T12:00:00')),
    context: { feedings: [feedingCross], closures: [closure], closuresComplete: true, notices: [] }, devices: staleDay
  });
  assert.equal(staleModel.continuations[0].summary.heightStale, true, 'a genuine device outage still raises the stale flag');
  assert.ok(lastBucketAt > Date.parse(localIso('2026-12-11T10:00:00')));
}

// 整轮读取超过单次分页上限时必须续读，读不全要如实标注，不能把截断当完整证据。
{
  const fedAt = new Date('2026-12-01T00:00:00').toISOString();
  const closedAt = new Date('2026-12-03T00:00:00').toISOString();
  const feedingLong = { id: 'long-feed', kind: 'feeding', starter_id: 's1', occurred_at: fedAt, ratio: '1:2:2', input: {} };
  const all = [];
  for (let at = Date.parse(fedAt); at <= Date.parse(closedAt); at += 60000) {
    all.push({ id: `r${at}`, device_id: 'd1', starter_id: 's1', recorded_at: new Date(at).toISOString(), mode: 'fer', sensor_error: false, height_mm: 20 });
  }
  let calls = 0;
  const paged = createRecordsLoader({
    listStarterDeviceLinks: async () => [{ starter_id: 's1', device_id: 'd1', active_from: fedAt, active_to: null }],
    listCareRecords: async ({ kind }) => kind === 'feeding' ? [feedingLong] : [],
    loadWindowClosures: async () => [{ feeding_id: 'long-feed', ended_at: closedAt, reason: 'manual' }],
    mobileDeviceService: async () => ({ range: async (deviceId, { from, to }) => {
      calls += 1;
      const scoped = all.filter((row) => row.recorded_at >= from && row.recorded_at <= to);
      // 模拟服务的单次上限：只回前 1000 行并标 complete=false。
      return { complete: scoped.length <= 1000, rows: scoped.slice(0, 1000) };
    } })
  });
  const result = await paged.devices('u1', '2026-12-02', ['s1']);
  assert.ok(calls > 1, 'a truncated round read is continued instead of silently accepted');
  assert.equal(result.samples.length, all.length - 1, 'continuation reads the whole round; only the right-open end row is excluded');
  assert.equal(result.notices.length, 0, 'a fully recovered read raises no incompleteness notice');
  assert.equal(result.summaries[0].partial, false);
  assert.ok(result.summaries[0].samples.every((row) => new Date(row.recorded_at).getDate() === 2), 'the day entry is still day-scoped');
}

// 续读也读不完（超过续读上限）时，必须明确提示未完整加载，而不是把截断当完整证据。
{
  const fedAt = new Date('2026-12-01T00:00:00').toISOString();
  const closedAt = new Date('2026-12-20T00:00:00').toISOString();
  const feedingHuge = { id: 'huge-feed', kind: 'feeding', starter_id: 's1', occurred_at: fedAt, ratio: '1:2:2', input: {} };
  const all = [];
  for (let at = Date.parse(fedAt); at <= Date.parse(closedAt); at += 60000) {
    all.push({ id: `r${at}`, device_id: 'd1', starter_id: 's1', recorded_at: new Date(at).toISOString(), mode: 'fer', sensor_error: false, height_mm: 20 });
  }
  const capped = createRecordsLoader({
    listStarterDeviceLinks: async () => [{ starter_id: 's1', device_id: 'd1', active_from: fedAt, active_to: null }],
    listCareRecords: async ({ kind }) => kind === 'feeding' ? [feedingHuge] : [],
    loadWindowClosures: async () => [{ feeding_id: 'huge-feed', ended_at: closedAt, reason: 'manual' }],
    mobileDeviceService: async () => ({ range: async (deviceId, { from, to }) => {
      const scoped = all.filter((row) => row.recorded_at >= from && row.recorded_at <= to);
      return { complete: scoped.length <= 1000, rows: scoped.slice(0, 1000) };
    } })
  });
  const result = await capped.devices('u1', '2026-12-10', ['s1']);
  assert.ok(result.samples.length < all.length, 'the read really was truncated');
  assert.ok(result.notices.some((note) => note.includes('未完整加载')), 'incomplete evidence is surfaced, not presented as complete');
  // 续读上限内还没读到所选日：当天入口可以没有数据，但只要出现了就必须标 partial。
  for (const summary of result.summaries) {
    assert.equal(summary.partial, true, 'a truncated round marks the day entry partial');
    assert.ok(summary.samples.every((row) => new Date(row.recorded_at).getDate() === 10), 'the day entry is still day-scoped');
  }
  // 截断点之后（读到的最后一天）的摘要同样按天裁剪。
  const lastRead = result.samples.at(-1);
  assert.ok(lastRead, 'partial evidence is still returned rather than dropped');
  const lastDay = new Date(lastRead.recorded_at).getDate();
  assert.ok(lastDay < 10, 'the truncation point really is before the selected day');
}

// 日期圆形背景只代表当前酵种关联时段内的正式采样，休眠、故障及其他设备不算。
assert.doesNotMatch(source, /cell-data-dot|name="date-mark"/);
assert.match(source, /\.date-view:not\(\.expanded\) \.date-grid-shared \.date-cell\.marked:not\(\.active\)\{background:var\(--m-icon-disc\)\}/);
assert.match(source, /\.date-view\.expanded \.date-cell\.marked:not\(\.active\) \.cell-day\{background:var\(--m-date-mark\)\}/);
assert.match(source, /\.date-view\.expanded \.date-cell\.active \.cell-day\{background:var\(--brand-light\);font-weight:500\}/, 'selected dates keep the stronger highlight');
assert.match(source, /\.date-cell\.today:not\(\.active\)\{font-weight:500\}/, 'today remains distinct from data marks');
assert.match(source, /watch\(\[accountId, selectedStarterId, visibleMarkRange\]/);
assert.match(source, /有正式数据/);
const formalRange = { from: recordDayRange('2026-10-19').from, to: recordDayRange('2026-10-22').from };
const formalLinks = [{ starter_id: 's1', device_id: 'd1', active_from: formalRange.from, active_to: recordDayRange('2026-10-21').from }];
const sampleOn = (day, hour, extra = {}) => ({ device_id: 'd1', recorded_at: `${day}T${String(hour).padStart(2, '0')}:00:00`, ...extra });
assert.deepEqual(formalMeasurementDays([
  sampleOn('2026-10-19', 8, { mode: 'sleep', sensor_error: false }),
  sampleOn('2026-10-20', 8, { mode: 'fer', sensor_error: false }),
  sampleOn('2026-10-20', 9, { mode: 'fer', sensor_error: true }),
  sampleOn('2026-10-21', 8, { mode: 'fer', sensor_error: false }),
  sampleOn('2026-10-20', 10, { device_id: 'other', mode: 'fer', sensor_error: false }),
  sampleOn('2026-10-23', 8, { mode: 'fer', sensor_error: false })
], formalLinks, formalRange), { '2026-10-20': true });
assert.equal(markReadRange('2099-01-01T00:00:00Z', '2099-01-02T00:00:00Z'), null, 'future calendars do not request measurements');
const markCalls = [];
// 日历标记按喂养轮次归属设备采样：给 s1 一次早于可见范围的喂养，轮次延续到关联结束。
const markFeeding = { id: 'mark-feed', starter_id: 's1', kind: 'feeding', occurred_at: formalRange.from, input: {}, ratio: '1:2:2' };
const markCare = async ({ userId, kind, offset = 0 }) => { assert.equal(userId, 'u1'); assert.equal(kind, 'feeding'); return offset ? [] : [markFeeding]; };
const marksLoader = createRecordsLoader({
  listStarterDeviceLinks: async ({ userId }) => {
    assert.equal(userId, 'u1');
    return formalLinks;
  },
  listCareRecords: markCare,
  loadWindowClosures: async () => [],
  mobileDeviceService: async () => ({
    range: async (deviceId, range) => {
      markCalls.push({ deviceId, range });
      return { complete: true, rows: [
        sampleOn('2026-10-19', 8, { mode: 'sleep', sensor_error: false }),
        sampleOn('2026-10-20', 8, { mode: 'fer', sensor_error: false }),
        sampleOn('2026-10-20', 9, { mode: 'fer', sensor_error: true }),
        sampleOn('2026-10-21', 8, { mode: 'fer', sensor_error: false })
      ] };
    }
  })
});
const markRange = { from: formalRange.from, to: recordDayRange('2026-10-22').from };
assert.deepEqual(await marksLoader.marks('u1', markRange, 's1'), { '2026-10-20': true });
assert.deepEqual(markCalls, [{ deviceId: 'd1', range: { from: markRange.from, to: formalLinks[0].active_to, starterId: 's1' } }], 'measurement reads are clipped to visible dates and the device link, scoped to the starter');
await marksLoader.marks('u1', markRange, 's1');
assert.equal(markCalls.length, 1, 'identical visible ranges share the cached measurement marks');
marksLoader.clear();
await marksLoader.marks('u1', markRange, 's1');
assert.equal(markCalls.length, 2, 'new writes invalidate cached measurement marks');
// 重绑后的多段窗口：每段窗口各读一次，第二段（重绑后）的采样同样标记；空窗期与读取失败如实暴露。
{
  const day = (d) => recordDayRange(d).from;
  const windows = [
    { starter_id: 's1', device_id: 'd1', active_from: day('2026-10-19'), active_to: day('2026-10-20') },
    { starter_id: 's1', device_id: 'd1', active_from: day('2026-10-21'), active_to: null }
  ];
  const calls = [];
  const rangeRows = (rows) => ({ complete: true, rows });
  const reopenLoader = createRecordsLoader({
    listStarterDeviceLinks: async () => windows,
    listCareRecords: markCare, loadWindowClosures: async () => [],
    mobileDeviceService: async () => ({ range: async (deviceId, range) => { calls.push({ deviceId, ...range });
      return rangeRows([sampleOn('2026-10-19', 8, { mode: 'fer', sensor_error: false }), sampleOn('2026-10-20', 8, { mode: 'fer', sensor_error: false }), sampleOn('2026-10-21', 8, { mode: 'fer', sensor_error: false })]); } })
  });
  const marked = await reopenLoader.marks('u1', { from: day('2026-10-19'), to: day('2026-10-22') }, 's1');
  assert.deepEqual(Object.keys(marked).sort(), ['2026-10-19', '2026-10-21'], 'both windows are marked; the unbound day in between is not');
  assert.equal(calls.length, 2, 'one read per historical window, none for the gap');
  assert.equal(marked.failures, 0);
  // 单段失败不清空另一段，失败数暴露给页面，且不缓存以便重试。
  let failNext = true; const retryCalls = [];
  const flaky = createRecordsLoader({
    listStarterDeviceLinks: async () => windows,
    listCareRecords: markCare, loadWindowClosures: async () => [],
    mobileDeviceService: async () => ({ range: async (deviceId, range) => { retryCalls.push(range); if (failNext && retryCalls.length === 1) return { complete: false, rows: [], error: '登录已过期', errorKind: 'auth' };
      return rangeRows([sampleOn('2026-10-21', 8, { mode: 'fer', sensor_error: false })]); } })
  });
  const part = await flaky.marks('u1', { from: day('2026-10-19'), to: day('2026-10-22') }, 's1');
  assert.equal(part.failures, 1); assert.ok(part['2026-10-21'] || part['2026-10-19']);
  failNext = false; const before = retryCalls.length;
  await flaky.marks('u1', { from: day('2026-10-19'), to: day('2026-10-22') }, 's1');
  assert.ok(retryCalls.length > before, 'a partially failed read is retried instead of cached');
}
console.log('mobile records: local dates, formal measurement backgrounds, device-link windows, feeding rounds, closures, missing/failed devices, returnTo and cache contracts passed');
