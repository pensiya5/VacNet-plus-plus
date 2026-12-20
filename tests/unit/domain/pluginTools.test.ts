import { afterEach, expect, it, vi } from 'vitest';
import { temporarySpeed } from '../../../src/portal/plugins/temporarySpeed';
import { soundBooster, soundPack } from '../../../src/portal/plugins/toolAudio';
import { pluginLibrary } from '../../../src/portal/plugins/pluginLibrary';
import { PLUGIN_SETTING_KEY_PATTERN, type PluginCard, type PluginSettingField } from '../../../src/portal/plugins/pluginTypes';

vi.mock('../../../src/portal/plugins/toolAssets', () => ({
  watchAsset: (_id: string, set: (url: string) => void, slot: string) => {
    set(slot);
    return () => {};
  },
}));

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

it('mixes one effect at a time, respects volume, slot switches, submission and end of media', () => {
  const video = document.createElement('video');
  const signal = new AbortController();
  const slots = new Map<string, HTMLAudioElement>();
  vi.stubGlobal('Audio', class {
    volume = 1;
    pause = vi.fn();
    play = vi.fn(async () => {});
    constructor(name: string) { slots.set(name, this as unknown as HTMLAudioElement); }
  });
  let volume = 25;
  const pack = soundPack(() => volume, video, signal.signal, slot => slot !== 'play');
  video.dispatchEvent(new Event('play'));
  expect(slots.get('play')!.play).not.toHaveBeenCalled();
  pack.preview('play');
  expect(slots.get('play')!.volume).toBe(0.25);
  volume = 70;
  pack.update();
  expect(slots.get('play')!.volume).toBe(0.7);
  video.dispatchEvent(new Event('pause'));
  expect(slots.get('play')!.pause).toHaveBeenCalled();
  expect(slots.get('pause')!.volume).toBe(0.7);
  Object.defineProperty(video, 'ended', { value: true, configurable: true });
  video.dispatchEvent(new Event('pause'));
  Object.defineProperty(video, 'ended', { value: false });
  pack.chime();
  video.dispatchEvent(new Event('pause'));
  expect(slots.get('pause')!.play).toHaveBeenCalledTimes(1);
  expect(slots.get('submit')!.play).toHaveBeenCalledTimes(1);
  volume = 0;
  pack.update();
  expect(slots.get('submit')!.pause).toHaveBeenCalled();
  pack.chime();
  signal.abort();
  expect(slots.get('submit')!.play).toHaveBeenCalledTimes(1);
});

it('reuses the audio source, adjusts EQ and restores unity gain on disable', () => {
  const video = document.createElement('video');
  Object.defineProperties(video, {
    currentSrc: { value: location.origin + '/clip.webm' }, readyState: { value: 4 }, paused: { value: false },
  });
  const node = () => ({
    gain: { value: 1 }, frequency: { value: 0 }, threshold: {}, knee: {}, ratio: {},
    connect: vi.fn(target => target), disconnect: vi.fn(),
  });
  const filters = [node(), node()];
  const source = vi.fn(node);
  const gain = node();
  let filter = 0;
  vi.stubGlobal('AudioContext', class {
    createMediaElementSource = source;
    createGain = () => gain;
    createBiquadFilter = () => filters[filter++];
    createDynamicsCompressor = node;
    resume = async () => {};
  });
  const levels: Record<string, number> = { gain: 150, bass: -5, treble: 4 };
  const warn = vi.fn();
  for (let i = 0; i < 2; i++) {
    const stop = new AbortController();
    const adjust = soundBooster(key => levels[key]!, video, stop.signal, warn);
    expect(filters.map(n => n.gain.value)).toEqual([-5, 4]);
    expect(gain.gain.value).toBe(levels.gain! / 100);
    levels.gain = 200;
    adjust();
    expect(gain.gain.value).toBe(2);
    stop.abort();
    expect(gain.gain.value).toBe(1);
    expect(filters.map(n => n.gain.value)).toEqual([0, 0]);
  }
  expect(warn).not.toHaveBeenCalled();
  expect(source).toHaveBeenCalledTimes(1);
});

it('keeps native audio intact and warns once for an inaccessible replay track', () => {
  const video = document.createElement('video');
  const stop = new AbortController();
  const track = { muted: true, stop: vi.fn() };
  Object.defineProperties(video, {
    currentSrc: { value: 'https://replay-video.valve.net/fixture.webm' },
    readyState: { value: 4 }, paused: { value: false }, crossOrigin: { value: null },
    captureStream: { value: () => ({ getAudioTracks: () => [track], getVideoTracks: () => [] }) },
  });
  const context = vi.fn();
  vi.stubGlobal('AudioContext', context);
  const warn = vi.fn();
  soundBooster(() => 150, video, stop.signal, warn);
  video.dispatchEvent(new Event('playing'));
  expect(warn).toHaveBeenCalledTimes(1);
  expect(context).not.toHaveBeenCalled();
  expect(track.stop).toHaveBeenCalled();
  expect(video.muted).toBe(false);
  expect(video.volume).toBe(1);
  stop.abort();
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
