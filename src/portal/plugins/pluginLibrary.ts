import { liveCopy } from '../../i18n/liveCopy';
import { messages, type Locale } from '../../i18n/messages';
import { pluginCopy } from '../../i18n/pluginCopy';
import type { PluginDraft } from './pluginDrafts';
import type { Permission } from './pluginPermissions';

const timer = String.raw`const hour = 3600000;
const seconds = new Intl.NumberFormat(t.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
let interval;
async function draw() {
  const [player, data] = await Promise.all([vacnet.player.getState(), vacnet.storage.get()]);
  const now = Date.now();
  const count = (data.reviews ?? []).filter(([, time]) => time > now - hour && time <= now).length;
  vacnet.ui.setCard({ slot: 'statistics', rows: [
    { label: t.current, value: seconds.format(player.watchSeconds) + ' ' + t.sec },
    { label: t.hour, value: String(count) },
  ] });
}
vacnet.on('panel-changed', ({ panel }) => {
  clearInterval(interval);
  if (panel === 'statistics') {
    void draw();
    interval = setInterval(draw, 1000);
  }
});
vacnet.on('verdict-submitted', async ({ clip, badClip }) => {
  const id = clip?.taskId;
  if (!id || badClip) return;
  const data = await vacnet.storage.get();
  const now = Date.now();
  const recent = (data.reviews ?? []).filter(([key, time]) => key !== id && time > now - hour);
  const next = [...recent.slice(-999), [id, now]];
  while (next.length > 1 && JSON.stringify(next).length > 64000) next.shift();
  await vacnet.storage.set('reviews', next);
});
return () => clearInterval(interval);`;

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
  { key: 'slow-rate', type: 'choice', label: t.rate, options: ['0.1', '0.5'], default: '0.5' },
  { key: 'before', type: 'range', label: t.before, default: 1.5, min: 0.5, max: 5, step: 0.5, unit: 's' },
  { key: 'after', type: 'range', label: t.after, default: 1.5, min: 0.5, max: 5, step: 0.5, unit: 's' },
]);
let settings = await vacnet.settings.get();
let eventTime = null;
let duration = 0;
let active = Boolean(settings.enabled);
let applied = false;
let overridden = false;
let looping = false;
let task;
let pending = Promise.resolve();

function listen(event, action) {
  vacnet.on(event, payload => {
    const next = pending.then(() => action(payload));
    pending = next.catch(() => {});
    return next;
  });
}

function bounds() {
  if (eventTime == null || !duration || eventTime > duration) return null;
  return [Math.max(0, eventTime - settings.before), Math.min(duration, eventTime + settings.after)];
}

async function syncUi() {
  const buttons = [{ key: 'toggle', label: t.btn, active, title: t.name }];
  if (bounds()) buttons.push({ key: 'loop', label: t.loopBtn, active: looping, title: t.loopTitle });
  await vacnet.ui.setMarkers(bounds() ? [{ time: eventTime, label: t.marker, color: 'amber' }] : []);
  await vacnet.ui.setButtons(buttons);
}

async function release() {
  if (applied) await vacnet.player.setTemporarySpeed(null);
  applied = false;
}

async function update(state) {
  if (state.duration > 0 && duration !== state.duration) {
    duration = state.duration;
    await syncUi();
  }
  if (looping && !state.loop && !await vacnet.player.getLoop()) {
    looping = false;
    await syncUi();
  }
  const span = bounds();
  if (!active || !span || state.ended || state.currentTime < span[0] || state.currentTime >= span[1]) {
    await release();
    overridden = false;
    return;
  }
  const rate = Number(settings['slow-rate']);
  // Events already queued before the speed change may still carry the previous rate.
  if (applied && state.playbackRate !== rate && state.playbackRate === state.preferredRate
      && (await vacnet.player.getState()).playbackRate === state.preferredRate) {
    await release();
    overridden = true;
  }
  if (!applied && !overridden && !state.paused && state.playbackRate > rate) {
    applied = await vacnet.player.setTemporarySpeed(rate);
  }
}

async function setLoop() {
  const span = bounds();
  if (!span && looping) await vacnet.player.clearLoop();
  looping = !!span && await vacnet.player.setLoop(span[0], span[1]);
}

listen('clip-loaded', async ({ clip }) => {
  const nextEventTime = Number.isFinite(clip.eventTime) && clip.eventTime >= 0 ? clip.eventTime : null;
  if (task !== clip.taskId || eventTime !== nextEventTime) {
    await release();
    if (looping) await vacnet.player.clearLoop();
    looping = overridden = false;
  }
  task = clip.taskId;
  eventTime = nextEventTime;
  const state = await vacnet.player.getState();
  duration = state.duration || clip.webmDuration || 0;
  await syncUi();
  await update(state);
});
listen('settings-changed', async ({ values }) => {
  await release();
  if (values.enabled !== settings.enabled) active = values.enabled;
  const resize = values.before !== settings.before || values.after !== settings.after;
  settings = values;
  if (looping && resize) await setLoop();
  overridden = false;
  await update(await vacnet.player.getState());
  await syncUi();
});
for (const name of ['player-time-changed', 'player-playing', 'player-ended', 'player-speed-changed']) {
  listen(name, update);
}
listen('player-action', async ({ key }) => {
  if (key === 'toggle') {
    active = !active;
    overridden = false;
    await update(await vacnet.player.getState());
  } else if (key === 'loop') {
    if (looping) {
      await vacnet.player.clearLoop();
      looping = false;
    } else await setLoop();
  }
  await syncUi();
});
await syncUi();`;

const sessionInsights = String.raw`await vacnet.settings.define([
  { key: 'slot', type: 'choice', label: t.slot, options: ['metrics', 'statistics', 'review'], default: 'metrics' },
  { key: 'break-every', type: 'range', label: t.breakEvery, default: 25, min: 0, max: 100, step: 5 },
  { key: 'notify-break', type: 'toggle', label: t.notifyBreak, default: true },
]);
let settings = await vacnet.settings.get();
function fresh(offset) {
  return { startedAt: Date.now(), offset, count: 0, recent: [],
    verdicts: { positive: 0, negative: 0, unclear: 0, 'bad-clip': 0 } };
}
let session = await vacnet.session.get() ?? fresh(0);
let panel = null;
let revision = 0;
function formatWatch(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const two = n => String(n).padStart(2, '0');
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(two).join(':');
}

