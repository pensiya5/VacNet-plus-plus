import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { messages, type Locale } from '../../src/i18n/messages';
import styles from './player.module.css';
import { clampPan, DEFAULT_PLAYER_PREFERENCES, PLAYBACK_RATES, stepFrame, ZERO_PAN, type PanOffset, type PlayerPreferences } from '../../src/player/playerState';

type PlayerAction = 'toggle-playback' | 'previous-frame' | 'next-frame' | 'zoom' | 'fullscreen';

interface VideoPlayerProps {
  src: string;
  mediaKey?: string;
  locale?: Locale;
  resumeAt?: number;
  markers?: number[];
  preferences?: PlayerPreferences;
  onActiveTime?(seconds: number): void;
  onPositionChange?(seconds: number, force: boolean): void;
  onPreferencesChange?(patch: Partial<PlayerPreferences>): void;
}

export function VideoPlayer({
  src, mediaKey, locale = 'en', resumeAt = 0, markers = [], onActiveTime,
  preferences, onPreferencesChange, onPositionChange,
}: VideoPlayerProps) {
  const t = messages[locale];
  const playerRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const reportActiveTime = useRef(onActiveTime);
  const reportPosition = useRef(onPositionChange);
  const resetActiveClock = useRef<() => void>(() => {});
  const resumeAtRef = useRef(resumeAt);
  reportActiveTime.current = onActiveTime;
  reportPosition.current = onPositionChange;
  resumeAtRef.current = resumeAt;
  const [currentPrefs, setCurrentPrefs] = useState(preferences ?? DEFAULT_PLAYER_PREFERENCES);
  const { rate, volume, muted, zoom, fit } = currentPrefs;
  const prefsRef = useRef(currentPrefs);
  const volumePreview = useRef<number | undefined>(undefined);
  const playbackRequest = useRef(0);
  const [fallback, setFallback] = useState(false);
  const [attempt, retryPlayback] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [pan, setPan] = useState<PanOffset>(ZERO_PAN);
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef<{ x: number; y: number; pan: PanOffset; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  function applyPreferences(next: PlayerPreferences) {
    prefsRef.current = next;
    setCurrentPrefs(next);
    if (next.zoom === 1) setPan(ZERO_PAN);
    const video = videoRef.current;
    if (!video) return;
    if (video.volume !== next.volume) video.volume = next.volume;
    if (video.muted !== next.muted) video.muted = next.muted;
    if (video.playbackRate !== next.rate) video.playbackRate = next.rate;
    if (video.defaultPlaybackRate !== next.rate) video.defaultPlaybackRate = next.rate;
  }

  function changePreferences(patch: Partial<PlayerPreferences>, persist = true) {
    const next = { ...prefsRef.current, ...patch };
    applyPreferences(next);
    if (persist) onPreferencesChange?.(patch);
  }

  useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = prefsRef.current.volume;
    video.muted = prefsRef.current.muted;
    video.playbackRate = prefsRef.current.rate;
    video.defaultPlaybackRate = prefsRef.current.rate;
    let activeSince: number | null = null;
    resetActiveClock.current = () => { activeSince = null; };

    const trackActiveTime = () => {
      if (activeSince === null) return;
      const now = performance.now();
      const seconds = (now - activeSince) / 1000;
      activeSince = now;
      if (seconds > 0) reportActiveTime.current?.(seconds);
    };
    const onWaiting = () => {
      trackActiveTime();
      activeSince = null;
    };

    const syncTime = () => {
      setCurrentTime(video.currentTime || 0);
      setDuration(Number.isFinite(video.duration) ? video.duration : 0);
    };
    const onTimeUpdate = () => {
      syncTime();
      if (!video.paused && !video.seeking) trackActiveTime();
      if (!video.paused && !video.seeking) reportPosition.current?.(video.currentTime, false);
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => {
      onWaiting();
      setPlaying(false);
      if (video.readyState >= HTMLMediaElement.HAVE_METADATA && !video.ended) reportPosition.current?.(video.currentTime, true);
    };
    const onPlaying = () => {
      if (video.paused || video.ended || video.seeking) return;
      setPlaying(true);
      activeSince ??= performance.now();
    };
    const onCanPlay = () => {
      if (!video.paused && !video.ended && !video.seeking) setPlaying(true);
    };
    const onSeeked = () => {
      if (video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) onPlaying();
      reportPosition.current?.(video.currentTime, true);
    };
    const onError = () => {
      if (!video.error) return;
      onPause();
      setFallback(true);
      video.controls = true;
    };
    const onVolumeChange = () => {
      if (video.volume === prefsRef.current.volume && video.muted === prefsRef.current.muted) return;
      const patch = { volume: video.volume, muted: video.muted };
      const next = { ...prefsRef.current, ...patch };
      prefsRef.current = next;
      setCurrentPrefs(next);
      if (video.controls) onPreferencesChange?.(patch);
    };
    const flushPosition = () => {
      if (video.readyState >= HTMLMediaElement.HAVE_METADATA && !video.ended) {
        reportPosition.current?.(video.currentTime, true);
      }
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flushPosition(); };

    video.addEventListener('loadedmetadata', syncTime);
    video.addEventListener('durationchange', syncTime);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('ended', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('seeking', onWaiting);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('emptied', onPause);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('error', onError);
    video.addEventListener('volumechange', onVolumeChange);
    window.addEventListener('pagehide', flushPosition);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      onWaiting();
      flushPosition();
      video.removeEventListener('loadedmetadata', syncTime);
      video.removeEventListener('durationchange', syncTime);
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('ended', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('seeking', onWaiting);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('emptied', onPause);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('error', onError);
      video.removeEventListener('volumechange', onVolumeChange);
      window.removeEventListener('pagehide', flushPosition);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useLayoutEffect(() => {
    if (preferences) applyPreferences({ ...preferences, volume: volumePreview.current ?? preferences.volume });
  }, [preferences]);

  useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    setFallback(false);
    setDuration(0);
    setCurrentTime(0);
    setPlaying(false);
    setPan(ZERO_PAN);
    video.controls = false;
    resetActiveClock.current();
    if (!video.paused) video.pause();
    if (!src) {
      if (video.hasAttribute('src')) {
        video.removeAttribute('src');
        video.load();
      }
      return;
    }

    const restorePosition = () => {
      const target = resumeAtRef.current;
      if (target > 0 && Number.isFinite(video.duration) && target < video.duration - 0.15) {
        video.currentTime = target;
      }
    };
    video.addEventListener('loadedmetadata', restorePosition, { once: true });
    video.src = src;
    return () => {
      playbackRequest.current += 1;
      video.removeEventListener('loadedmetadata', restorePosition);
    };
  }, [src, mediaKey, attempt]);

  useEffect(() => {
    const onFullscreen = () => {
      const root = playerRef.current?.getRootNode();
      setFullscreen(root instanceof ShadowRoot ? root.fullscreenElement === playerRef.current
        : document.fullscreenElement === playerRef.current);
    };
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => document.removeEventListener('fullscreenchange', onFullscreen);
  }, []);

  const seek = (time: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(time) || (duration <= 0 && time !== 0)) return;
    const next = duration > 0 ? Math.min(duration, Math.max(0, time)) : 0;
    video.currentTime = next;
    setCurrentTime(next);
    reportPosition.current?.(next, true);
  };

  const formatTime = (seconds: number) => {
    const value = Math.max(0, Math.floor(seconds));
    return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
  };

  function run(action: PlayerAction): boolean {
    const video = videoRef.current;
    if (!video || !src) return false;
    switch (action) {
      case 'toggle-playback':
        if (video.paused) {
          const request = ++playbackRequest.current;
          void video.play().catch((error: unknown) => {
            if (request !== playbackRequest.current || (error instanceof DOMException && error.name === 'AbortError')) return;
            video.controls = true;
            setFallback(true);
          });
        } else {
          playbackRequest.current += 1;
          video.pause();
        }
        break;
      case 'previous-frame': seek(stepFrame(video.currentTime, -1, duration)); break;
      case 'next-frame': seek(stepFrame(video.currentTime, 1, duration)); break;
      case 'zoom': changePreferences({ zoom: zoom === 1 ? 2 : 1 }); break;
      case 'fullscreen':
        if (!playerRef.current?.requestFullscreen) return false;
        void (fullscreen ? document.exitFullscreen() : playerRef.current.requestFullscreen()).catch(() => {});
        break;
    }
    return true;
  }

  const playbackLabel = playing ? t.pause : t.play;
  const fullscreenLabel = fullscreen ? t.exitFullscreen : t.fullscreen;

  return (
    <section ref={playerRef} className={styles.player} aria-label={t.player}>
      <div className={styles.stage}>
        <video
          ref={videoRef}
          className={styles.video}
          playsInline
          preload="metadata"
          aria-label={t.video}
          onPointerDown={(event) => {
            if (zoom <= 1 || fallback || event.button !== 0) return;
            dragOrigin.current = { x: event.clientX, y: event.clientY, pan, moved: false };
            event.currentTarget.setPointerCapture?.(event.pointerId);
            setDragging(true);
          }}
          onPointerMove={(event) => {
            const origin = dragOrigin.current;
            if (!origin) return;
            const dx = event.clientX - origin.x;
            const dy = event.clientY - origin.y;
            if (!origin.moved && Math.hypot(dx, dy) > 4) origin.moved = true;
            if (!origin.moved) return;
            const box = event.currentTarget.getBoundingClientRect();
            if (!box.width || !box.height) return;
            const scale = zoom;
            setPan(clampPan({
              x: origin.pan.x + (dx / box.width) * 100,
              y: origin.pan.y + (dy / box.height) * 100,
            }, scale));
          }}
          onPointerUp={() => {
            if (dragOrigin.current?.moved) suppressClick.current = true;
            dragOrigin.current = null;
            setDragging(false);
          }}
          onPointerCancel={() => {
            dragOrigin.current = null;
            setDragging(false);
          }}
          onClick={(event) => {
            if (!suppressClick.current) return;
            suppressClick.current = false;
            event.preventDefault();
            event.stopPropagation();
          }}
          style={{
            objectFit: fit,
            scale: String(zoom),
            translate: `${pan.x}% ${pan.y}%`,
            cursor: zoom > 1 && !fallback ? (dragging ? 'grabbing' : 'grab') : undefined,
          }}
        />
        {fallback && <div className={styles.error}>
          <p role="status">{t.playbackError}</p>
          <button type="button" onClick={() => retryPlayback((value) => value + 1)}>{t.retry}</button>
        </div>}
      </div>
      <div className={styles.controls} aria-label={t.playback} hidden={fallback}>
        <div className={styles.seek}>
          <input aria-label={t.seek} type="range" min="0" max={Math.max(duration, 0.01)} step="any"
            disabled={duration <= 0} value={Math.min(currentTime, duration || currentTime)}
            onInput={(event) => seek(event.currentTarget.valueAsNumber)} />
          {duration > 0 && markers.length > 0 && (
            <div className={styles.markers} aria-label={t.markers}>
              {markers.filter((time) => time >= 0 && time <= duration).map((marker, index) => {
                const label = `${t.event} ${index + 1} · ${formatTime(marker)}`;
                return <button key={`${marker}-${index}`} type="button" aria-label={label} title={label}
                  style={{ left: `${marker / duration * 100}%` }} onClick={() => seek(marker)} />;
              })}
            </div>
          )}
        </div>
        <div className={styles.toolbar}>
          <button type="button" disabled={!src} onClick={() => run('toggle-playback')} aria-label={playbackLabel} title={playbackLabel}>{playing ? 'Ⅱ' : '▶'}</button>
          <button type="button" disabled={!src} onClick={() => run('previous-frame')} aria-label={t.previousFrame} title={t.previousFrame}>‹</button>
          <button type="button" disabled={!src} onClick={() => run('next-frame')} aria-label={t.nextFrame} title={t.nextFrame}>›</button>
          <span className={styles.time}>{formatTime(currentTime)} / {formatTime(duration)}</span>
          <select aria-label={t.speed} title={t.speed} value={rate} onChange={(event) => changePreferences({ rate: Number(event.currentTarget.value) })}>
            {PLAYBACK_RATES.map((option) => <option key={option} value={option}>{option}×</option>)}
          </select>
          <button type="button" aria-label={muted ? t.unmute : t.mute} title={muted ? t.unmute : t.mute}
            onClick={() => changePreferences({ muted: !muted })}>{muted ? '×' : '♪'}</button>
          <input className={styles.volume} aria-label={t.volume} type="range" min="0" max="1" step="0.05" value={volume}
            onInput={(event) => {
              volumePreview.current = event.currentTarget.valueAsNumber;
              changePreferences({ volume: volumePreview.current }, false);
            }}
            onChange={(event) => {
              volumePreview.current = undefined;
              changePreferences({ volume: event.currentTarget.valueAsNumber });
            }}
            onBlur={() => { volumePreview.current = undefined; }} />
          <button type="button" disabled={!src} onClick={() => run('fullscreen')} aria-label={fullscreenLabel} title={fullscreenLabel}>⛶</button>
          <details className={styles.more}>
            <summary aria-label={t.morePlayback} title={t.morePlayback}>⋯</summary>
            <div>
              <button type="button" onClick={() => run('zoom')} aria-pressed={zoom === 2}>{t.zoom} · {zoom}×</button>
              <select value={fit} aria-label={t.fit} onChange={(event) => changePreferences({ fit: event.currentTarget.value as typeof fit })}>
                <option value="contain">{t.contain}</option><option value="cover">{t.cover}</option><option value="fill">{t.stretch}</option>
              </select>
            </div>
          </details>
        </div>
        <span className={styles.visuallyHidden} role="status">{playing ? t.playing : t.paused}</span>
      </div>
    </section>
  );
}
