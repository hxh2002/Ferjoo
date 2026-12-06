<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import logo from '../assets/welcome/logo-ferjoo.png';
import blobs from '../assets/welcome/blobs.jpg';
import jarDevice from '../assets/welcome/jar-device.webp';
import jarData from '../assets/welcome/jar-data.webp';
import jarDoctor from '../assets/welcome/jar-doctor.webp';
import jarTiming from '../assets/welcome/jar-timing.webp';
import chartRise from '../assets/welcome/chart-starter-rise.webp';
import chartTemp from '../assets/welcome/chart-temperature.webp';
import journalPhone from '../assets/welcome/journal-phone.webp';
import doctorCard from '../assets/welcome/doctor-card.webp';
import timingDial from '../assets/welcome/timing-dial.jpg';
import { submitWelcomeInquiry, welcomeInquiryPayload } from '../services/welcome-inquiry.service.js';
import { fitScale } from '../lib/artboard-fit.js';

const slides = [
  { id: 'device', label: 'Device', caption: '' },
  { id: 'data', label: 'Data', caption: 'Know when your starter is rising, peaking and ready.' },
  { id: 'journal', label: 'Journal', caption: 'Look back on every day of your starter’s journey.' },
  { id: 'doctor', label: 'Doctor', caption: 'Your sourdough starter’s personal doctor.' },
  { id: 'timing', label: 'Timing', caption: 'See when your starter is expected to peak.' }
];

const route = useRoute();
const router = useRouter();
const index = ref(0);
const stayEmail = ref('');
const contactEmail = ref('');
const contactName = ref('');
const contactMessage = ref('');
const stayError = ref('');
const contactError = ref('');
const stayBusy = ref(false);
const contactBusy = ref(false);
const stayDone = ref(false);
const contactDone = ref(false);
const current = computed(() => slides[index.value]);
const panel = computed(() => (route.hash === '#stay' ? 'stay' : route.hash === '#contact' ? 'contact' : 'home'));
let returnFocus = '';

// 画板按设计尺寸绘制，再等比放进可用区域。比例由实测的可用宽高写出，
// 视口变化（旋转、手机地址栏收起、宽窄屏换画板）都重新量一次。
const frameEl = ref(null);
let fitObserver = null;
function measureArtboard() {
  const frame = frameEl.value;
  const box = frame?.parentElement;
  if (!frame || !box) return;
  // offsetWidth / offsetHeight 是变换前的布局尺寸，正好等于当前画板尺寸。
  const scale = fitScale(box.clientWidth, box.clientHeight, frame.offsetWidth, frame.offsetHeight);
  frame.style.setProperty('--art-scale', String(scale));
}
function watchArtboard() {
  measureArtboard();
  if (typeof ResizeObserver === 'function') {
    fitObserver = new ResizeObserver(measureArtboard);
    if (frameEl.value?.parentElement) fitObserver.observe(frameEl.value.parentElement);
  }
  window.addEventListener('resize', measureArtboard);
  window.visualViewport?.addEventListener('resize', measureArtboard);
}
function unwatchArtboard() {
  fitObserver?.disconnect();
  fitObserver = null;
  window.removeEventListener('resize', measureArtboard);
  window.visualViewport?.removeEventListener('resize', measureArtboard);
}

const previousTitle = document.title;

// 五屏自己慢慢轮播，首尾相接。滚轮和方向键随时可换页，手动换页后重新计时。
// 减少动态效果、页面在后台、或指针/焦点停在切换器上时，不自动翻页。
const AUTO_MS = 8000;
const WHEEL_THRESHOLD = 40;
const WHEEL_GAP = 700;
const KEY_GAP = 400;
const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
let motionReduced = motionQuery.matches;
let pointerHolding = false;
let focusHolding = false;
let autoTimer = 0;
let wheelDelta = 0;
let wheelQuietTimer = 0;
let wheelReadyAt = 0;
let keyReadyAt = 0;

