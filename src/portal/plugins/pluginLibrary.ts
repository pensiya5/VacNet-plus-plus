import { liveCopy } from '../../i18n/liveCopy';
import { messages, type Locale } from '../../i18n/messages';
import { pluginCopy } from '../../i18n/pluginCopy';
import type { PluginDraft } from './pluginDrafts';
import type { Permission } from './pluginPermissions';

const timer = String.raw`await vacnet.settings.define([{ key: 'active', type: 'toggle', label: t.active, default: true }]);
let { active } = await vacnet.settings.get();
const old = await vacnet.storage.get();
const stats = old.stats ?? { count: old.count || 0, total: old.totalSeconds || 0, ids: [], best: null };
let task;
let started = Date.now();
let panelOpen = false;
let isPlaying = false;
let intervalId = null;
async function elapsed() {
  return active ? (await vacnet.player.getState()).watchSeconds : (Date.now() - started) / 1000;
}
const fmt = value => value == null ? '–' : value.toFixed(1) + ' ' + t.sec;
async function draw() {
  vacnet.ui.setCard({ slot: 'metrics', text: [
    t.current + ': ' + fmt(await elapsed()),
    t.average + ': ' + fmt(stats.count ? stats.total / stats.count : null),
    t.best + ': ' + fmt(stats.best),
    t.tasks + ': ' + stats.count,
  ].join('\n') });
}
function syncPolling() {
  const shouldPoll = panelOpen && (!active || isPlaying);
  if (shouldPoll && intervalId == null) intervalId = setInterval(() => { void draw(); }, 500);
  if (!shouldPoll && intervalId != null) { clearInterval(intervalId); intervalId = null; }
}
vacnet.on('panel-changed', ({ panel }) => {
  panelOpen = panel === 'metrics';
  syncPolling();
  if (panelOpen) void draw();
});
vacnet.on('player-playing', () => { isPlaying = true; syncPolling(); });
vacnet.on('player-paused', () => { isPlaying = false; syncPolling(); if (panelOpen) void draw(); });
vacnet.on('player-ended', () => { isPlaying = false; syncPolling(); if (panelOpen) void draw(); });
vacnet.on('clip-loaded', ({ clip }) => {
  if (task !== clip.taskId) started = Date.now();
  task = clip.taskId;
  if (panelOpen) void draw();
});
vacnet.on('settings-changed', ({ values }) => { active = values.active; syncPolling(); if (panelOpen) void draw(); });
vacnet.on('verdict-submitted', async ({ clip }) => {
  const id = clip?.taskId;
  if (!id || stats.ids.includes(id)) return;
  stats.ids = [...stats.ids.slice(-399), id];
  const seconds = await elapsed();
  stats.count++;
  stats.total += seconds;
  stats.best = Math.min(stats.best ?? seconds, seconds);
  await vacnet.storage.set('stats', stats);
  if (panelOpen) await draw();
});
const initial = await vacnet.player.getState();
isPlaying = !initial.paused && !initial.ended;
syncPolling();
await draw();
return () => { if (intervalId != null) clearInterval(intervalId); };`;

const filters = String.raw`await vacnet.settings.define(['brightness','contrast','saturation'].map(key =>
  ({ key, type: 'range', label: t[key], default: 100, min: 0, max: 200, step: 5, unit: '%' })));
function apply({ brightness, contrast, saturation }) {
  vacnet.dom.addCss('.review-layout video { filter: brightness(' + brightness +
    '%) contrast(' + contrast + '%) saturate(' + saturation + '%) !important; }');
}
vacnet.on('settings-changed', ({ values }) => apply(values));
apply(await vacnet.settings.get());`;