async function render() {
  const seq = ++revision;
  const [summary, state] = await Promise.all([vacnet.history.getSummary(), vacnet.player.getState()]);
  if (seq !== revision) return;
  const elapsed = Math.max(60000, Date.now() - session.startedAt);
  const pace = Math.round(session.count * 3600000 / elapsed);
  const breakDue = settings['break-every'] > 0 && session.count > 0 && session.count % settings['break-every'] === 0;
  const slot = settings.slot || 'metrics';
  const bars = [['positive', t.pos], ['negative', t.neg], ['unclear', t.unc], ['bad-clip', t.bad]]
    .map(([key, label]) => ({ label: label + ' · ' + session.verdicts[key], value: session.verdicts[key] / Math.max(session.count, 1) }));
  vacnet.ui.setCard({
    slot, title: t.title, tone: breakDue ? 'warn' : 'info', text: breakDue ? t.breakMsg : '',
    rows: [
      { label: t.session, value: String(session.count) },
      { label: t.pace, value: String(pace) },
      { label: t.today, value: String(summary.todayCount) },
      { label: t.watch, value: formatWatch((state.sessionSeconds || 0) - session.offset) },
    ],
    bars, actions: [{ key: 'reset', label: t.reset }],
  });
}

vacnet.on('verdict-submitted', async ({ clip, verdicts, badClip }) => {
  const id = clip?.taskId;
  if (!id) return;
  const answers = Object.values(verdicts || {});
  const result = badClip ? 'bad-clip' : answers.includes('positive') ? 'positive'
    : answers.length && answers.every(v => v === 'negative') ? 'negative' : 'unclear';
  const index = session.recent.findIndex(entry => entry[0] === id);
  if (index >= 0) {
    const previous = session.recent.splice(index, 1)[0][1];
    session.verdicts[previous]--;
  } else session.count++;
  session.verdicts[result]++;
  session.recent.push([id, result]);
  // IDs are ASCII. Leave room for counters within the 64 KiB session quota.
  if (session.recent.length > 1000) session.recent.shift();
  if (JSON.stringify(session.recent).length > 64000) session.recent.splice(0, 10);
  const remind = index < 0 && settings['break-every'] > 0 && settings['notify-break'] && session.count % settings['break-every'] === 0;
  await vacnet.session.set(session);
  if (remind) await vacnet.ui.notify(t.breakMsg + ' (' + session.count + ')');
  await render();
});

vacnet.on('history-changed', render);
vacnet.on('panel-changed', event => { panel = event.panel; if (panel === settings.slot) return render(); });
vacnet.on('settings-changed', ({ values }) => {
  if (values.slot !== settings.slot) vacnet.ui.clearCard(settings.slot);
  settings = values;
  return render();
});
vacnet.on('card-action', async ({ key }) => {
  if (key !== 'reset') return;
  session = fresh((await vacnet.player.getState()).sessionSeconds || 0);
  await vacnet.session.set(session);
  await render();
});
await render();
const clock = setInterval(() => {
  if (panel === settings.slot || (settings.slot === 'review' && !panel)) void render();
}, 1000);
return () => clearInterval(clock);`;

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
    plugin('review-timer', '2.2.0', copy.timer, ui.timerInfo, ['ui.cards', 'player.read', 'clip.read', 'review.read'], timer, {
      locale, current: copy.pluginTimerCurrent, hour: ui.timerHour, sec: messages[locale].seconds,
    }),
    plugin('video-filters', '1.1.0', ui.filters, ui.filtersInfo, ['ui.styles'], filters, {
      brightness: ui.brightness, contrast: ui.contrast, saturation: ui.saturation,
    }),
    plugin('auto-slow-mo', '1.1.0', ui.autoSlowMo, ui.autoSlowMoInfo,
      ['clip.read', 'player.read', 'player.control', 'ui.cards'], autoSlowMo, {
        name: ui.autoSlowMo, enable: ui.autoSlowMoEnable, rate: ui.autoSlowMoRate,
        before: ui.autoSlowMoBefore, after: ui.autoSlowMoAfter, btn: ui.autoSlowMoBtn,
        loopBtn: ui.autoSlowMoLoop, loopTitle: ui.autoSlowMoLoopTitle, marker: ui.autoSlowMoMarker,
      }),
    plugin('session-insights', '1.1.0', ui.insights, ui.insightsInfo,
      ['clip.read', 'history.stats', 'player.read', 'review.read', 'ui.cards'], sessionInsights, {
        title: ui.insights, slot: ui.insightsSlot, breakEvery: ui.insightsBreak,
        notifyBreak: ui.insightsNotify, session: ui.insightsSession, pace: ui.insightsPace,
        today: ui.insightsToday, watch: ui.insightsWatch, pos: ui.insightsPos,
        neg: ui.insightsNeg, unc: ui.insightsUnc, bad: ui.insightsBad,
        reset: ui.insightsReset, breakMsg: ui.insightsBreakMsg,
      }),
  ];
}