function wrapIndex(value) {
  return (value % slides.length + slides.length) % slides.length;
}
function slideClass(itemIndex) {
  if (itemIndex === index.value) return 'is-current';
  let diff = itemIndex - index.value;
  const count = slides.length;
  if (diff > count / 2) diff -= count;
  else if (diff < -count / 2) diff += count;
  return diff < 0 ? 'is-before' : 'is-after';
}
function canAutoplay() {
  return panel.value === 'home' && !motionReduced && !pointerHolding && !focusHolding && document.visibilityState !== 'hidden';
}
function queueAuto() {
  window.clearTimeout(autoTimer);
  autoTimer = 0;
  if (!canAutoplay()) return;
  autoTimer = window.setTimeout(() => step(1), AUTO_MS);
}
function onMotionChange() {
  motionReduced = motionQuery.matches;
  queueAuto();
}
function holdPointer(next) {
  pointerHolding = next;
  queueAuto();
}
function holdFocus() {
  focusHolding = true;
  queueAuto();
}
function releaseFocus(event) {
  const next = event.relatedTarget;
  if (next instanceof Node && event.currentTarget.contains(next)) return;
  focusHolding = false;
  queueAuto();
}
function isEditable(node) {
  const el = node instanceof Element ? node : node?.parentElement;
  return Boolean(el?.closest?.('input, textarea, select, [contenteditable="true"]'));
}
function wheelAmount(event) {
  const raw = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
  if (event.deltaMode === 1) return raw * 16;
  if (event.deltaMode === 2) return raw * window.innerHeight;
  return raw;
}
function onWheel(event) {
  if (panel.value !== 'home' || event.ctrlKey || event.metaKey || isEditable(event.target)) return;
  const amount = wheelAmount(event);
  if (!amount) return;
  event.preventDefault();
  const now = performance.now();
  const notch = event.deltaMode !== 0 || Math.abs(amount) >= 50;
  if (notch) {
    if (now < wheelReadyAt) return;
    wheelDelta = 0;
    wheelReadyAt = now + WHEEL_GAP;
    step(amount > 0 ? 1 : -1);
    return;
  }
  if (now < wheelReadyAt) return;
  wheelDelta += amount;
  window.clearTimeout(wheelQuietTimer);
  wheelQuietTimer = window.setTimeout(() => { wheelDelta = 0; }, 140);
  if (Math.abs(wheelDelta) < WHEEL_THRESHOLD) return;
  const direction = wheelDelta > 0 ? 1 : -1;
  wheelDelta = 0;
  wheelReadyAt = now + WHEEL_GAP;
  step(direction);
}
function carouselKey(event) {
  const key = event.key;
  const delta = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0;
  const jump = key === 'Home' ? 0 : key === 'End' ? slides.length - 1 : null;
  return { delta, jump };
}
function onKeydown(event) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  if (panel.value !== 'home' || isEditable(event.target)) return;
  const { delta, jump } = carouselKey(event);
  if (!delta && jump == null) return;
  event.preventDefault();
  const now = performance.now();
  if (now < keyReadyAt) return;
  keyReadyAt = now + KEY_GAP;
  if (jump == null) step(delta);
  else select(jump);
}

watch(panel, (value, previous) => {
  document.title = value === 'stay' ? 'Stay updated' : value === 'contact' ? 'Contact' : 'Ferjoo';
  if (value !== 'stay') stayDone.value = false;
  if (value !== 'contact') contactDone.value = false;
  if (previous) window.scrollTo(0, 0);
  queueAuto();
}, { immediate: true });
onMounted(() => {
  motionReduced = motionQuery.matches;
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('wheel', onWheel, { passive: false });
  document.addEventListener('visibilitychange', queueAuto);
  motionQuery.addEventListener('change', onMotionChange);
  watchArtboard();
  queueAuto();
});
onBeforeUnmount(() => {
  document.title = previousTitle;
  window.clearTimeout(autoTimer);
  window.clearTimeout(wheelQuietTimer);
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('wheel', onWheel);
  document.removeEventListener('visibilitychange', queueAuto);
  motionQuery.removeEventListener('change', onMotionChange);
  unwatchArtboard();
});

function select(next) {
  if (next === index.value || next < 0 || next >= slides.length) return;
  index.value = next;
  queueAuto();
}
function step(delta) { select(wrapIndex(index.value + delta)); }
function focusSoon(selector) {
  nextTick(() => {
    const node = document.querySelector(selector);
    if (node && !node.closest('[inert]')) node.focus();
  });
}
function openStay() {
  stayError.value = '';
  returnFocus = '.pill';
  router.push({ path: '/', hash: '#stay' }).then(() => focusSoon('.stay-sheet input')).catch(() => {});
}
function openContact() {
  contactError.value = '';
  returnFocus = '.chat';
  router.push({ path: '/', hash: '#contact' }).then(() => focusSoon('.contact-sheet input')).catch(() => {});
}
function goHome(restore = false) {
  const selector = restore ? returnFocus : '';
  returnFocus = '';
  router.push({ path: '/', hash: '' }).then(() => { if (selector) focusSoon(selector); }).catch(() => {});
}
async function submitStay() {
  stayError.value = '';
  if (stayBusy.value) return;
  let row;
  try {
    row = welcomeInquiryPayload({ kind: 'stay', email: stayEmail.value });
  } catch (cause) {
    stayError.value = cause.message;
    return;
  }
  stayBusy.value = true;
  try {
    const saved = await submitWelcomeInquiry(row);
    if (!saved?.id) {
      stayError.value = 'This page could not save that email.';
      return;
    }
    stayDone.value = true;
  } catch (cause) {
    stayError.value = cause?.message || 'This page could not save that email.';
  } finally {
    stayBusy.value = false;
  }
}
async function submitContact() {
  contactError.value = '';
  if (contactBusy.value) return;
  let row;
  try {
    row = welcomeInquiryPayload({
      kind: 'contact',
      email: contactEmail.value,
      name: contactName.value,
      message: contactMessage.value
    });
  } catch (cause) {
    contactError.value = cause.message;
    return;
  }
  contactBusy.value = true;
  try {
    const saved = await submitWelcomeInquiry(row);
    if (!saved?.id) {
      contactError.value = 'This page could not save that message.';
      return;
    }
    contactDone.value = true;
  } catch (cause) {
    contactError.value = cause?.message || 'This page could not save that message.';
  } finally {
    contactBusy.value = false;
  }
}