const autoSlowMo = String.raw`await vacnet.settings.define([
  { key: 'enabled', type: 'toggle', label: t.enable, default: true },
  { key: 'slowRate', type: 'choice', label: t.rate, options: ['0.1', '0.5'], default: '0.5' },
  { key: 'before', type: 'range', label: t.before, default: 1.5, min: 0.5, max: 5, step: 0.5, unit: 's' },
  { key: 'after', type: 'range', label: t.after, default: 1.5, min: 0.5, max: 5, step: 0.5, unit: 's' },
]);
let settings = await vacnet.settings.get();
let eventTime = null;
let duration = 0;
let active = Boolean(settings.enabled);
let slowed = false;
let previousRate = 1;
let looping = false;

async function syncUi() {
  const buttons = [{ key: 'toggle', label: t.btn, active, title: t.name }];
  if (eventTime != null && duration > 0) {
    buttons.push({ key: 'loop', label: t.loopBtn, active: looping, title: t.loopTitle });
    await vacnet.ui.setMarkers([{ time: Math.min(duration, Math.max(0, eventTime)), label: t.marker, color: 'amber' }]);
  } else {
    await vacnet.ui.setMarkers([]);
  }
  await vacnet.ui.setButtons(buttons);
}

async function restoreRate() {
  if (!slowed) return;
  slowed = false;
  await vacnet.player.setSpeed(previousRate);
}

vacnet.on('settings-changed', async ({ values }) => {
  settings = values;
  active = Boolean(values.enabled);
  if (!active) await restoreRate();
  await syncUi();
});

vacnet.on('clip-loaded', async ({ clip }) => {
  await restoreRate();
  looping = false;
  eventTime = typeof clip?.eventTime === 'number' && Number.isFinite(clip.eventTime) && clip.eventTime >= 0 ? clip.eventTime : null;
  duration = typeof clip?.webmDuration === 'number' && Number.isFinite(clip.webmDuration) ? clip.webmDuration : 0;
  await syncUi();
});

vacnet.on('player-time-changed', async (state) => {
  if (state?.duration > 0) duration = state.duration;
  const loop = await vacnet.player.getLoop();
  if (looping !== Boolean(loop)) { looping = Boolean(loop); await syncUi(); }
  if (!active || eventTime == null || state.paused || state.ended) return;
  const before = Number(settings.before ?? 1.5);
  const after = Number(settings.after ?? 1.5);
  const targetRate = Number(settings.slowRate ?? 0.5);
  const inWindow = state.currentTime >= Math.max(0, eventTime - before) && state.currentTime <= eventTime + after;
  if (inWindow && !slowed) {
    if (state.playbackRate > targetRate) {
      previousRate = state.playbackRate;
      slowed = true;
      await vacnet.player.setSpeed(targetRate);
    }
  } else if (!inWindow && slowed) {
    await restoreRate();
  }
});

vacnet.on('player-action', async ({ key }) => {
  if (key === 'toggle') {
    active = !active;
    if (!active) await restoreRate();
    await syncUi();
  } else if (key === 'loop' && eventTime != null && duration > 0) {
    if (looping) {
      await vacnet.player.clearLoop();
      looping = false;
    } else {
      const before = Number(settings.before ?? 1.5);
      const after = Number(settings.after ?? 1.5);
      const start = Math.max(0, eventTime - before);
      const end = Math.min(duration, Math.max(start + 0.5, eventTime + after));
      looping = await vacnet.player.setLoop(start, end);
    }
    await syncUi();
  }
});

await syncUi();
return async () => {
  await restoreRate();
  await vacnet.player.clearLoop();
  await vacnet.ui.setButtons([]);
  await vacnet.ui.setMarkers([]);
};`;

