import type { CSSProperties, DOMAttributes } from 'preact';
import { createPortal } from 'preact/compat';
import { useSignal, useSignalEffect } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { liveCopy } from '../i18n/liveCopy';
import { messages } from '../i18n/messages';
import { useSystemLocale } from '../i18n/systemLocale';
import { createLiveVideoStore } from '../player/liveVideoStore';
import { clampPan, PLAYBACK_RATES, ZERO_PAN, type LiveMediaAction, type PanOffset, type PlayerPreferences } from '../player/playerState';
import { LiveGlass } from './LiveGlass';
import { LiveIcon } from './LiveIcon';
import {
  isCurrentNativeReview, isPlaybackLocked, markerTime, NATIVE_MARKER_SELECTOR, nativeStartState, nativeTaskMarker,
  nativeWatchedFraction, readClipShareUrl, resolveClipEventTime, resolveTimelineMarker, runNativePlayback,
  seekNativeVideo, siteDialogIsOpen, siteModalIsOpen, startNativePlayback,
  type NativeReview, type PluginPlayerCommand,
} from './nativeReview';
import { getReviewShortcut } from './shortcuts';
import type { LiveState } from './useLiveState';
import { useWebmClipTimestamp } from './webmClipDate';
import styles from './portal.module.css';
import live from './live.module.css';

function videoTime(seconds: number) {
  const whole = Math.floor(Math.max(0, seconds));
  const minutes = Math.floor(whole / 60);
  return String(minutes).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
}

function hoverVideoTime(seconds: number) {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const whole = Math.floor(safe);
  const centis = Math.floor((safe - whole) * 100);
  return videoTime(whole) + '.' + String(centis).padStart(2, '0');
}

type PlayerPopup = 'volume' | 'speed';

function nextQuickSpeed(current: number): number {
  return PLAYBACK_RATES.find(rate => rate > current) ?? PLAYBACK_RATES[0]!;
}

const playLockClass = 'vjs-play-locked';
const mediaStateSelectors = `.vjs-watched-progress, ${NATIVE_MARKER_SELECTOR}, .vjs-start-message, .${playLockClass}`;

const currentControls = (review: NativeReview) => ({
  marker: markerTime(review),
  watched: nativeWatchedFraction(review),
  playLocked: isPlaybackLocked(review),
  starting: nativeStartState(review),
});

interface DiscretePlayback {
  duration: number;
  paused: boolean;
  ended: boolean;
  playbackRate: number;
  volume: number;
  muted: boolean;
}

function pickDiscretePlayback(state: ReturnType<typeof createLiveVideoStore>['state']): DiscretePlayback {
  return {
    duration: state.duration,
    paused: state.paused,
    ended: state.ended,
    playbackRate: state.playbackRate,
    volume: state.volume,
    muted: state.muted,
  };
}

function sameDiscretePlayback(a: DiscretePlayback, b: DiscretePlayback) {
  return a.duration === b.duration && a.paused === b.paused && a.ended === b.ended
    && a.playbackRate === b.playbackRate && a.volume === b.volume && a.muted === b.muted;
}