let touchX = 0;
let touchY = 0;
function onTouchStart(event) {
  const touch = event.changedTouches[0];
  touchX = touch.clientX;
  touchY = touch.clientY;
}
function onTouchEnd(event) {
  const touch = event.changedTouches[0];
  const dx = touch.clientX - touchX;
  const dy = touch.clientY - touchY;
  if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy)) return;
  step(dx < 0 ? 1 : -1);
}
function onSwitcherKeydown(event) {
  const { delta, jump } = carouselKey(event);
  if (!delta && jump == null) return;
  event.preventDefault();
  const now = performance.now();
  if (now < keyReadyAt) return;
  keyReadyAt = now + KEY_GAP;
  const next = jump == null ? wrapIndex(index.value + delta) : jump;
  select(next);
  event.currentTarget.querySelectorAll('[role="tab"]')[next]?.focus();
}
</script>

<template>
  <div class="start" :class="`panel-${panel}`" lang="en">
    <div class="fit">
    <div ref="frameEl" class="frame">
    <img class="blob blob-wide" :src="blobs" alt="" />
    <div class="blob-narrow" aria-hidden="true"><img :src="blobs" alt="" /></div>
    <img class="blob blob-stay" :src="blobs" alt="" />

    <header class="bar">
      <button type="button" class="logo" aria-label="Ferjoo" @click="goHome(false)">
        <img :src="logo" alt="" />
      </button>
      <button type="button" class="chat" :class="{ 'is-shown': panel === 'home' }" :aria-hidden="panel !== 'home'" aria-label="Contact" @click="openContact">
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <path d="M16.2 5.5c-6.4 0-11.2 4.2-11.2 9.3 0 3 1.8 5.6 4.6 7.2l-.7 4.2 4.4-2.4c.9.2 1.9.3 2.9.3 6.4 0 11.2-4.2 11.2-9.3S22.6 5.5 16.2 5.5z" />
          <circle cx="11.2" cy="14.8" r="1.15" />
          <circle cx="16.2" cy="14.8" r="1.15" />
          <circle cx="21.2" cy="14.8" r="1.15" />
        </svg>
      </button>
    </header>

    <button type="button" class="back" :class="{ 'is-shown': panel !== 'home' }" :aria-hidden="panel === 'home'" @click="goHome(true)">
      <svg viewBox="0 0 8 14" aria-hidden="true"><path d="M7 1 1 7l6 6" /></svg>
      Back to home
    </button>

    <main class="panels">
      <div class="home" :class="{ 'is-current': panel === 'home' }" :data-feature="current.id" :inert="panel !== 'home'" :aria-hidden="panel !== 'home'">
        <div class="copy">
          <div class="intro">
            <p class="name">SourMate</p>
            <h1>Understand your starter.</h1>
          </div>
          <button type="button" class="pill" @click="openStay">
            Stay updated
            <svg viewBox="0 0 8 14" aria-hidden="true"><path d="M1 1l6 6-6 6" /></svg>
          </button>
        </div>

        <div class="stage" @touchstart.passive="onTouchStart" @touchend.passive="onTouchEnd">
          <div id="sourmate-features" class="visual">
            <div v-for="(item, itemIndex) in slides" :key="item.id" class="slide" :class="slideClass(itemIndex)" :inert="itemIndex !== index" :aria-hidden="itemIndex !== index">
              <img v-if="item.id === 'device'" class="shot jar-device" :src="jarDevice" alt="SourMate jar with starter" />
              <template v-else-if="item.id === 'data'">
                <img class="shot chart-rise" :src="chartRise" alt="Starter rise chart, peak 2.63×" />
                <img class="shot chart-temp" :src="chartTemp" alt="Temperature chart, average 27.2°C" />
                <img class="shot jar-data" :src="jarData" alt="" />
              </template>
              <img v-else-if="item.id === 'journal'" class="shot journal" :src="journalPhone" alt="Journal on a phone" />
              <template v-else-if="item.id === 'doctor'">
                <img class="shot jar-doctor" :src="jarDoctor" alt="" />
                <img class="shot doctor-card" :src="doctorCard" alt="Recommendations for the starter" />
              </template>
              <template v-else>
                <img class="shot dial" :src="timingDial" alt="Time to peak, 02:35:00" />
                <img class="shot jar-timing" :src="jarTiming" alt="" />
              </template>
            </div>
          </div>
          <div v-show="current.caption" class="feature-copy" aria-live="polite">
            <div :key="current.id" class="copy-block">
              <p class="feature-title">{{ current.label }}</p>
              <p class="caption">{{ current.caption }}</p>
            </div>
          </div>
        </div>

        <div class="switcher" :style="{ '--switcher-index': index }" role="tablist" aria-orientation="vertical" aria-label="SourMate features" @pointerenter="holdPointer(true)" @pointerleave="holdPointer(false)" @focusin="holdFocus" @focusout="releaseFocus" @keydown="onSwitcherKeydown">
          <button v-for="(item, itemIndex) in slides" :key="item.id" type="button" role="tab" :aria-selected="itemIndex === index" :aria-controls="'sourmate-features'" :tabindex="itemIndex === index ? 0 : -1" :aria-label="item.label" :class="{ 'is-active': itemIndex === index }" @click="select(itemIndex)">
            <svg v-if="item.id === 'device'" class="jar-glyph" viewBox="0 0 13 17" aria-hidden="true">
              <rect x="4" y="0.8" width="5" height="2.1" rx="0.6" />
              <rect x="1.1" y="3.4" width="10.8" height="12.6" rx="2.4" />
            </svg>
            <span v-else>{{ item.label }}</span>
            <i class="pip" aria-hidden="true" />
          </button>
        </div>

        <div class="pager" role="tablist" aria-orientation="horizontal" aria-label="SourMate features" @pointerenter="holdPointer(true)" @pointerleave="holdPointer(false)" @focusin="holdFocus" @focusout="releaseFocus" @keydown="onSwitcherKeydown">
          <button type="button" role="tab" :aria-selected="index === 0" :aria-controls="'sourmate-features'" :tabindex="index === 0 ? 0 : -1" aria-label="Device" :class="{ 'is-active': index === 0 }" @click="select(0)">
            <svg class="jar-glyph" viewBox="0 0 13 17" aria-hidden="true">
              <rect x="4" y="0.8" width="5" height="2.1" rx="0.6" />
              <rect x="1.1" y="3.4" width="10.8" height="12.6" rx="2.4" />
            </svg>
          </button>
          <button v-for="(item, itemIndex) in slides.slice(1)" :key="item.id" type="button" role="tab" :aria-selected="index === itemIndex + 1" :aria-controls="'sourmate-features'" :tabindex="index === itemIndex + 1 ? 0 : -1" :aria-label="item.label" :class="{ 'is-active': index === itemIndex + 1 }" @click="select(itemIndex + 1)">
            <i aria-hidden="true"></i>
          </button>
        </div>
      </div>

      <div class="sheet stay-sheet" :class="{ 'is-current': panel === 'stay' }" :inert="panel !== 'stay'" :aria-hidden="panel !== 'stay'">
        <form class="card" novalidate @submit.prevent="submitStay">
          <div v-if="stayDone" class="success" role="status">
            <p>Received. Your email has been saved.</p>
          </div>
          <template v-else>
            <div class="fields">
              <label class="field">
                <span>Email address</span>
                <input v-model="stayEmail" type="email" name="email" autocomplete="email" placeholder="name@example.com" :aria-invalid="Boolean(stayError)" :disabled="stayBusy" />
              </label>
              <p v-if="stayError" :key="stayError" class="form-error" role="alert">{{ stayError }}</p>
            </div>
            <button type="submit" class="submit" :disabled="stayBusy">{{ stayBusy ? 'Saving…' : 'Keep me posted' }}</button>
          </template>
          <p class="note">This form saves the address in Ferjoo. It does not send email.</p>
        </form>
        <div class="stay-copy">
          <h1>Stay updated with Ferjoo</h1>
          <p>Product news and beta invitations. Emails submitted here are saved for that list.</p>
        </div>
      </div>

      <div class="sheet contact-sheet" :class="{ 'is-current': panel === 'contact' }" :inert="panel !== 'contact'" :aria-hidden="panel !== 'contact'">
        <form class="card" novalidate @submit.prevent="submitContact">
          <div v-if="contactDone" class="success" role="status">
            <p>Received. Your message has been saved.</p>
          </div>
          <template v-else>
            <div class="fields">
              <label class="field">
                <span>Email address</span>
                <input v-model="contactEmail" type="email" name="email" autocomplete="email" placeholder="name@example.com" :disabled="contactBusy" :aria-invalid="contactError.startsWith('Enter your email') || contactError.startsWith('Enter a valid')" />
              </label>
              <label class="field">
                <span>Name</span>
                <input v-model="contactName" type="text" name="name" autocomplete="name" placeholder="Your name" :disabled="contactBusy" :aria-invalid="contactError.startsWith('Enter your name') || contactError.startsWith('Enter a shorter name')" />
              </label>
              <label class="field">
                <span>Message</span>
                <textarea v-model="contactMessage" name="message" rows="4" placeholder="Tell us about your question or idea…" :disabled="contactBusy" :aria-invalid="contactError.startsWith('Enter a message') || contactError.startsWith('Enter a shorter message')"></textarea>
              </label>
              <p v-if="contactError" :key="contactError" class="form-error" role="alert">{{ contactError }}</p>
            </div>
            <button type="submit" class="submit" :disabled="contactBusy">{{ contactBusy ? 'Saving…' : 'Send message' }}</button>
          </template>
          <p class="note">This form saves the message in Ferjoo. It does not send email.</p>
        </form>
      </div>
    </main>
    </div>
    </div>
  </div>
