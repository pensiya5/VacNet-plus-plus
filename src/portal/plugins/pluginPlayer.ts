import type { PluginEventName, PluginCardAction, PluginMarkerColor, PluginTimelineMarker } from './pluginTypes';
import type { PluginPlayerCommand } from '../nativeReview';

export type PublishedPluginMarker = PluginTimelineMarker & { pluginId: string };

export interface PlayerExtras {
  hotkeys?: Record<string, import('../../player/playerState').LiveMediaAction>;
  buttons: (PluginCardAction & { pluginId: string; name: string })[];
  markers: PublishedPluginMarker[];
  loop?: { start: number; end: number };
  click: (id: string, key: string) => void;
}

const VALID_MARKER_COLORS = new Set<PluginMarkerColor>(['accent', 'red', 'amber', 'green', 'blue', 'purple']);

function parseMarker(entry: unknown): PluginTimelineMarker | null {
  if (typeof entry === 'number') {
    return Number.isFinite(entry) && entry >= 0 ? { time: entry } : null;
  }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const candidate = entry as Record<string, unknown>;
  if (typeof candidate.time !== 'number' || !Number.isFinite(candidate.time) || candidate.time < 0) return null;
  const label = typeof candidate.label === 'string' && candidate.label.trim() ? candidate.label.trim().slice(0, 60) : undefined;
  const color = typeof candidate.color === 'string' && VALID_MARKER_COLORS.has(candidate.color as PluginMarkerColor)
    ? candidate.color as PluginMarkerColor : undefined;
  return { time: candidate.time, ...(label ? { label } : {}), ...(color ? { color } : {}) };
}

export function createPluginPlayer(
  video: HTMLVideoElement,
  command: (cmd: PluginPlayerCommand) => boolean,
  watch: () => { watchSeconds: number; sessionSeconds: number },
  emit: (name: PluginEventName, data: unknown) => void,
  publish: (extras: PlayerExtras) => void,
  click: PlayerExtras['click'],
  getUiState?: () => { zoom: 1 | 2; fullscreen: boolean },
) {
  const markers = new Map<string, PublishedPluginMarker[]>();
  const buttons = new Map<string, PlayerExtras['buttons']>();
  let loop: { owner: string; start: number; end: number } | undefined;
  let frame = 0;
  let pendingSeek = false;
  let seekResetTimer = 0;
  const abort = new AbortController();
  const getLoop = () => loop ? { start: loop.start, end: loop.end } : null;
  const state = () => {
    const ui = getUiState?.() ?? { zoom: 1 as const, fullscreen: false };
    return {
      currentTime: video.currentTime,
      duration: Number.isFinite(video.duration) ? video.duration : 0,
      paused: video.paused,
      ended: video.ended,
      playbackRate: video.playbackRate,
      preferredRate: video.defaultPlaybackRate,
      volume: video.volume,
      muted: video.muted,
      zoom: ui.zoom,
      fullscreen: ui.fullscreen,
      loop: getLoop(),
      ...watch(),
    };
  };
  const publishExtras = () => publish({
    buttons: [...buttons.values()].flat(),
    markers: [...markers.values()].flat(),
    loop: loop ? { start: loop.start, end: loop.end } : undefined,
    click,
  });
  function clearPendingSeek() {
    pendingSeek = false;
    window.clearTimeout(seekResetTimer);
    seekResetTimer = 0;
  }
  function requestLoopSeek(start: number) {
    if (pendingSeek) return;
    pendingSeek = true;
    seekResetTimer = window.setTimeout(clearPendingSeek, 250);
    if (!command({ type: 'seek', seconds: start })) clearPendingSeek();
  }
  function outsideLoop() {
    return loop && (video.currentTime < loop.start - 0.02 || video.currentTime >= loop.end);
  }
  function tick() {
    frame = 0;
    if (!loop || video.paused) return;
    if (!outsideLoop()) clearPendingSeek();
    else if (!video.seeking && !pendingSeek) requestLoopSeek(loop.start);
    frame = requestAnimationFrame(tick);
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    clearPendingSeek();
    const hadLoop = loop !== undefined;
    loop = undefined;
    if (hadLoop) publishExtras();
  }
  video.addEventListener('emptied', stop, { signal: abort.signal });
  video.addEventListener('seeked', () => {
    // An unseekable clip can resolve every seek back to zero. Do not retry recursively.
    if (pendingSeek && outsideLoop()) return stop();
    clearPendingSeek();
    if (loop && outsideLoop()) requestLoopSeek(loop.start);
  }, { signal: abort.signal });
  const events = {
    timeupdate: 'player-time-changed', seeked: 'player-time-changed', ratechange: 'player-speed-changed',
    playing: 'player-playing', pause: 'player-paused', ended: 'player-ended',
  } as const;
  for (const [type, event] of Object.entries(events)) {
    video.addEventListener(type, () => {
      if (loop && type === 'playing' && !frame) tick();
      if (loop && type === 'ended' && loop.end <= video.duration) {
        clearPendingSeek();
        if (command({ type: 'seek', seconds: loop.start }) && video.paused) command({ type: 'toggle-playback' });
      }
      emit(event, state());
    }, { signal: abort.signal });
  }
  return {
    state,
    getLoop,
    setButtons(id: string, name: string, actions: readonly PluginCardAction[]) {
      buttons.set(id, actions.map(action => ({ ...action, pluginId: id, name })));
      publishExtras();
    },
    setMarkers(id: string, raw: unknown) {
      if (!Array.isArray(raw) || raw.length > 32) return false;
      const parsed: PublishedPluginMarker[] = [];
      for (const item of raw) {
        const marker = parseMarker(item);
        if (!marker) return false;
        parsed.push({ ...marker, pluginId: id });
      }
      markers.set(id, parsed);
      publishExtras();
      return true;
    },
    setLoop(id: string, start: unknown, end: unknown) {
      if ((loop && loop.owner !== id) || typeof start !== 'number' || typeof end !== 'number'
        || !Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(video.duration)
        || start < 0 || end > video.duration || end - start < 0.1) return false;
      clearPendingSeek();
      pendingSeek = true;
      seekResetTimer = window.setTimeout(clearPendingSeek, 250);
      if (!command({ type: 'seek', seconds: start })) {
        clearPendingSeek();
        return false;
      }
      loop = { owner: id, start, end };
      publishExtras();
      if (!frame) tick();
      return true;
    },
    clearLoop(id: string) {
      if (loop && loop.owner !== id) return false;
      stop();
      return true;
    },
    remove(id: string) {
      if (loop?.owner === id) stop();
      markers.delete(id);
      buttons.delete(id);
      publishExtras();
    },
    destroy() {
      stop();
      abort.abort();
      markers.clear();
      buttons.clear();
      publishExtras();
    },
  };
}
