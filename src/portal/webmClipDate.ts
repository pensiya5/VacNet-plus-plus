import { useEffect, useRef, useState } from 'preact/hooks';
import {
  fetchWebmTimestamp, formatClipTimestamp, isValidClipEventTime, isValidClipTimestamp,
} from '../domain/webmMetadata';
import { sendRuntimeMessage } from './browserReview';
import { parseReplayWebmProbeUrl, WEBM_METADATA_CHANNEL, type WebmMetadataResponse } from './webmMetadataProtocol';

interface CachedWebmMetadata {
  timestamp: number | null;
  eventTime?: number;
}

interface ProbeWebmResult {
  ok: boolean;
  timestamp: number | undefined;
  eventTime: number | undefined;
}

const MAX_CACHE_ENTRIES = 128;
const resolvedCache = new Map<string, CachedWebmMetadata>();
const inflightCache = new Map<string, Promise<ProbeWebmResult>>();
const TEXT_TRACK_HINT = /event|trigger|vacnet|cheat|suspect|mark|flag/i;

function rememberCached(key: string, value: CachedWebmMetadata) {
  if (resolvedCache.has(key)) resolvedCache.delete(key);
  while (resolvedCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = resolvedCache.keys().next().value;
    if (oldest === undefined) break;
    resolvedCache.delete(oldest);
  }
  resolvedCache.set(key, value);
}

export function resolveVideoSourceUrl(video: HTMLVideoElement): string | undefined {
  const raw = video.currentSrc
    || video.getAttribute('src')
    || video.querySelector('source[src]')?.getAttribute('src')
    || '';
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const base = video.ownerDocument.baseURI || video.ownerDocument.location?.href;
    const url = base ? new URL(trimmed, base) : new URL(trimmed);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch {
    return undefined;
  }
  return undefined;
}

export function readVideoTextTrackEventTime(video: HTMLVideoElement): number | undefined {
  const tracks = video.textTracks;
  if (!tracks) return undefined;
  const maxDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;
  let fallbackPositive: number | undefined;
  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    if (!track || (track.kind !== 'chapters' && track.kind !== 'metadata')) continue;
    const cues = track.cues;
    if (!cues) continue;
    for (let j = 0; j < cues.length; j++) {
      const cue = cues[j];
      if (!cue || !isValidClipEventTime(cue.startTime, maxDuration)) continue;
      const text = 'text' in cue && typeof cue.text === 'string' ? cue.text : '';
      if (TEXT_TRACK_HINT.test(text)) return cue.startTime;
      if (fallbackPositive === undefined && cue.startTime > 0) fallbackPositive = cue.startTime;
    }
  }
  return fallbackPositive;
}

async function probeVideoWebmResult(
  video: HTMLVideoElement,
  resolvedHref?: string,
): Promise<ProbeWebmResult> {
  const href = resolvedHref ?? resolveVideoSourceUrl(video);
  if (!href) return { ok: false, timestamp: undefined, eventTime: undefined };

  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { ok: false, timestamp: undefined, eventTime: undefined };
  }

  const cacheKey = url.origin + url.pathname;
  if (resolvedCache.has(cacheKey)) {
    const cached = resolvedCache.get(cacheKey);
    return {
      ok: true,
      timestamp: isValidClipTimestamp(cached?.timestamp) ? cached.timestamp : undefined,
      eventTime: isValidClipEventTime(cached?.eventTime) ? cached.eventTime : undefined,
    };
  }

  const existing = inflightCache.get(cacheKey);
  if (existing) return existing;

  let pending: Promise<ProbeWebmResult> | undefined;
  if (parseReplayWebmProbeUrl(url.href)) {
    pending = sendRuntimeMessage<WebmMetadataResponse>({
      channel: WEBM_METADATA_CHANNEL,
      type: 'probe-webm-date',
      url: url.href,
    }).then((response): ProbeWebmResult => {
      if (!response || !response.ok) return { ok: false, timestamp: undefined, eventTime: undefined };
      const ts = isValidClipTimestamp(response.value.timestamp) ? Math.floor(response.value.timestamp) : null;
      const eventTime = isValidClipEventTime(response.value.eventTime) ? response.value.eventTime : undefined;
      rememberCached(cacheKey, { timestamp: ts, ...(eventTime !== undefined ? { eventTime } : {}) });
      return { ok: true, timestamp: ts ?? undefined, eventTime };
    });
  } else {
    const docOrigin = video.ownerDocument.location?.origin;
    if (docOrigin && url.origin === docOrigin && /\.webm$/i.test(url.pathname)) {
      pending = fetchWebmTimestamp(url.href, fetch).then((result): ProbeWebmResult => {
        if (!result.ok) return { ok: false, timestamp: undefined, eventTime: undefined };
        const ts = isValidClipTimestamp(result.timestamp) ? Math.floor(result.timestamp) : null;
        const eventTime = isValidClipEventTime(result.eventTime) ? result.eventTime : undefined;
        rememberCached(cacheKey, { timestamp: ts, ...(eventTime !== undefined ? { eventTime } : {}) });
        return { ok: true, timestamp: ts ?? undefined, eventTime };
      });
    }
  }

  if (!pending) return { ok: false, timestamp: undefined, eventTime: undefined };
  const tracked = pending.finally(() => {
    inflightCache.delete(cacheKey);
  });
  inflightCache.set(cacheKey, tracked);
  return tracked;
}