</template>

<style>
html, body { height: 100%; overflow: hidden; }
body { margin: 0; background: #fffaf5; }
</style>

<style scoped>
.start, .start *, .start *::before, .start *::after { box-sizing: border-box; }
.start {
  --orange: #ff6f28;
  --mark: #ff6b25;
  --ink: #30251f;
  --muted: #75665b;
  --narrow-ink: #33211a;
  --narrow-muted: #755e52;
  --art-x: 0px;
  width: 100%;
  height: 100dvh;
  overflow: hidden;
  color: var(--ink);
  background: #fffaf5;
  /* 欢迎页继续用方圆体。产品界面走 --font-sans，这里不要改回那条令牌。
     画板文字框没有带回字距；这里用字体默认字距。字重 500 对应标题，400 对应正文。 */
  font-family: "Alimama FangYuanTi VF", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif;
  font-weight: 400;
  letter-spacing: 0;
  -webkit-font-smoothing: antialiased;
}
.start :focus-visible { outline: 2px solid var(--mark); outline-offset: 3px; }
/* 画板小于视口时 flex 也会在两个方向居中。transform 前后的居中偏移因此相互抵消，
   不会像 grid 的安全居中那样在画板大于视口时从左上角开始并裁掉右下部分。 */
.fit { display: flex; width: 100%; height: 100%; align-items: center; justify-content: center; overflow: hidden; }
/* 画板固定一个设计尺寸，再整体等比缩放到视口里；两端只交换画板尺寸，不换排版。
   scale() 只接受无单位比例，所以比例必须由「长度 ÷ 长度」算出：
   写成 calc(100vw / 375) 得到的是长度，scale() 会判为非法，整条 transform 被丢弃，
   画板就退回 1:1 的固定像素，看起来像尺寸被锁死。宽度先存成带单位的变量再相除，才是数字。 */
.frame {
  --art-w: 375px;
  --art-h: 812px;
  position: relative;
  flex: none;
  width: var(--art-w);
  height: var(--art-h);
  overflow: hidden;
  background: #fffaf5;
  /* --art-scale 由脚本按可用区域实测写入；算式只兜住脚本挂载前的首帧。
     比例必须是「长度 ÷ 长度」得到的无单位数字：写成 calc(100vw / 375) 得到的是长度，
     scale() 会判为非法并丢掉整条 transform，画板就退回 1:1 固定像素，看起来像尺寸被锁死。 */
  transform: scale(var(--art-scale, min(calc(100vw / var(--art-w)), calc(100dvh / var(--art-h)))));
  transform-origin: center;
}

.blob { position: absolute; pointer-events: none; user-select: none; }
.blob-wide, .blob-narrow, .blob-stay { transition: opacity var(--motion-base) var(--ease-standard); }
.blob-wide { display: none; }
.blob-narrow { position: absolute; left: 6px; top: 151px; width: 376px; height: 600px; overflow: hidden; opacity: .15; pointer-events: none; }
.blob-narrow img { position: absolute; left: 50%; top: 50%; width: 600px; max-width: none; height: 376px; transform: translate(-50%, -50%) rotate(-90deg); }
.blob-stay { display: none; }
.panel-contact .blob-narrow { opacity: 0; }

.bar { position: absolute; z-index: 3; top: 30px; right: 33px; left: 30px; display: flex; align-items: center; justify-content: space-between; height: 30px; }
.logo, .chat, .back, .pill, .switcher button, .pager button, .submit {
  border: 0;
  background: transparent;
  font: inherit;
  color: inherit;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: transform var(--motion-base) var(--ease-press), background-color var(--motion-fast) var(--ease-standard), color var(--motion-fast) var(--ease-standard), opacity var(--motion-fast) var(--ease-standard), filter var(--motion-fast) var(--ease-standard);
}
.logo { padding: 0; }
.logo img { display: block; width: 80px; height: 30px; object-fit: contain; }
.chat, .back { visibility: hidden; opacity: 0; pointer-events: none; }
.chat { width: 24px; height: 24px; padding: 0; transform: translate3d(0, calc(var(--motion-shift-sm) * -1), 0); transition: opacity var(--motion-base) var(--ease-standard), transform var(--motion-base) var(--ease-standard), visibility 0s linear var(--motion-base); }
.chat svg { width: 24px; height: 24px; fill: none; stroke: var(--orange); stroke-width: 1.8; }
.chat circle { fill: var(--orange); stroke: none; }
.back { position: absolute; z-index: 3; top: 136px; left: 24px; display: inline-flex; align-items: center; gap: 8px; padding: 0; color: var(--orange); font-size: 14px; font-weight: 500; line-height: 16px; letter-spacing: 0; transform: translate3d(calc(var(--motion-shift-sm) * -1), 0, 0); transition: opacity var(--motion-base) var(--ease-standard), transform var(--motion-base) var(--ease-standard), visibility 0s linear var(--motion-base); }
.back svg, .pill svg { transition: transform var(--motion-fast) var(--ease-standard); }
.back svg { width: 8px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.chat.is-shown, .back.is-shown { visibility: visible; opacity: 1; pointer-events: auto; transform: none; transition: opacity var(--motion-base) var(--ease-standard), transform var(--motion-base) var(--ease-standard), visibility 0s; }

.panels { position: relative; height: 100%; }
.home, .sheet { transition: opacity var(--motion-expand) var(--ease-expand), transform var(--motion-expand) var(--ease-expand), visibility 0s linear var(--motion-expand); }
.home.is-current, .sheet.is-current { visibility: visible; opacity: 1; transform: none; transition: opacity var(--motion-expand) var(--ease-expand), transform var(--motion-expand) var(--ease-expand), visibility 0s; }
.home:not(.is-current), .sheet:not(.is-current) { position: absolute; z-index: 0; inset: 0; overflow: hidden; visibility: hidden; opacity: 0; pointer-events: none; }
.home:not(.is-current) { transform: translate3d(calc(var(--motion-overlay) * -1), 0, 0); }
.sheet:not(.is-current) { transform: translate3d(var(--motion-overlay), 0, 0); }

.home { position: relative; z-index: 1; display: flex; flex-direction: column; justify-content: space-between; height: 100%; padding: 131px 0 36px; }
.copy { position: relative; z-index: 1; display: flex; flex-direction: column; align-items: flex-start; gap: 15px; padding-inline: 33px; }
.intro { display: flex; flex-direction: column; gap: 8px; }
.name, .home h1, .feature-title, .stay-copy h1, .pill, .back, .submit, .switcher button { font-weight: 500; }
.name { margin: 0; color: var(--orange); font-size: 24px; line-height: 29px; letter-spacing: 0; }
.home h1 { margin: 0; color: var(--orange); font-size: 24px; line-height: 29px; letter-spacing: 0; white-space: nowrap; }
.pill { display: inline-flex; align-items: center; justify-content: flex-start; gap: 13px; width: 161px; height: 42px; margin: 0; padding: 0 0 0 20px; border-radius: 21px; background: rgb(255 191 159 / 30%); color: var(--orange); font-size: 15px; line-height: 18px; letter-spacing: 0; white-space: nowrap; }
.pill svg { width: 6px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.pill:active { background: rgb(255 191 159 / 55%); }

.stage { position: absolute; z-index: 0; inset: 0; touch-action: pan-y; }
.visual { position: absolute; inset: 0; }
.slide { position: absolute; inset: 0; visibility: hidden; opacity: 0; pointer-events: none; transition: opacity var(--motion-expand) var(--ease-expand), transform var(--motion-expand) var(--ease-expand), visibility 0s linear var(--motion-expand); }
.slide.is-before { transform: translate3d(calc(var(--motion-overlay) * -1), 0, 0); }
.slide.is-after { transform: translate3d(var(--motion-overlay), 0, 0); }
.slide.is-current { z-index: 1; visibility: visible; opacity: 1; transform: none; pointer-events: auto; transition: opacity var(--motion-expand) var(--ease-expand), transform var(--motion-expand) var(--ease-expand), visibility 0s; }
.shot { position: absolute; object-fit: contain; }
.jar-device { left: calc(83px - var(--art-x)); top: 306px; width: 277px; height: 402px; transform: rotate(5.16deg); }
.chart-rise { left: calc(148px - var(--art-x)); top: 327px; width: 182px; height: 148px; }
.chart-temp { left: calc(148px - var(--art-x)); top: 495px; width: 182px; height: 113px; }
.jar-data { left: calc(26px - var(--art-x)); top: 374px; width: 161px; height: 226px; transform: rotate(-5.14deg); opacity: .8; }
.journal { left: calc(89px - var(--art-x)); top: 317px; width: 196px; height: 290px; }
.jar-doctor { left: calc(48px - var(--art-x)); top: 349px; width: 134px; height: 257px; }
.doctor-card { left: calc(155px - var(--art-x)); top: 416px; width: 171px; height: 155px; border-radius: 12px; box-shadow: 4px 4px 5px rgb(0 0 0 / 10%); }
.dial { left: calc(44px - var(--art-x)); top: 357px; width: 209px; height: 209px; border-radius: 50%; box-shadow: -4px 4px 7.5px rgb(0 0 0 / 10%); }
.jar-timing { left: calc(218px - var(--art-x)); top: 389px; width: 145px; height: 217px; transform: rotate(5.59deg); }
.feature-copy { position: absolute; z-index: 2; top: 643px; left: 99px; width: 191px; display: flex; justify-content: flex-start; text-align: left; pointer-events: none; }
.copy-block { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; animation: copy-in var(--motion-base) var(--ease-expand) both; }
.feature-title { margin: 0; color: var(--mark); font-size: 18px; line-height: 22px; letter-spacing: 0; }
.caption { width: 191px; margin: 0; color: var(--ink); font-size: 13px; font-weight: 400; line-height: 14px; letter-spacing: 0; }

.switcher { display: none; }
.pager { position: relative; z-index: 1; display: flex; align-items: center; justify-content: center; gap: 5px; height: 28px; }
.pager button { display: grid; width: 14px; height: 28px; place-items: center; padding: 0; }
.pager .jar-glyph, .pager i { transition: opacity var(--motion-fast) var(--ease-standard), transform var(--motion-base) var(--ease-expand); }
.pager .jar-glyph { width: 9px; height: 9px; fill: none; stroke: var(--orange); stroke-width: 1.2; opacity: .5; }
.pager i { width: 5px; height: 5px; border-radius: 50%; background: var(--orange); opacity: .5; }
.pager button.is-active .jar-glyph, .pager button.is-active i { opacity: 1; transform: scale(1.2); }

.sheet { position: relative; z-index: 1; display: flex; flex-direction: column; height: 100%; }
.stay-sheet { gap: 58px; padding: 211px 20px 24px; }
.contact-sheet { padding: 178px 20px 24px; }
.stay-copy { display: flex; flex-direction: column; gap: 14px; order: -1; padding-inline: 22px; }
.stay-copy h1 { max-width: 250px; margin: 0; color: var(--mark); font-size: 20px; line-height: 24px; letter-spacing: 0; }
.stay-copy p { max-width: 237px; margin: 0; color: var(--orange); font-size: 16px; font-weight: 400; line-height: 22px; letter-spacing: 0; }
.card { display: flex; flex-direction: column; gap: 13px; width: 100%; padding: 18px 22px 16px; border: 1px solid #eaddd2; border-radius: 24px; background: #fff; }
.stay-sheet .card { padding-block: 16px; }
.fields { display: flex; flex-direction: column; gap: 13px; }
.contact-sheet .fields { padding-bottom: 14px; }
.stay-sheet .fields { padding-bottom: 9px; }
.field { display: flex; flex-direction: column; gap: 13px; margin: 0; color: var(--narrow-muted); font-size: 14px; font-weight: 400; line-height: 16px; letter-spacing: 0; }
.stay-sheet .field { gap: 15px; }
.card input, .card textarea { width: 100%; border: 1px solid #eaddd2; border-radius: 16px; background: #fff1e7; color: var(--ink); font: inherit; font-size: 16px; font-weight: 400; letter-spacing: 0; transition: border-color var(--motion-fast) var(--ease-standard), background-color var(--motion-fast) var(--ease-standard); }
.card input { height: 46px; padding: 0 16px; }
.stay-sheet .card input { height: 50px; }
.card textarea { min-height: 112px; padding: 14px 16px; resize: vertical; }
.card input::placeholder, .card textarea::placeholder { color: var(--narrow-muted); }
.card :is(input, textarea):focus-visible { border-color: var(--mark); background: #fff; }
.submit { height: 52px; border-radius: 26px; background: #ffa24f; color: var(--narrow-ink); font-size: 16px; line-height: 18px; letter-spacing: 0; }
.submit:disabled { opacity: .65; cursor: default; }
.submit:active:not(:disabled) { filter: brightness(.96); }
.note { margin: 0; color: var(--narrow-muted); font-size: 12px; font-weight: 400; line-height: 16px; letter-spacing: 0; text-align: center; }
.form-error { margin: 0; color: #9a352a; font-size: 14px; animation: copy-in var(--motion-fast) var(--ease-standard) both; }
.success { display: grid; min-height: 120px; place-items: center; color: var(--ink); font-size: 18px; text-align: center; animation: copy-in var(--motion-base) var(--ease-expand) both; }
.success p { margin: 0; }
.logo:active, .chat.is-shown:active, .back.is-shown:active, .pill:active, .submit:active:not(:disabled), .switcher button:active, .pager button:active { transform: scale(var(--press-scale)); }

@media (hover: hover) and (pointer: fine) {
  .logo:hover { opacity: .8; }
  .chat.is-shown:hover { opacity: .72; }
  .pill:hover { background: rgb(255 191 159 / 48%); }
  .pill:hover svg { transform: translate3d(3px, 0, 0); }
  .back.is-shown:hover svg { transform: translate3d(-3px, 0, 0); }
  .submit:hover:not(:disabled) { filter: brightness(.97); }
  .switcher button:not(.is-active):hover :is(span, .jar-glyph) { opacity: 1; }
  .pager button:not(.is-active):hover :is(.jar-glyph, i) { opacity: .85; }
  .card :is(input, textarea):hover { border-color: #e0c8b6; }
}

@media (min-width: 900px) {
  /* 宽屏只换画板尺寸，缩放比例沿用 .frame 的算式。 */
  .frame { --art-w: 1440px; --art-h: 900px; }
  .blob-wide { display: block; left: 39px; top: 44px; width: 1362px; height: 851px; opacity: .12; transform: scaleX(-1); }
  .blob-narrow { display: none; }
  .blob-stay { display: block; left: 720px; top: 76px; width: 681px; height: 851px; opacity: .18; transform: none; }
  .panel-stay .blob-wide, .panel-contact .blob-wide, .panel-home .blob-stay, .panel-contact .blob-stay { opacity: 0; }
  .panel-stay.start, .panel-stay .frame { background: #fff9f3; }
  .bar { top: 41px; right: 92px; left: 85px; height: 36px; }
  .logo img { width: 94px; height: 36px; }
  .chat { width: 32px; height: 32px; }
  .chat svg { width: 32px; height: 32px; }
  .back { top: 145px; left: 85px; font-size: 16px; line-height: 24px; }
  .panel-stay .back { color: var(--mark); }

  .home { display: grid; grid-template-columns: 434px minmax(0, 1fr) 174px; align-items: center; height: 100%; padding: 0 86px 0 85px; }
  .copy { grid-column: 1; gap: 18px; padding-inline: 0; }
  .intro { gap: 18px; }
  .name { font-size: 32px; line-height: 38px; }
  .home h1 { font-size: 36px; line-height: 43px; }
  .pill { gap: 16px; width: 215px; height: 56px; padding-left: 30px; border-radius: 28px; font-size: 18px; line-height: 24px; }
  .pill svg { width: 8px; height: 14px; }
  .stage { position: relative; grid-column: 2; align-self: stretch; inset: auto; min-width: 0; height: auto; }
  .feature-copy { top: 725px; left: 138px; width: max-content; max-width: 458px; }
  .home[data-feature="journal"] .feature-copy { left: 130px; max-width: 430px; }
  .home[data-feature="doctor"] .feature-copy { left: 164px; max-width: 363px; }
  .home[data-feature="timing"] .feature-copy { top: 728px; left: 164px; max-width: 380px; }
  .feature-title { display: none; }
  .caption { width: auto; max-width: none; font-size: 16px; line-height: 22px; }
  .jar-device { left: 163px; top: 98px; width: 486px; height: 705px; }
  .chart-rise { left: 261px; top: 147px; width: 353px; height: 286px; }
  .chart-temp { left: 261px; top: 472px; width: 353px; height: 218px; }
  .jar-data { left: 76px; top: 249px; width: 291px; height: 409px; }
  .journal { left: 163px; top: 158px; width: 364px; height: 538px; }
  .jar-doctor { left: 66px; top: 187px; width: 262px; height: 499px; }
  .doctor-card { left: 346px; top: 348px; width: 278px; height: 253px; border-radius: 0; box-shadow: none; }
  .dial { left: 89px; top: 277px; width: 345px; height: 345px; }
  .jar-timing { left: 403px; top: 268px; width: 256px; height: 383px; }
  .pager { display: none; }
  /* 五页共用同一步长。激活行始终落到中间那一档的高度，不再按页面单独平移。 */
  .switcher {
    --switcher-count: 5;
    --switcher-item: 22px;
    --switcher-step: 39px;
    --switcher-anchor: calc((var(--switcher-count) - 1) / 2);
    display: flex;
    grid-column: 3;
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    gap: calc(var(--switcher-step) - var(--switcher-item));
    justify-self: end;
    width: 174px;
    height: calc(var(--switcher-item) + (var(--switcher-count) - 1) * var(--switcher-step));
    align-self: center;
    transform: translateY(calc((var(--switcher-anchor) - var(--switcher-index, var(--switcher-anchor))) * var(--switcher-step)));
  }
  .switcher button { display: grid; grid-template-columns: minmax(0, 1fr) 11px; align-items: center; column-gap: 12px; height: var(--switcher-item); min-height: 0; padding: 0; color: var(--mark); font-size: 16px; line-height: 22px; letter-spacing: 0; }
  .switcher button :is(span, .jar-glyph) { grid-column: 1; justify-self: end; text-align: right; transition: opacity var(--motion-fast) var(--ease-standard); }
  .switcher button:not(.is-active) :is(span, .jar-glyph) { opacity: .5; }
  .switcher .jar-glyph { width: 13px; height: 17px; fill: none; stroke: var(--orange); stroke-width: 1.2; }
  .switcher .pip { grid-column: 2; justify-self: start; width: 5px; height: 5px; border-radius: 99px; background: var(--mark); opacity: .5; transition: width var(--motion-base) var(--ease-expand), height var(--motion-base) var(--ease-expand), opacity var(--motion-fast) var(--ease-standard); }
  .switcher button.is-active .pip { width: 11px; height: 4px; opacity: 1; }

  .sheet { display: flex; align-items: center; height: 100%; padding: 0; }
  .stay-sheet { display: grid; grid-template-columns: 520px 520px; column-gap: 148px; align-items: center; justify-content: start; padding-left: 179px; }
  .stay-copy { gap: 24px; order: 0; padding-inline: 0; }
  .stay-copy h1 { max-width: 520px; font-size: 40px; line-height: 48px; }
  .stay-copy p { max-width: 450px; font-size: 22px; line-height: 30px; }
  .contact-sheet { justify-content: center; }
  .card { border: 0; border-radius: 24px; box-shadow: 0 8px 12px rgb(48 37 31 / 7%); }
  .contact-sheet .card { gap: 20px; width: 768px; padding: 36px 38px 21px; }
  .contact-sheet .fields { gap: 19px; padding-bottom: 0; }
  .contact-sheet .field { gap: 19px; color: var(--ink); font-size: 16px; line-height: 19px; }
  .stay-sheet .card { gap: 20px; width: 520px; padding: 32px 40px 21px; }
  .stay-sheet .fields { padding-bottom: 0; }
  .stay-sheet .field { gap: 10px; padding-bottom: 4px; color: var(--ink); font-size: 16px; line-height: 24px; }
  .card input { height: 58px; border-radius: 18px; }
  .stay-sheet .card input { height: 58px; }
  .card textarea { min-height: 155px; border-radius: 18px; }
  .card input::placeholder, .card textarea::placeholder { color: var(--muted); }
  .submit { height: 58px; border-radius: 29px; font-size: 16px; line-height: 19px; }
  .stay-sheet .submit { background: #ffb05a; color: var(--ink); font-size: 18px; line-height: 24px; }
  .note { color: var(--muted); font-size: 14px; line-height: 17px; }
  .success { color: var(--ink); font-size: 22px; }
}

@keyframes copy-in {
  from { opacity: 0; transform: translate3d(0, var(--motion-shift), 0); }
  to { opacity: 1; transform: none; }
}
@keyframes copy-in-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .blob-wide, .blob-narrow, .blob-stay { transition: opacity var(--motion-fast) var(--ease-standard); }
  .home, .sheet, .home:not(.is-current), .sheet:not(.is-current),
  .slide, .slide.is-before, .slide.is-after,
  .chat, .back {
    transform: none;
    transition: opacity var(--motion-fast) var(--ease-standard), visibility 0s linear var(--motion-fast);
  }
  .home.is-current, .sheet.is-current, .slide.is-current, .chat.is-shown, .back.is-shown {
    transform: none;
    transition: opacity var(--motion-fast) var(--ease-standard), visibility 0s;
  }
  .back svg, .pill svg { transition: none; }
  .switcher .pip, .pager .jar-glyph, .pager i { transition: opacity var(--motion-fast) var(--ease-standard); }
  .copy-block, .form-error, .success { animation: copy-in-fade var(--motion-fast) linear both; }
  .shot { animation: none; }
  .logo:active, .chat.is-shown:active, .back.is-shown:active, .pill:active, .submit:active:not(:disabled), .switcher button:active, .pager button:active,
  .pager button.is-active .jar-glyph, .pager button.is-active i,
  .pill:hover svg, .back.is-shown:hover svg { transform: none; }
}
</style>