export function LiveMediaTools({ pluginExtras, review, liveState, triggerOverlay, modalOpen, onBindCommand, onBindUiState }: {
  liveState: LiveState;
  review: NativeReview;
  triggerOverlay?: HTMLElement;
  modalOpen: () => boolean;
  pluginExtras?: import('@preact/signals').Signal<import('./plugins/pluginPlayer').PlayerExtras | undefined>;
  onBindCommand?: (runner: ((command: PluginPlayerCommand) => boolean) | undefined) => void;
  onBindUiState?: (getter: (() => { zoom: 1 | 2; fullscreen: boolean }) | undefined) => void;
}) {
  const { video, frame } = review;
  const locale = useSystemLocale();
  const t = messages[locale];
  const { state, mutate, theme } = liveState;
  const [player] = useState(createLiveVideoStore);
  const [playback, setPlayback] = useState(() => pickDiscretePlayback(player.state));
  const webmMeta = useWebmClipTimestamp(video);
  const currentTimeSignal = useSignal(player.state.currentTime);
  const durationSignal = useSignal(player.state.duration);
  const watchedSignal = useSignal<number | undefined>(undefined);
  const readySignal = useSignal(false);
  const [controls, setControls] = useState(() => currentControls(review));
  const [failed, setFailed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [popup, setPopup] = useState<{ kind: PlayerPopup; touch?: boolean }>();
  const volumeOpen = popup?.kind === 'volume';
  const speedOpen = popup?.kind === 'speed';
  const [hoverPreview, setHoverPreview] = useState<{ leftPx: number; arrowPx: number; text: string } | null>(null);
  const [osdText, setOsdText] = useState<string>();
  const osdTimerRef = useRef<number | undefined>(undefined);
  const soundRef = useRef<HTMLDivElement>(null);
  const speedRef = useRef<HTMLDivElement>(null);
  const popupRef = speedOpen ? speedRef : soundRef;
  const watchedRef = useRef<HTMLSpanElement>(null);
  const playedRef = useRef<HTMLSpanElement>(null);
  const thumbRef = useRef<HTMLSpanElement>(null);
  const seekInputRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const triggerBadgeRef = useRef<HTMLDivElement>(null);
  const clipTriggerRef = useRef<number | undefined>(undefined);
  const hoveringTriggerRef = useRef(false);
  const preferenceRef = useRef<PlayerPreferences | undefined>(undefined);
  const [pendingSaves, setPendingSaves] = useState(0);
  const panRef = useRef<PanOffset>(ZERO_PAN);
  const [zoomLevel, setZoomLevel] = useState<1 | 2>(() => state?.settings.player.zoom ?? 1);
  const uiStateRef = useRef<{ zoom: 1 | 2; fullscreen: boolean }>({ zoom: zoomLevel, fullscreen });
  uiStateRef.current = { zoom: zoomLevel, fullscreen };
  useLayoutEffect(() => {
    if (!onBindUiState) return;
    onBindUiState(() => uiStateRef.current);
    return () => onBindUiState(undefined);
  }, [onBindUiState]);
  const keyboardAction = useRef<(event: KeyboardEvent, pointerFocus: boolean) => void>(() => {});
  const runRef = useRef<(action: LiveMediaAction) => boolean>(() => false);
  const original = useRef({
    scale: video.style.scale,
    translate: video.style.translate,
    fit: video.style.objectFit,
    cursor: video.style.cursor,
    controls: video.controls,
  });
  const preferences = state?.settings.player;
  const ready = preferences !== undefined && !failed;

  useEffect(() => () => {
    window.clearTimeout(osdTimerRef.current);
    player.destroy();
  }, [player]);

  function showOsd(text: string, durationMs = 900) {
    setOsdText(text);
    window.clearTimeout(osdTimerRef.current);
    osdTimerRef.current = window.setTimeout(() => setOsdText(undefined), durationMs);
  }

  async function shareClip() {
    if (!isCurrentNativeReview(review)) return;
    const url = readClipShareUrl(video.ownerDocument, nativeTaskMarker(review));
    if (!url) return showOsd(liveCopy[locale].shareUnavailable, 2500);
    try {
      await navigator.clipboard.writeText(url);
      showOsd(t.shareCopied, 1600);
    } catch {
      showOsd(t.shareCopyFailed, 2500);
    }
  }

  useLayoutEffect(() => {
    const onError = () => setFailed(video.error !== null);
    const onFullscreen = () => setFullscreen(document.fullscreenElement === frame);
    const syncSavedRate = () => {
      const rate = preferenceRef.current?.rate;
      if (rate !== undefined && video.playbackRate !== rate) {
        video.defaultPlaybackRate = rate;
        player.setPlaybackRate(rate);
      }
    };
    const refreshControls = () => setControls((previous) => {
      const next = currentControls(review);
      return previous.marker === next.marker && Object.is(previous.watched, next.watched)
        && previous.playLocked === next.playLocked && previous.starting === next.starting
        ? previous : next;
    });
    const syncPlayer = () => {
      const next = player.state;
      currentTimeSignal.value = next.currentTime;
      durationSignal.value = next.duration;
      const discrete = pickDiscretePlayback(next);
      setPlayback((previous) => sameDiscretePlayback(previous, discrete) ? previous : discrete);
    };
    const unsubscribe = player.subscribe(syncPlayer);
    const detach = player.attach({ media: video, container: frame });
    syncPlayer();
    const observer = new MutationObserver((records) => {
      const controlsChanged = records.some(({ target, type, addedNodes, removedNodes, attributeName, oldValue }) => {
        if (target instanceof Element && target.closest('.vjs-start-message')) return true;
        if (type === 'childList') {
          const nodes = [...addedNodes, ...removedNodes];
          return nodes.some((node) => node instanceof Element
            && (node.matches(mediaStateSelectors) || node.querySelector(mediaStateSelectors)));
        }
        return target instanceof Element && (target.matches(mediaStateSelectors + ', .video-js')
          || (attributeName === 'class' && oldValue?.split(/\s+/).includes(playLockClass)));
      });
      if (controlsChanged) refreshControls();
    });
    // Observe the site player, excluding the extension's shadow tree.
    observer.observe(frame, {
      subtree: true, childList: true, attributes: true, attributeOldValue: true,
      attributeFilter: ['style', 'hidden', 'class', 'aria-hidden', 'aria-disabled', 'disabled', 'inert'],
    });
    video.addEventListener('loadedmetadata', refreshControls);
    video.addEventListener('loadedmetadata', syncSavedRate);
    video.addEventListener('durationchange', refreshControls);
    video.addEventListener('error', onError);
    video.addEventListener('loadstart', onError);
    video.addEventListener('loadedmetadata', onError);
    document.addEventListener('fullscreenchange', onFullscreen);
    const onVerdictClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('#backbutton')) {
        queueMicrotask(refreshControls);
      }
    };
    review.verdictColumn.addEventListener('change', refreshControls);
    review.verdictColumn.addEventListener('click', onVerdictClick);
    onError();
    return () => {
      observer.disconnect();
      unsubscribe();
      detach();
      video.removeAttribute('data-vacnet-manual-seek');
      video.removeEventListener('loadedmetadata', refreshControls);
      video.removeEventListener('loadedmetadata', syncSavedRate);
      video.removeEventListener('durationchange', refreshControls);
      video.removeEventListener('error', onError);
      video.removeEventListener('loadstart', onError);
      video.removeEventListener('loadedmetadata', onError);
      document.removeEventListener('fullscreenchange', onFullscreen);
      review.verdictColumn.removeEventListener('change', refreshControls);
      review.verdictColumn.removeEventListener('click', onVerdictClick);
      video.style.scale = original.current.scale;
      video.style.translate = original.current.translate;
      video.style.objectFit = original.current.fit;
    };
  }, [player, review, video, frame, currentTimeSignal, durationSignal]);

  const rawClipTrigger = resolveClipEventTime(review, undefined, webmMeta.eventTime);
  const clipTriggerTime = playback.duration > 0 && rawClipTrigger !== undefined
    ? Math.max(0, Math.min(rawClipTrigger, playback.duration))
    : undefined;
  clipTriggerRef.current = clipTriggerTime;

  const syncTriggerBadgeDom = () => {
    const badge = triggerBadgeRef.current;
    if (!badge) return;
    const trigger = clipTriggerRef.current;
    const dur = durationSignal.value;
    if (!readySignal.value || trigger === undefined || !(dur > 0)) {
      badge.removeAttribute('data-active');
      return;
    }
    const time = currentTimeSignal.value;
    const rate = Math.max(1, video.playbackRate || 1);
    const pre = 0.25 * Math.min(2, rate);
    const post = Math.max(1.0, 0.75 * rate);
    const active = hoveringTriggerRef.current || (time >= trigger - pre && time <= trigger + post);
    if (active) badge.setAttribute('data-active', 'true');
    else badge.removeAttribute('data-active');
  };

  const syncTimelineDom = () => {
    if (!readySignal.value) return;
    const time = currentTimeSignal.value;
    const dur = durationSignal.value;
    const max = dur || 1;
    const played = Math.min(100, (time / max) * 100);
    const watched = watchedSignal.value === undefined ? played : watchedSignal.value * 100;
    if (watchedRef.current) watchedRef.current.style.width = watched + '%';
    if (playedRef.current) playedRef.current.style.width = played + '%';
    if (thumbRef.current) thumbRef.current.style.left = played + '%';
    if (seekInputRef.current) {
      seekInputRef.current.valueAsNumber = Math.min(time, max);
      seekInputRef.current.setAttribute('aria-valuetext', videoTime(time) + ' / ' + videoTime(dur));
    }
    const textNode = timeRef.current?.firstChild;
    if (textNode instanceof Text) textNode.data = videoTime(time) + ' ';
    syncTriggerBadgeDom();
  };

  useLayoutEffect(() => {
    syncTriggerBadgeDom();
  }, [clipTriggerTime, ready, locale]);

  useLayoutEffect(() => {
    readySignal.value = ready;
    watchedSignal.value = controls.watched;
    syncTimelineDom();
    frame.toggleAttribute('data-vacnet-player', ready);
    if (ready) video.controls = false;
    else video.controls = original.current.controls || (failed && !frame.querySelector('.vjs-control-bar'));
    return () => {
      frame.removeAttribute('data-vacnet-player');
      video.controls = original.current.controls;
    };
  }, [ready, failed, frame, video, controls.watched, readySignal, watchedSignal]);

  useSignalEffect(syncTimelineDom);

  function applyPreferences(patch: Partial<PlayerPreferences>) {
    if (patch.rate !== undefined) {
      video.defaultPlaybackRate = patch.rate;
      player.setPlaybackRate(patch.rate);
    }
    if (patch.volume !== undefined) video.volume = patch.volume;
    if (patch.muted !== undefined) video.muted = patch.muted;
    if (patch.zoom !== undefined) {
      video.style.scale = patch.zoom === 2 ? '2' : original.current.scale;
      if (patch.zoom !== 2) {
        panRef.current = ZERO_PAN;
        video.style.translate = original.current.translate;
      }
    }
    if (patch.fit !== undefined) video.style.objectFit = patch.fit === 'contain' ? original.current.fit : patch.fit;
  }

  useLayoutEffect(() => {
    // Older storage notifications can arrive between rapid shortcut presses.
    // Keep the locally applied preferences until the last write completes.
    if (!preferences || pendingSaves > 0) return;
    const previous = preferenceRef.current;
    applyPreferences({
      rate: previous?.rate !== preferences.rate ? preferences.rate : undefined,
      volume: previous?.volume !== preferences.volume ? preferences.volume : undefined,
      muted: previous?.muted !== preferences.muted ? preferences.muted : undefined,
      zoom: previous?.zoom !== preferences.zoom ? preferences.zoom : undefined,
      fit: previous?.fit !== preferences.fit ? preferences.fit : undefined,
    });
    if (previous?.zoom !== preferences.zoom) setZoomLevel(preferences.zoom);
    preferenceRef.current = preferences;
  }, [pendingSaves, preferences?.rate, preferences?.volume, preferences?.muted, preferences?.zoom, preferences?.fit]);

  useLayoutEffect(() => {
    video.style.cursor = ready && zoomLevel === 2 ? 'grab' : original.current.cursor;
    return () => {
      video.style.cursor = original.current.cursor;
    };
  }, [ready, zoomLevel, video]);

  useEffect(() => {
    if (!ready) return;
    const isIgnoredSurface = (event: Event) => event.composedPath().some((node) => node instanceof Element
      && node.matches('vacnet-live-player, .vjs-start-message button, button, input, select, details, summary, a'));
    let origin: { x: number; y: number; pan: PanOffset; moved: boolean } | null = null;
    let suppressClickUntil = 0;
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || preferenceRef.current?.zoom !== 2 || siteDialogIsOpen(review) || isIgnoredSurface(event)) return;
      suppressClickUntil = 0;
      origin = { x: event.clientX, y: event.clientY, pan: panRef.current, moved: false };
      video.style.cursor = 'grabbing';
    };
    const onMove = (event: PointerEvent) => {
      if (!origin) return;
      const dx = event.clientX - origin.x;
      const dy = event.clientY - origin.y;
      if (!origin.moved && Math.hypot(dx, dy) > 4) origin.moved = true;
      if (!origin.moved) return;
      suppressClickUntil = performance.now() + 500;
      const box = frame.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const next = clampPan({
        x: origin.pan.x + (dx / box.width) * 100 / 2,
        y: origin.pan.y + (dy / box.height) * 100 / 2,
      }, 2);
      panRef.current = next;
      video.style.translate = `${next.x}% ${next.y}%`;
    };
    const onUp = () => {
      if (!origin) return;
      const dragged = origin.moved;
      origin = null;
      video.style.cursor = preferenceRef.current?.zoom === 2 ? 'grab' : original.current.cursor;
      if (dragged) suppressClickUntil = performance.now() + 500;
    };
    const onClickCapture = (event: MouseEvent) => {
      if (performance.now() >= suppressClickUntil) return;
      suppressClickUntil = 0;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onSurfaceClick = (event: MouseEvent) => {
      if (performance.now() < suppressClickUntil) {
        suppressClickUntil = 0;
        return;
      }
      if (event.button !== 0 || event.defaultPrevented || isIgnoredSurface(event) || siteModalIsOpen(review)) return;
      runRef.current('toggle-playback');
    };
    const onSurfaceDblClick = (event: MouseEvent) => {
      if (performance.now() < suppressClickUntil || event.defaultPrevented || isIgnoredSurface(event) || siteModalIsOpen(review)) return;
      event.preventDefault();
      runRef.current('fullscreen');
    };
    frame.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    frame.addEventListener('click', onClickCapture, true);
    frame.addEventListener('click', onSurfaceClick);
    frame.addEventListener('dblclick', onSurfaceDblClick);
    return () => {
      frame.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      frame.removeEventListener('click', onClickCapture, true);
      frame.removeEventListener('click', onSurfaceClick);
      frame.removeEventListener('dblclick', onSurfaceDblClick);
    };
  }, [ready, frame, video, review]);

  useEffect(() => {
    if (!popup) return;
    const dismiss = (event: PointerEvent) => {
      if (popupRef.current && !event.composedPath().includes(popupRef.current)) setPopup(undefined);
    };
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [popup, popupRef]);

  function popupHandlers(kind: PlayerPopup): DOMAttributes<HTMLDivElement> {
    const close = () => setPopup(current => current?.kind === kind ? undefined : current);
    return {
      onPointerEnter(event) {
        if (event.pointerType === 'mouse' && !popup?.touch) setPopup({ kind });
      },
      onPointerLeave(event) {
        if (event.pointerType === 'mouse' && !popup?.touch && !event.currentTarget.querySelector(':focus-visible')) close();
      },
      onFocusIn(event) {
        if (event.target instanceof Element && event.target.matches(':focus-visible')) setPopup({ kind });
      },
      onFocusOut(event) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) close();
      },
    };
  }

  useLayoutEffect(() => {
    if (!speedOpen) return;
    const selected = speedRef.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    const list = selected?.parentElement;
    if (selected && list) list.scrollTop = selected.offsetTop - (list.clientHeight - selected.offsetHeight) / 2;
  }, [speedOpen, playback.playbackRate]);

  function focusSpeed() {
    setPopup({ kind: 'speed' });
    requestAnimationFrame(() => speedRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus());
  }

  function save(patch: Partial<PlayerPreferences>) {
    const current = preferenceRef.current;
    if (!current || !isCurrentNativeReview(review)) return;
    preferenceRef.current = { ...current, ...patch };
    if (patch.zoom !== undefined) setZoomLevel(patch.zoom);
    applyPreferences(patch);
    setPendingSaves(count => count + 1);
    void mutate({ type: 'update-settings', patch: { player: patch } })
      .finally(() => setPendingSaves(count => count - 1));
  }

  const effectiveMarkerRef = useRef<number | undefined>(undefined);
  effectiveMarkerRef.current = controls.marker ?? resolveTimelineMarker(review, webmMeta.eventTime);

  function run(action: LiveMediaAction) {
    if (!isCurrentNativeReview(review)) return false;
    if (action === 'toggle-playback' && startNativePlayback(review)) return true;
    if (action === 'next-marker') {
      const pluginMarkers = pluginExtras?.peek()?.markers ?? [];
      if (pluginMarkers.length > 0 && ready && preferenceRef.current) {
        const candidates: number[] = [];
        const baseMarker = effectiveMarkerRef.current;
        if (baseMarker !== undefined && Number.isFinite(baseMarker)) candidates.push(baseMarker);
        for (const marker of pluginMarkers) {
          if (Number.isFinite(marker.time) && !candidates.some((time) => Math.abs(time - marker.time) < 0.05)) {
            candidates.push(marker.time);
          }
        }
        candidates.sort((a, b) => a - b);
        if (candidates.length > 0) {
          const target = candidates.find((time) => time > video.currentTime + 0.15) ?? candidates[0]!;
          return seekNativeVideo(review, player, target) !== undefined;
        }
      }
    }
    const prefs = preferenceRef.current;
    return ready && prefs
      ? runNativePlayback(review, player, action, prefs, save, () => setFailed(true), effectiveMarkerRef.current)
      : false;
  }
  runRef.current = run;

  useLayoutEffect(() => {
    if (!onBindCommand) return;
    const runner = (command: PluginPlayerCommand) => {
      if (!isCurrentNativeReview(review)) return false;
      switch (command.type) {
        case 'seek':
          return Number.isFinite(command.seconds) && seekNativeVideo(review, player, command.seconds) !== undefined;
        case 'set-speed':
          if (!PLAYBACK_RATES.includes(command.rate) || !preferenceRef.current) return false;
          save({ rate: command.rate });
          return true;
        case 'toggle-playback':
        case 'restart':
          return runRef.current(command.type);
        case 'toggle-zoom': {
          const ok = runRef.current('zoom');
          if (ok) showOsd(`${preferenceRef.current?.zoom ?? 1}×`);
          return ok;
        }
        case 'jump-to-event':
          return runRef.current('next-marker');
        case 'change-speed': {
          const action = command.direction > 0 ? 'faster' : 'slower';
          const ok = runRef.current(action);
          if (ok) showOsd(`${preferenceRef.current?.rate ?? video.playbackRate}×`);
          return ok;
        }
        case 'step':
          return runRef.current(command.direction > 0 ? 'next-frame' : 'previous-frame');
      }
    };
    onBindCommand(runner);
    return () => onBindCommand(undefined);
  }, [onBindCommand, video]);

  keyboardAction.current = (event, pointerFocus) => {
    if (popup && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (popupRef.current?.matches(':focus-within')) popupRef.current.querySelector('button')?.focus();
      setPopup(undefined);
      return;
    }
    if (modalOpen()) return;
    const shortcut = getReviewShortcut(event, pluginExtras?.peek()?.hotkeys, {
      playing: !video.paused && !video.ended, pointerFocus,
    });
    if (typeof shortcut !== 'string' || shortcut === 'confirm' || shortcut === 'select-unclear') return;
    if (siteModalIsOpen(review)) return;
    const pointerSpace = pointerFocus && event.key === ' ' && shortcut === 'toggle-playback';
    // A playback lock must not redirect Space to the previously clicked button.
    if (!run(shortcut) && !(pointerSpace && ready)) return;
    event.preventDefault();
    event.stopPropagation();
    if (shortcut === 'faster' || shortcut === 'slower') showOsd(`${preferenceRef.current?.rate ?? video.playbackRate}×`);
    else if (shortcut === 'zoom') showOsd(`${preferenceRef.current?.zoom ?? 1}×`);
    else if (shortcut === 'toggle-mute') showOsd((preferenceRef.current?.muted ?? video.muted) ? t.mute : t.unmute);
  };
  useEffect(() => {
    // Keep Space available for keyboard navigation when a user tabs to a control.
    let pointerFocus = false;
    let spaceHandled = false;
    const onPointer = () => { pointerFocus = true; };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Tab') pointerFocus = false;
      if (event.key === ' ' && event.repeat && spaceHandled) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const prevented = event.defaultPrevented;
      keyboardAction.current(event, pointerFocus);
      if (event.key === ' ') spaceHandled = !prevented && event.defaultPrevented;
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, []);

  if (!ready) return null;
  const copy = liveCopy[locale];
  const { duration, paused, ended, playbackRate, volume, muted } = playback;
  const level = muted ? 0 : volume;
  const volumeText = Math.round(level * 100) + '%';
  const playing = !paused && !ended;
  const max = duration || 1;
  const seekDisabled = duration <= 0;
  const displayMarker = duration > 0 ? effectiveMarkerRef.current : undefined;
  return <>
    {triggerOverlay && clipTriggerTime !== undefined && createPortal(
      <div ref={triggerBadgeRef} className={live.triggerBadge} lang={locale}>
        <LiveIcon name="warning" />
        <span>{copy.vacnetTrigger}</span>
      </div>,
      triggerOverlay,
    )}
    {osdText && <div className={live.osdToast} {...theme.attributes} role="status" aria-live="polite">{osdText}</div>}
    <div className={styles.portal + ' ' + live.media} lang={locale} {...theme.attributes}
      aria-label={t.playback} data-playing={playing}>
    {theme.isGlass && <LiveGlass rail />}
    <button type="button" className={live.iconButton + ' ' + live.playButton} disabled={controls.playLocked || controls.starting === 'blocked'} onClick={() => run('toggle-playback')}
      title={playing ? t.pause : t.play} aria-label={playing ? t.pause : t.play}><LiveIcon name={playing ? 'pause' : 'play'} /></button>
    <div className={live.timeline}
      onPointerMove={(event) => {
        if (seekDisabled || duration <= 0) {
          hoveringTriggerRef.current = false;
          syncTriggerBadgeDom();
          setHoverPreview(null);
          return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        if (!rect.width) return;
        const railInset = 6;
        const railWidth = Math.max(1, rect.width - railInset * 2);
        const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left - railInset) / railWidth));
        const pointerX = railInset + ratio * railWidth;
        const halfTooltip = Math.min(30, rect.width / 2);
        const leftPx = Math.min(Math.max(halfTooltip, pointerX), Math.max(halfTooltip, rect.width - halfTooltip));
        if (clipTriggerRef.current !== undefined) {
          const markerX = railInset + (clipTriggerRef.current / duration) * railWidth;
          hoveringTriggerRef.current = Math.abs(pointerX - markerX) <= 10;
        } else {
          hoveringTriggerRef.current = false;
        }
        const timeAtPointer = ratio * duration;
        let previewText = hoverVideoTime(timeAtPointer);
        const pluginMarkers = pluginExtras?.peek()?.markers ?? [];
        for (const marker of pluginMarkers) {
          if (!marker.label || marker.time > duration) continue;
          const pmX = railInset + (marker.time / duration) * railWidth;
          if (Math.abs(pointerX - pmX) <= 10) {
            previewText = `${previewText} · ${marker.label}`;
            break;
          }
        }
        syncTriggerBadgeDom();
        setHoverPreview({ leftPx, arrowPx: pointerX - leftPx, text: previewText });
      }}
      onPointerLeave={() => {
        hoveringTriggerRef.current = false;
        syncTriggerBadgeDom();
        setHoverPreview(null);
      }}
      onPointerCancel={() => {
        hoveringTriggerRef.current = false;
        syncTriggerBadgeDom();
        setHoverPreview(null);
      }}>
      {hoverPreview && !seekDisabled && (
        <span className={live.seekTooltip}
          style={{ left: `${hoverPreview.leftPx}px`, '--arrow-x': `${hoverPreview.arrowPx}px` } as unknown as CSSProperties}
          aria-hidden="true">
          {hoverPreview.text}
        </span>
      )}
      <div className={live.rail} aria-hidden="true">
        <span ref={watchedRef} className={live.watched} />
        <span ref={playedRef} className={live.played} />
        {pluginExtras?.value?.loop && duration > 0 && (
          <span
            className={live.pluginLoopRange}
            style={{
              left: `${Math.max(0, Math.min(100, pluginExtras.value.loop.start / max * 100))}%`,
              width: `${Math.max(0, Math.min(100, (pluginExtras.value.loop.end - pluginExtras.value.loop.start) / max * 100))}%`,
            }}
          />
        )}
        {displayMarker !== undefined && <span className={live.marker} style={{ left: displayMarker / max * 100 + '%' }} />}
        <span ref={thumbRef} className={live.thumb} />
      </div>
      {!seekDisabled && Boolean(pluginExtras?.value?.markers.length) && (
        <div className={live.pluginMarkerLayer}>
          {pluginExtras?.value?.markers.filter(marker => marker.time <= max).map((marker, index) => (
            <button
              key={`${marker.pluginId}:${index}:${marker.time}`}
              type="button"
              className={live.pluginMarker}
              data-color={marker.color ?? 'accent'}
              style={{ left: marker.time / max * 100 + '%' }}
              title={marker.label ? `${hoverVideoTime(marker.time)} · ${marker.label}` : hoverVideoTime(marker.time)}
              aria-label={marker.label ? `${hoverVideoTime(marker.time)} · ${marker.label}` : hoverVideoTime(marker.time)}
              onClick={(event) => {
                event.stopPropagation();
                if (!isCurrentNativeReview(review)) return;
                seekNativeVideo(review, player, marker.time);
                if (event.detail > 0) seekInputRef.current?.focus({ preventScroll: true });
              }}
            />
          ))}
        </div>
      )}
      <input ref={seekInputRef} type="range" data-player-range="" min="0" max={max} step="any"
        disabled={seekDisabled} aria-label={t.seek}
        onInput={(event) => {
          if (!isCurrentNativeReview(review)) return;
          const input = event.currentTarget;
          const next = seekNativeVideo(review, player, input.valueAsNumber);
          input.valueAsNumber = next ?? Math.min(video.currentTime, max);
        }} />
    </div>
    {Boolean(pluginExtras?.value?.buttons.length) && <div className={live.pluginMediaButtons}>
      {pluginExtras?.value?.buttons.map(({ pluginId, name, key, label, active, title }) =>
        <button type="button" aria-pressed={active !== undefined ? active : undefined}
          title={title ?? (name + ' · ' + label)} key={pluginId + ':' + key}
          onClick={() => pluginExtras.value?.click(pluginId, key)}>{label}</button>)}
    </div>}
    <span ref={timeRef} className={live.time}>{'00:00 '}<span>/ {videoTime(duration)}</span></span>
    <div className={live.mediaControl} ref={soundRef} {...popupHandlers('volume')}>
      <button type="button" className={live.iconButton} aria-label={muted ? t.unmute : t.mute}
        aria-expanded={volumeOpen} onClick={(event) => {
          if (event instanceof PointerEvent && event.pointerType === 'touch') setPopup(volumeOpen ? undefined : { kind: 'volume', touch: true });
          else run('toggle-mute');
        }}><LiveIcon name={muted ? 'mute' : 'volume'} /></button>
      {volumeOpen && <div className={live.mediaPopover + ' ' + live.volumePopover}>
        {theme.isGlass && <LiveGlass radius={12} />}
        <span aria-hidden="true">{volumeText}</span>
        <input type="range" data-player-range="" aria-label={t.volume} aria-orientation="vertical" aria-valuetext={volumeText}
          min="0" max="1" step="0.05" value={level}
          style={{ '--volume': String(level) } as unknown as CSSProperties}
          onInput={(event) => {
            if (!isCurrentNativeReview(review)) return;
            const next = event.currentTarget.valueAsNumber;
            if (next > 0) video.volume = next;
            video.muted = next === 0;
          }}
          // Preact compat maps onChange to input. Persist only the native change on release.
          onChangeCapture={(event) => {
            const next = event.currentTarget.valueAsNumber;
            save(next === 0 ? { muted: true, volume: preferences.volume } : { volume: next, muted: false });
          }} />
      </div>}
    </div>
    <div className={live.mediaControl} ref={speedRef} {...popupHandlers('speed')}>
      <button type="button" className={live.iconButton + ' ' + live.speedButton}
        data-accelerated={playbackRate !== 1 ? 'true' : undefined}
        aria-label={t.speed + ': ' + playbackRate + '×'} aria-haspopup="menu" aria-expanded={speedOpen}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          focusSpeed();
        }}
        onClick={(event) => {
          if (event.detail === 0) focusSpeed();
          else if (event instanceof PointerEvent && event.pointerType === 'touch') setPopup(speedOpen ? undefined : { kind: 'speed', touch: true });
          else save({ rate: nextQuickSpeed(preferenceRef.current?.rate ?? playbackRate) });
        }}>{playbackRate}×</button>
      {speedOpen && <div className={live.mediaPopover + ' ' + live.speedPopover}>
        {theme.isGlass && <LiveGlass radius={12} />}
        <div className={live.speedList} role="menu" aria-label={t.speed}
          onKeyDown={(event) => {
            const items = Array.from(event.currentTarget.querySelectorAll('button'));
            const index = items.indexOf(event.target as HTMLButtonElement);
            let next: number;
            switch (event.key) {
              case 'ArrowDown': next = (index + 1) % items.length; break;
              case 'ArrowUp': next = (index + items.length - 1) % items.length; break;
              case 'Home': next = 0; break;
              case 'End': next = items.length - 1; break;
              default: return;
            }
            event.preventDefault();
            items[next]?.focus();
          }}>
          {PLAYBACK_RATES.map(rate => (
            <button type="button" key={rate} role="menuitemradio" aria-checked={rate === playbackRate}
              tabIndex={-1} onClick={() => {
                save({ rate });
                speedRef.current?.querySelector('button')?.focus({ preventScroll: true });
                setPopup(undefined);
              }}>
              {rate === playbackRate && <LiveIcon name="check" />}
              {rate}×
            </button>
          ))}
        </div>
      </div>}
    </div>
    <button type="button" className={live.iconButton} onClick={shareClip}
      aria-label={t.share} title={t.share}><LiveIcon name="share" /></button>
    <button type="button" className={live.iconButton} disabled={!ready} onClick={() => run('fullscreen')}
      aria-label={fullscreen ? t.exitFullscreen : t.fullscreen} title={fullscreen ? t.exitFullscreen : t.fullscreen}>
      <LiveIcon name={fullscreen ? 'exitFullscreen' : 'fullscreen'} />
    </button>
    </div>
  </>;
}
