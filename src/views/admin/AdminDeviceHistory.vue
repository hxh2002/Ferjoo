<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import SeriesChart from '../../components/SeriesChart.vue';
import {
  closureDetailLabel,
  formatAdminTime,
  formatRatio,
  memberRoleLabel,
  personLabel,
  PRESENCE_LABEL,
  devicePresence,
  roundStatus
} from '../../lib/admin-access.js';
import { localDateTimeValue } from '../../lib/localDateTime.js';
import { deviceStatus } from '../../services/mobile-device.service.js';
import { getDeviceHistory } from '../../services/admin.service.js';

const route = useRoute();
const router = useRouter();
const deviceId = computed(() => String(route.params.deviceId || '').trim());

function dayStartValue(daysAgo = 0) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  return localDateTimeValue(date);
}
function nowValue() {
  return localDateTimeValue(new Date());
}

const fromDraft = ref(dayStartValue(0));
const toDraft = ref(nowValue());
const loading = ref(false);
const error = ref('');
const history = ref(null);
let version = 0;

const chartPoints = computed(() => {
  const rows = history.value?.chartRows || [];
  const points = (key) => rows.map((row) => ({
    t: row.recorded_at,
    v: row[key] == null || row[key] === '' ? null : Number(row[key])
  }));
  return {
    height: points('height_mm'),
    temperature: points('temperature_c'),
    humidity: points('humidity_percent'),
    battery: points('battery_percent')
  };
});

const tableRows = computed(() => [...(history.value?.measurements || [])].reverse().map((row) => ({
  ...row,
  status: deviceStatus(row)
})));

const chartFrom = computed(() => history.value?.from || '');
const chartTo = computed(() => history.value?.to || '');
const roundBands = computed(() => (history.value?.rounds || []).map((row) => ({
  from: row.window_from,
  to: row.window_to,
  label: row.starter?.name || '发酵轮次',
  active: roundStatus(row).key === 'active'
})));
const summaryText = computed(() => {
  if (!history.value) return '';
  const count = history.value.measurements?.length || 0;
  const chartCount = history.value.chartRows?.length || 0;
  return [
    `${formatAdminTime(history.value.from)} – ${formatAdminTime(history.value.to)}`,
    count ? `${count} 条采样` : '无采样',
    chartCount && chartCount !== count ? `曲线 ${chartCount} 点（十分钟桶）` : '',
    history.value.incomplete ? '读取未完整' : ''
  ].filter(Boolean).join(' · ');
});

function cell(value, digits) {
  const n = Number(value);
  return value == null || value === '' || !Number.isFinite(n) ? '—' : n.toFixed(digits);
}

function applyPreset(days) {
  fromDraft.value = dayStartValue(Math.max(0, days - 1));
  toDraft.value = nowValue();
  load();
}

function roundEndLabel(row) {
  const status = roundStatus(row);
  if (status.key === 'active') return '进行中';
  if (row.ended_at) return formatAdminTime(row.ended_at);
  if (row.next_feeding_at) return `下一次喂养 ${formatAdminTime(row.next_feeding_at)}`;
  return formatAdminTime(row.window_to);
}

async function load() {
  const id = deviceId.value;
  if (!id) {
    history.value = null;
    error.value = '缺少设备编号。';
    return;
  }
  const token = ++version;
  loading.value = true;
  error.value = '';
  try {
    const from = new Date(fromDraft.value);
    const to = new Date(toDraft.value);
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || !(to > from)) {
      throw new Error('请选择有效的起止时间，且结束晚于开始。');
    }
    const result = await getDeviceHistory(id, { from: from.toISOString(), to: to.toISOString() });
    if (token !== version) return;
    history.value = result;
  } catch (cause) {
    if (token !== version) return;
    error.value = cause.message || '读取失败';
    history.value = null;
  } finally {
    if (token === version) loading.value = false;
  }
}

function back() {
  router.push({ name: 'admin-devices' });
}

watch(deviceId, () => {
  fromDraft.value = dayStartValue(0);
  toDraft.value = nowValue();
  load();
});
onMounted(load);
</script>

