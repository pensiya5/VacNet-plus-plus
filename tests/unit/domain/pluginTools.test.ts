import { afterEach, expect, it, vi } from 'vitest';
import { temporarySpeed } from '../../../src/portal/plugins/temporarySpeed';
import { pluginLibrary } from '../../../src/portal/plugins/pluginLibrary';
import { PLUGIN_SETTING_KEY_PATTERN, type PluginCard, type PluginSettingField } from '../../../src/portal/plugins/pluginTypes';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('combines Shift with automatic slowdown without undoing a manual rate change', () => {
  const video = document.createElement('video');
  const set = temporarySpeed(video);
  set('auto', 0.5);
  set('shift', 0.25);
  expect(video.playbackRate).toBe(0.25);
  set('auto', null);
  expect(video.playbackRate).toBe(0.25);
  set('shift', null);
  expect(video.playbackRate).toBe(1);
  set('auto', 0.5);
  video.defaultPlaybackRate = video.playbackRate = 2;
  set('auto', null);
  expect(video.playbackRate).toBe(2);
});

it('counts four-category decisions, corrections, break reminders and long sessions within the session quota', async () => {
  vi.useFakeTimers();
  const events = new Map<string, (payload: unknown) => Promise<void>>();
  const notify = vi.fn();
  let card!: PluginCard;
  let watch = 0;
  let peak = 0;
  const plugin = pluginLibrary('en').find(p => p.id === 'session-insights')!;
  const start = new Function('vacnet', 'return (async () => { ' + plugin.source + ' })()');
  const stop = await start({
    settings: {
      define: (schema: PluginSettingField[]) => expect(schema.every(f => PLUGIN_SETTING_KEY_PATTERN.test(f.key))).toBe(true),
      get: () => ({ slot: 'metrics', 'break-every': 25, 'notify-break': true }),
    },
    on: (name: string, fn: (payload: unknown) => Promise<void>) => events.set(name, fn),
    session: { get: () => undefined, set: (value: unknown) => { peak = Math.max(peak, JSON.stringify(value).length); } },
    ui: { setCard: (next: PluginCard) => { card = next; }, notify },
    history: { getSummary: () => ({ todayCount: 6 }) },
    player: { getState: () => ({ sessionSeconds: watch }) },
  });
  const submit = (id: string, aim: string, badClip = false) => events.get('verdict-submitted')!({
    clip: { taskId: id }, verdicts: { aim, movement: 'negative', wall: 'negative', bot: 'negative' }, badClip,
  });
  for (let i = 0; i < 1100; i++) await submit(String(i).padStart(120, 'a'), 'negative');
  await submit('1099'.padStart(120, 'a'), 'positive');
  expect(card.rows![0]!.value).toBe('1100');
  expect(card.bars![0]!.value).toBeCloseTo(1 / 1100, 7);
  expect(notify).toHaveBeenCalledTimes(44);
  expect(peak).toBeLessThan(65536);
  await submit('question', 'unclear');
  await submit('broken', 'negative', true);
  expect(card.bars!.map(bar => Math.round(bar.value * 1102))).toEqual([1, 1099, 1, 1]);
  watch = 3723;
  await events.get('panel-changed')!({ panel: 'metrics' });
  expect(card.rows![3]!.value).toBe('01:02:03');
  await events.get('card-action')!({ key: 'reset' });
  expect(card.rows![3]!.value).toBe('00:00:00');
  stop();
});

it('keeps review-timer storage within the 64 KiB quota for SHA-256 task IDs', async () => {
  const events = new Map<string, (payload: unknown) => Promise<void>>();
  let saved: unknown[] = [];
  let peakBytes = 0;
  const plugin = pluginLibrary('en').find(p => p.id === 'review-timer')!;
  const start = new Function('vacnet', 'return (async () => { ' + plugin.source + ' })()');
  const stop = await start({
    on: (name: string, fn: (payload: unknown) => Promise<void>) => events.set(name, fn),
    storage: {
      get: async () => ({ reviews: saved }),
      set: async (_key: string, value: unknown) => {
        const bytes = new TextEncoder().encode(JSON.stringify(value)).byteLength;
        expect(bytes).toBeLessThanOrEqual(65536);
        peakBytes = Math.max(peakBytes, bytes);
        saved = value as unknown[];
      },
    },
    player: { getState: async () => ({ watchSeconds: 1 }) },
    ui: { setCard: () => {} },
  });
  for (let i = 0; i < 900; i++) {
    await events.get('verdict-submitted')!({
      clip: { taskId: i.toString(16).padStart(64, '0') },
      badClip: false,
    });
  }
  expect(peakBytes).toBeGreaterThan(50000);
  expect(peakBytes).toBeLessThanOrEqual(65536);
  expect(saved.length).toBeLessThan(900);
  stop();
});

it('preserves auto-slow-mo loop across repeated clip-loaded events with missing eventTime', async () => {
  const events = new Map<string, (payload: unknown) => Promise<void>>();
  const clearLoop = vi.fn(async () => true);
  const setLoop = vi.fn(async () => true);
  const plugin = pluginLibrary('en').find(p => p.id === 'auto-slow-mo')!;
  const start = new Function('vacnet', 'return (async () => { ' + plugin.source + ' })()');
  await start({
    settings: {
      define: async () => {},
      get: async () => ({ enabled: true, 'slow-rate': '0.5', before: 1.5, after: 1.5 }),
    },
    on: (name: string, fn: (payload: unknown) => Promise<void>) => events.set(name, fn),
    player: {
      getState: async () => ({ currentTime: 0, duration: 10, paused: true, ended: false, playbackRate: 1, preferredRate: 1, loop: null }),
      getLoop: async () => null,
      setTemporarySpeed: async () => true,
      setLoop,
      clearLoop,
    },
    ui: { setMarkers: async () => {}, setButtons: async () => {} },
  });
  await events.get('clip-loaded')!({ clip: { taskId: 'task-1', webmDuration: 10 } });
  await events.get('clip-loaded')!({ clip: { taskId: 'task-1', webmDuration: 10 } });
  expect(clearLoop).not.toHaveBeenCalled();

  await events.get('clip-loaded')!({ clip: { taskId: 'task-2', eventTime: 5, webmDuration: 10 } });
  await events.get('player-action')!({ key: 'loop' });
  expect(setLoop).toHaveBeenCalledTimes(1);
  await events.get('clip-loaded')!({ clip: { taskId: 'task-2', eventTime: 5, webmDuration: 10 } });
  expect(clearLoop).not.toHaveBeenCalled();
});
