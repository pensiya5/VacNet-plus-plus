import { fetchWebmTimestamp, isValidClipEventTime } from '../domain/webmMetadata';

export const WEBM_METADATA_CHANNEL = 'vacnet-webm-metadata';

const MAX_CACHE_ENTRIES = 128;
const MAX_URL_LENGTH = 2048;

export type WebmMetadataCommand = {
  type: 'probe-webm-date';
  url: string;
};

export type WebmMetadataValue = {
  timestamp: number | null;
  eventTime?: number;
};

export type WebmMetadataResponse =
  | { ok: true; value: WebmMetadataValue }
  | { ok: false; error: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseReplayWebmProbeUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_URL_LENGTH) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname.toLowerCase() !== 'replay-video.valve.net') return null;
    if (parsed.port !== '' || parsed.username !== '' || parsed.password !== '') return null;
    if (!/^\/[a-z0-9/_-]+\.webm$/i.test(parsed.pathname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseWebmMetadataRequest(input: unknown): WebmMetadataCommand | null {
  if (!isObject(input) || input.channel !== WEBM_METADATA_CHANNEL || input.type !== 'probe-webm-date') {
    return null;
  }
  const parsed = parseReplayWebmProbeUrl(input.url);
  if (!parsed) return null;
  return { type: 'probe-webm-date', url: parsed.href };
}

export function createWebmMetadataHandler(fetchImpl: typeof fetch = fetch) {
  const cache = new Map<string, WebmMetadataValue>();
  const inflight = new Map<string, Promise<WebmMetadataResponse>>();

  function remember(key: string, value: WebmMetadataValue) {
    if (cache.has(key)) cache.delete(key);
    while (cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    cache.set(key, value);
  }

  return async (command: WebmMetadataCommand): Promise<WebmMetadataResponse> => {
    const parsed = parseReplayWebmProbeUrl(command.url);
    if (!parsed) return { ok: false, error: 'invalid-url' };

    const cacheKey = parsed.origin + parsed.pathname;
    if (cache.has(cacheKey)) {
      return { ok: true, value: cache.get(cacheKey) ?? { timestamp: null } };
    }

    const existing = inflight.get(cacheKey);
    if (existing) return existing;

    const pending = fetchWebmTimestamp(parsed.href, fetchImpl)
      .then((result): WebmMetadataResponse => {
        if (!result.ok) return { ok: false, error: 'probe-failed' };
        const value: WebmMetadataValue = {
          timestamp: result.timestamp,
          ...(isValidClipEventTime(result.eventTime) ? { eventTime: result.eventTime } : {}),
        };
        remember(cacheKey, value);
        return { ok: true, value };
      })
      .catch((): WebmMetadataResponse => ({ ok: false, error: 'probe-failed' }))
      .finally(() => {
        inflight.delete(cacheKey);
      });

    inflight.set(cacheKey, pending);
    return pending;
  };
}