export async function probeVideoWebmTimestamp(video: HTMLVideoElement): Promise<number | undefined> {
  const result = await probeVideoWebmResult(video);
  return result.timestamp;
}

export function useWebmClipTimestamp(video: HTMLVideoElement) {
  const [metadata, setMetadata] = useState<{ timestamp?: number; eventTime?: number }>({});
  const currentRef = useRef<number | undefined>(undefined);
  const eventTimeRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    let active = true;
    let revision = 0;
    let lastPathKey: string | undefined;
    let inFlightHref: string | undefined;
    let resolvedHref: string | undefined;
    let probedEventTime: number | undefined;

    const applyMetadata = (timestamp: number | undefined, webmEventTime: number | undefined) => {
      probedEventTime = webmEventTime;
      const trackEvent = readVideoTextTrackEventTime(video);
      const maxDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;
      const validProbed = isValidClipEventTime(webmEventTime, maxDuration) ? webmEventTime : undefined;
      const resolvedEvent = validProbed ?? trackEvent;
      currentRef.current = timestamp;
      eventTimeRef.current = resolvedEvent;
      setMetadata((prev) => (prev.timestamp === timestamp && prev.eventTime === resolvedEvent
        ? prev
        : { timestamp, eventTime: resolvedEvent }));
    };

    const syncTrackOnly = () => {
      applyMetadata(currentRef.current, probedEventTime);
    };

    const syncSource = () => {
      const href = resolveVideoSourceUrl(video);
      if (!href) {
        revision++;
        lastPathKey = undefined;
        inFlightHref = undefined;
        resolvedHref = undefined;
        applyMetadata(undefined, undefined);
        return;
      }

      let pathKey: string;
      try {
        const parsed = new URL(href);
        pathKey = parsed.origin + parsed.pathname;
      } catch {
        return;
      }

      if (pathKey !== lastPathKey) {
        revision++;
        lastPathKey = pathKey;
        inFlightHref = undefined;
        resolvedHref = undefined;
        applyMetadata(undefined, undefined);
      }

      if (resolvedCache.has(pathKey)) {
        const cached = resolvedCache.get(pathKey);
        const validTs = isValidClipTimestamp(cached?.timestamp) ? cached.timestamp : undefined;
        const validEv = isValidClipEventTime(cached?.eventTime) ? cached.eventTime : undefined;
        resolvedHref = href;
        applyMetadata(validTs, validEv);
        return;
      }

      if (href === inFlightHref || href === resolvedHref) {
        syncTrackOnly();
        return;
      }

      const currentRevision = ++revision;
      inFlightHref = href;
      void probeVideoWebmResult(video, href).then((result) => {
        if (!active || currentRevision !== revision) return;
        if (inFlightHref === href) inFlightHref = undefined;
        if (result.ok) {
          resolvedHref = href;
          applyMetadata(result.timestamp, result.eventTime);
        }
      });
    };

    const onEmptied = () => {
      if (!resolveVideoSourceUrl(video)) {
        revision++;
        lastPathKey = undefined;
        inFlightHref = undefined;
        resolvedHref = undefined;
        applyMetadata(undefined, undefined);
      } else {
        syncSource();
      }
    };

    video.addEventListener('loadstart', syncSource);
    video.addEventListener('loadedmetadata', syncSource);
    video.addEventListener('durationchange', syncTrackOnly);
    video.addEventListener('emptied', onEmptied);
    video.textTracks?.addEventListener?.('addtrack', syncTrackOnly);
    video.textTracks?.addEventListener?.('change', syncTrackOnly);
    syncSource();

    return () => {
      active = false;
      revision++;
      video.removeEventListener('loadstart', syncSource);
      video.removeEventListener('loadedmetadata', syncSource);
      video.removeEventListener('durationchange', syncTrackOnly);
      video.removeEventListener('emptied', onEmptied);
      video.textTracks?.removeEventListener?.('addtrack', syncTrackOnly);
      video.textTracks?.removeEventListener?.('change', syncTrackOnly);
    };
  }, [video]);

  return {
    timestamp: metadata.timestamp,
    formatted: formatClipTimestamp(metadata.timestamp),
    eventTime: metadata.eventTime,
    currentRef,
    eventTimeRef,
  };
}