<template>
  <section class="admin-history">
    <div class="admin-history-head">
      <button type="button" class="admin-row-action" @click="back">返回设备列表</button>
      <div>
        <h2>{{ history?.device?.name || '设备历史' }}</h2>
        <p class="admin-note">{{ deviceId }}<template v-if="history?.device"> · {{ PRESENCE_LABEL[devicePresence(history.device.last_seen_at)] }}</template></p>
      </div>
    </div>

    <p class="admin-lead">以设备为对象查看任意日期内的完整采样曲线与明细；同一页也能看到绑定用户、酵种关联窗口，以及落在这台设备上的发酵轮次起止。</p>

    <form class="admin-toolbar admin-history-toolbar" @submit.prevent="load">
      <label class="admin-field admin-history-field">
        <span>开始</span>
        <input v-model="fromDraft" type="datetime-local" required>
      </label>
      <label class="admin-field admin-history-field">
        <span>结束</span>
        <input v-model="toDraft" type="datetime-local" required>
      </label>
      <div class="admin-actions">
        <button class="m-primary" type="submit" :disabled="loading">{{ loading ? '读取中…' : '查询' }}</button>
        <button type="button" class="m-secondary" :disabled="loading" @click="applyPreset(1)">今天</button>
        <button type="button" class="m-secondary" :disabled="loading" @click="applyPreset(7)">近 7 天</button>
        <button type="button" class="m-secondary" :disabled="loading" @click="applyPreset(30)">近 30 天</button>
      </div>
    </form>

    <p v-if="loading && !history" class="admin-note" role="status">正在读取设备历史…</p>
    <p v-else-if="error" class="m-error" role="alert">{{ error }} <button type="button" class="m-secondary" @click="load">重试</button></p>

    <template v-if="history">
      <p class="admin-note" role="status">{{ summaryText }}</p>
      <p v-if="history.incomplete" class="m-error" role="alert">这段日期的采样过多，当前只读到前 {{ history.measurements.length }} 条。请缩小日期范围后再查。</p>

      <div class="admin-history-layout">
        <aside class="admin-history-side" aria-label="设备关联上下文">
          <section class="admin-section">
            <h3>绑定成员</h3>
            <p v-if="!history.members.length" class="admin-note">还没有人绑定这台设备。</p>
            <ul v-else>
              <li v-for="item in history.members" :key="item.user_id">
                {{ personLabel(item.profile) }} · {{ memberRoleLabel(item.role) }}
                <br><span class="admin-note">{{ item.profile?.system_user_id }} · {{ formatAdminTime(item.created_at) }}</span>
              </li>
            </ul>
          </section>

          <section class="admin-section">
            <h3>酵种关联（查询区间内）</h3>
            <p v-if="!history.links.length" class="admin-note">这段日期没有酵种关联窗口。</p>
            <ul v-else>
              <li v-for="item in history.links" :key="item.id">
                {{ item.starter?.name || '未命名酵种' }} · {{ item.active_to ? '已结束' : '关联中' }}
                <br><span class="admin-note">{{ personLabel(item.profile) }}</span>
                <br><span class="admin-note">{{ formatAdminTime(item.active_from) }} – {{ item.active_to ? formatAdminTime(item.active_to) : '至今' }}</span>
              </li>
            </ul>
          </section>

          <section class="admin-section">
            <h3>发酵轮次起止</h3>
            <p v-if="!history.rounds.length" class="admin-note">这段日期没有落在本设备上的发酵轮次。</p>
            <ul v-else>
              <li v-for="item in history.rounds" :key="`${item.feeding_id}-${item.window_from}`">
                {{ item.starter?.name || '未命名酵种' }}
                <span class="admin-badge" :class="roundStatus(item).key === 'active' ? 'is-live' : 'is-ended'">{{ roundStatus(item).label }}</span>
                <br><span class="admin-note">{{ personLabel(item.profile) }} · {{ formatRatio(item.ratio) }}</span>
                <br><span class="admin-note">喂养 {{ formatAdminTime(item.occurred_at) }}</span>
                <br><span class="admin-note">设备窗口 {{ formatAdminTime(item.window_from) }} – {{ formatAdminTime(item.window_to) }}</span>
                <br><span class="admin-note">结束 {{ roundEndLabel(item) }}<template v-if="closureDetailLabel(item.detail)"> · {{ closureDetailLabel(item.detail) }}</template></span>
              </li>
            </ul>
          </section>
        </aside>

        <div class="admin-history-main">
          <section class="admin-history-charts" aria-label="采样曲线">
            <div class="admin-history-chart">
              <SeriesChart label="高度" unit=" mm" color="var(--chart-height)" :points="chartPoints.height" :from="chartFrom" :to="chartTo" :bands="roundBands" band-labels interactive sticky compact-time />
            </div>
            <div class="admin-history-chart">
              <SeriesChart label="温度" unit="°C" color="var(--chart-temp)" :points="chartPoints.temperature" :from="chartFrom" :to="chartTo" :bands="roundBands" interactive sticky compact-time />
            </div>
            <div class="admin-history-chart">
              <SeriesChart label="湿度" unit="%" color="var(--chart-humidity)" :points="chartPoints.humidity" :from="chartFrom" :to="chartTo" :bands="roundBands" interactive sticky compact-time />
            </div>
            <div class="admin-history-chart">
              <SeriesChart label="电量" unit="%" color="var(--chart-battery)" :points="chartPoints.battery" :from="chartFrom" :to="chartTo" interactive sticky compact-time />
            </div>
          </section>

          <section class="admin-section">
            <h3>完整采样表</h3>
            <p v-if="!tableRows.length" class="admin-note">这段日期没有采样。</p>
            <div v-else class="admin-table-wrap">
              <table class="admin-table admin-history-table">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>状态</th>
                    <th>高度 mm</th>
                    <th>温度 °C</th>
                    <th>湿度 %</th>
                    <th>电量 %</th>
                    <th>模式</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in tableRows" :key="row.id" :class="{ 'is-bad': row.status.tone === 'bad' }">
                    <td>{{ formatAdminTime(row.recorded_at) }}</td>
                    <td><span class="admin-badge" :class="{ 'is-live': row.status.tone === 'ok', 'is-muted': row.status.tone === 'idle' || row.status.tone === 'warn', 'is-ended': row.status.tone === 'bad' }">{{ row.status.label }}</span></td>
                    <td>{{ cell(row.height_mm, 1) }}</td>
                    <td>{{ cell(row.temperature_c, 1) }}</td>
                    <td>{{ cell(row.humidity_percent, 0) }}</td>
                    <td>{{ cell(row.battery_percent, 0) }}</td>
                    <td>{{ row.mode || '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p class="admin-note">表格为原始采样（最新在前）；曲线按十分钟桶取最新一点，便于跨天阅读。</p>
          </section>
        </div>
      </div>
    </template>
  </section>
</template>