const sessionInsights = String.raw`await vacnet.settings.define([
  { key: 'slot', type: 'choice', label: t.slot, options: ['metrics', 'review'], default: 'metrics' },
  { key: 'breakEvery', type: 'range', label: t.breakEvery, default: 25, min: 0, max: 100, step: 5 },
  { key: 'notifyBreak', type: 'toggle', label: t.notifyBreak, default: true },
]);
let settings = await vacnet.settings.get();
const saved = await vacnet.session.get();
let session = saved ?? { startedAt: Date.now(), count: 0, ids: [], verdicts: { positive: 0, negative: 0, unclear: 0, 'bad-clip': 0 } };
let lastNotifiedAt = 0;

function formatWatch(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  return h > 0 ? h + 'h ' + (m % 60) + 'm' : m + 'm ' + (s % 60) + 's';
}

async function render() {
  const summary = await vacnet.history.getSummary();
  const state = await vacnet.player.getState();
  const hours = Math.max(1 / 60, (Date.now() - session.startedAt) / 3600000);
  const pace = session.count > 0 ? Math.round(session.count / hours) : 0;
  const breakEvery = Number(settings.breakEvery ?? 25);
  const breakDue = breakEvery > 0 && session.count > 0 && session.count % breakEvery === 0;
  const slot = settings.slot === 'review' ? 'review' : 'metrics';
  const other = slot === 'review' ? 'metrics' : 'review';
  vacnet.ui.clearCard(other);
  const total = Math.max(1, session.count);
  vacnet.ui.setCard({
    slot,
    tone: breakDue ? 'warn' : 'info',
    title: t.title,
    text: breakDue ? t.breakMsg : '',
    rows: [
      { label: t.session, value: String(session.count) },
      { label: t.pace, value: String(pace) },
      { label: t.today, value: String(summary.todayCount) },
      { label: t.watch, value: formatWatch(state.sessionSeconds ?? 0) },
    ],
    bars: [
      { label: t.pos, value: session.verdicts.positive / total },
      { label: t.neg, value: session.verdicts.negative / total },
      { label: t.unc, value: session.verdicts.unclear / total },
      { label: t.bad, value: session.verdicts['bad-clip'] / total },
    ],
    actions: [{ key: 'reset', label: t.reset }],
  });
}

vacnet.on('verdict-submitted', async ({ clip, verdicts, badClip }) => {
  const id = clip?.taskId ?? null;
  if (id && session.ids.includes(id)) return;
  if (id) session.ids = [...session.ids.slice(-399), id];
  session.count++;
  if (badClip) session.verdicts['bad-clip']++;
  else if (verdicts?.cheating === 'positive') session.verdicts.positive++;
  else if (verdicts?.cheating === 'negative') session.verdicts.negative++;
  else session.verdicts.unclear++;
  await vacnet.session.set(session);
  const breakEvery = Number(settings.breakEvery ?? 25);
  if (breakEvery > 0 && settings.notifyBreak && session.count % breakEvery === 0 && session.count !== lastNotifiedAt) {
    lastNotifiedAt = session.count;
    await vacnet.ui.notify(t.breakMsg + ' (' + session.count + ')');
  }
  await render();
});

vacnet.on('history-changed', () => { void render(); });
vacnet.on('panel-changed', ({ panel }) => { if (panel === 'metrics') void render(); });
vacnet.on('settings-changed', ({ values }) => { settings = values; void render(); });
vacnet.on('card-action', async ({ key }) => {
  if (key === 'reset') {
    session = { startedAt: Date.now(), count: 0, ids: [], verdicts: { positive: 0, negative: 0, unclear: 0, 'bad-clip': 0 } };
    lastNotifiedAt = 0;
    await vacnet.session.clear();
    await render();
  }
});

await render();`;

export function pluginLibrary(locale: Locale): PluginDraft[] {
  const ui = pluginCopy(locale);
  const copy = liveCopy[locale];
  function plugin(
    id: string,
    version: string,
    name: string,
    description: string,
    grants: Permission[],
    code: string,
    labels: Record<string, string>,
  ): PluginDraft {
    return {
      id, name, description, author: 'VacNet++', version,
      apiVersion: 2, permissions: grants, enabled: true,
      source: 'const t = ' + JSON.stringify(labels) + ';\n' + code,
    };
  }
  return [
    plugin('review-timer', '2.1.0', copy.timer, ui.timerInfo, ['ui.cards', 'player.read', 'clip.read', 'review.read'], timer, {
      active: ui.active, current: copy.pluginTimerCurrent, average: copy.pluginTimerAverage,
      best: ui.best, tasks: ui.tasks, sec: messages[locale].seconds,
    }),
    plugin('video-filters', '1.1.0', ui.filters, ui.filtersInfo, ['ui.styles'], filters, {
      brightness: ui.brightness, contrast: ui.contrast, saturation: ui.saturation,
    }),
    plugin('auto-slow-mo', '1.0.0', ui.autoSlowMo, ui.autoSlowMoInfo,
      ['clip.read', 'player.read', 'player.control', 'ui.cards'], autoSlowMo, {
        name: ui.autoSlowMo, enable: ui.autoSlowMoEnable, rate: ui.autoSlowMoRate,
        before: ui.autoSlowMoBefore, after: ui.autoSlowMoAfter, btn: ui.autoSlowMoBtn,
        loopBtn: ui.autoSlowMoLoop, loopTitle: ui.autoSlowMoLoopTitle, marker: ui.autoSlowMoMarker,
      }),
    plugin('session-insights', '1.0.0', ui.insights, ui.insightsInfo,
      ['clip.read', 'history.stats', 'player.read', 'review.read', 'ui.cards'], sessionInsights, {
        title: ui.insights, slot: ui.insightsSlot, breakEvery: ui.insightsBreak,
        notifyBreak: ui.insightsNotify, session: ui.insightsSession, pace: ui.insightsPace,
        today: ui.insightsToday, watch: ui.insightsWatch, pos: ui.insightsPos,
        neg: ui.insightsNeg, unc: ui.insightsUnc, bad: ui.insightsBad,
        reset: ui.insightsReset, breakMsg: ui.insightsBreakMsg,
      }),
  ];
}
