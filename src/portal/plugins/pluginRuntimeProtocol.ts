import { failure, success, type Result } from '../../domain/result';
import type { StorageArea } from '../../storage/repository';
import {
  createPluginStorageQueue, isStoredPluginDraft, listStorageKeys, pluginAssetStorageKey,
  PLUGIN_ASSET_PREFIX, PLUGIN_DATA_PREFIX, PLUGIN_DRAFT_PREFIX, PLUGIN_SETTINGS_PREFIX,
  type PluginStorageQueue,
} from './pluginDrafts';
import type { PluginSettingValue } from './pluginTypes';

export const PLUGIN_RUNTIME_CHANNEL = 'vacnet-live-plugin-runtime';
export const MAX_PLUGIN_STORAGE_VALUE_BYTES = 64 * 1024;
export const MAX_PLUGIN_STORAGE_KEYS = 100;
export const MAX_PLUGIN_SETTINGS_BYTES = 16 * 1024;
export const MAX_FETCH_RESPONSE_BYTES = 2 * 1024 * 1024;
export const MAX_FETCH_BODY_BYTES = 1024 * 1024;
export const MAX_PLUGIN_ASSET_CHARS = 3_000_000;
export const MAX_TOTAL_PLUGIN_ASSET_BYTES = Math.floor(4.5 * 1024 * 1024);
export const ALLOWED_IMAGE_ASSET_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const ALLOWED_AUDIO_ASSET_TYPES = ['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/ogg'] as const;
const ALLOWED_ASSET_TYPES: readonly string[] = [...ALLOWED_IMAGE_ASSET_TYPES, ...ALLOWED_AUDIO_ASSET_TYPES];

const PLUGIN_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STORAGE_KEY_RE = /^[\w.:-]{1,80}$/;
const ASSET_KEY_RE = /^[a-z0-9][a-z0-9._-]{0,47}$/;
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD']);
const utf8Encoder = new TextEncoder();

export function isValidAssetDataUrl(value: unknown, types: readonly string[]): value is string {
  return typeof value === 'string' && value.length < MAX_PLUGIN_ASSET_CHARS
    && types.some(type => value.startsWith('data:' + type + ';base64,'))
    && /^[a-zA-Z0-9+/=]+$/.test(value.slice(value.indexOf(',') + 1));
}

export type PluginRuntimeRequest =
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-storage-get'; pluginId: string }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-storage-keys'; pluginId: string }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-storage-clear'; pluginId: string }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-storage-set'; pluginId: string; key: string; value: unknown }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-storage-remove'; pluginId: string; key: string }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-settings-get'; pluginId: string }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-settings-set'; pluginId: string; values: Record<string, PluginSettingValue> }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-asset-set'; pluginId: string; assetKey?: string; value: string }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-asset-remove'; pluginId: string; assetKey?: string; tombstone?: boolean }
  | {
    channel: typeof PLUGIN_RUNTIME_CHANNEL;
    type: 'loopback-fetch';
    pluginId: string;
    url: string;
    method: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs: number;
  };

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidPluginId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 36 && PLUGIN_ID_RE.test(value);
}

export function parseLoopbackFetchUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username !== '' || parsed.password !== '') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]' && host !== '::1') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parsePluginRuntimeRequest(value: unknown): PluginRuntimeRequest | null {
  if (!isObject(value) || value.channel !== PLUGIN_RUNTIME_CHANNEL || !isValidPluginId(value.pluginId)) return null;
  const pluginId = value.pluginId;
  switch (value.type) {
    case 'plugin-storage-get':
    case 'plugin-storage-keys':
    case 'plugin-storage-clear':
    case 'plugin-settings-get':
      return { channel: PLUGIN_RUNTIME_CHANNEL, type: value.type, pluginId };
    case 'plugin-storage-remove':
      return typeof value.key === 'string' && STORAGE_KEY_RE.test(value.key)
        ? { channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-storage-remove', pluginId, key: value.key }
        : null;
    case 'plugin-storage-set': {
      if (typeof value.key !== 'string' || !STORAGE_KEY_RE.test(value.key)) return null;
      let serialized = '';
      try {
        serialized = JSON.stringify(value.value);
      } catch {
        return null;
      }
      if (serialized === undefined || utf8Encoder.encode(serialized).byteLength > MAX_PLUGIN_STORAGE_VALUE_BYTES) return null;
      return {
        channel: PLUGIN_RUNTIME_CHANNEL,
        type: 'plugin-storage-set',
        pluginId,
        key: value.key,
        value: JSON.parse(serialized) as unknown,
      };
    }
    case 'plugin-settings-set': {
      if (!isObject(value.values)) return null;
      const sanitized: Record<string, PluginSettingValue> = {};
      for (const [key, item] of Object.entries(value.values)) {
        if (!STORAGE_KEY_RE.test(key)) return null;
        if (typeof item !== 'boolean' && typeof item !== 'string' && (typeof item !== 'number' || !Number.isFinite(item))) {
          return null;
        }
        sanitized[key] = item;
      }
      if (utf8Encoder.encode(JSON.stringify(sanitized)).byteLength > MAX_PLUGIN_SETTINGS_BYTES) return null;
      return { channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-settings-set', pluginId, values: sanitized };
    }
    case 'plugin-asset-set': {
      if (value.assetKey !== undefined && (typeof value.assetKey !== 'string' || !ASSET_KEY_RE.test(value.assetKey))) return null;
      if (!isValidAssetDataUrl(value.value, ALLOWED_ASSET_TYPES)) return null;
      return {
        channel: PLUGIN_RUNTIME_CHANNEL,
        type: 'plugin-asset-set',
        pluginId,
        ...(value.assetKey !== undefined ? { assetKey: value.assetKey } : {}),
        value: value.value,
      };
    }
    case 'plugin-asset-remove': {
      if (value.assetKey !== undefined && (typeof value.assetKey !== 'string' || !ASSET_KEY_RE.test(value.assetKey))) return null;
      if (value.tombstone !== undefined && typeof value.tombstone !== 'boolean') return null;
      return {
        channel: PLUGIN_RUNTIME_CHANNEL,
        type: 'plugin-asset-remove',
        pluginId,
        ...(value.assetKey !== undefined ? { assetKey: value.assetKey } : {}),
        ...(value.tombstone ? { tombstone: true } : {}),
      };
    }
    case 'loopback-fetch': {
      if (typeof value.url !== 'string' || !parseLoopbackFetchUrl(value.url)) return null;
      const method = typeof value.method === 'string' ? value.method.toUpperCase() : 'GET';
      if (!ALLOWED_METHODS.has(method)) return null;
      let headers: Record<string, string> | undefined;
      if (value.headers !== undefined) {
        if (!isObject(value.headers)) return null;
        const entries = Object.entries(value.headers);
        if (entries.length > 32) return null;
        headers = {};
        for (const [headerName, headerValue] of entries) {
          if (typeof headerValue !== 'string' || headerName.length > 128 || headerValue.length > 4096) return null;
          headers[headerName] = headerValue;
        }
      }
      let body: string | undefined;
      if (value.body !== undefined) {
        if (method === 'GET' || method === 'HEAD' || typeof value.body !== 'string') return null;
        if (utf8Encoder.encode(value.body).byteLength > MAX_FETCH_BODY_BYTES) return null;
        body = value.body;
      }
      const rawTimeout = typeof value.timeoutMs === 'number' && Number.isFinite(value.timeoutMs) ? value.timeoutMs : 120_000;
      const timeoutMs = Math.min(300_000, Math.max(1_000, Math.round(rawTimeout)));
      return { channel: PLUGIN_RUNTIME_CHANNEL, type: 'loopback-fetch', pluginId, url: value.url, method, headers, body, timeoutMs };
    }
    default:
      return null;
  }
}

async function readBoundedText(response: Response): Promise<Result<string, 'response-too-large'>> {
  if (!response.body) {
    const text = await response.text();
    if (utf8Encoder.encode(text).byteLength > MAX_FETCH_RESPONSE_BYTES) return failure('response-too-large');
    return success(text);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      total += value.byteLength;
      if (total > MAX_FETCH_RESPONSE_BYTES) return failure('response-too-large');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return success(new TextDecoder().decode(merged));
}

export function createPluginRuntimeHandler(
  storage: StorageArea & { remove(key: string): Promise<void>; getKeys?: () => Promise<string[]> },
  fetchImpl: typeof fetch = fetch,
  options?: { enqueue?: PluginStorageQueue; verifyDraftExists?: boolean },
) {
  const runExclusive = options?.enqueue ?? createPluginStorageQueue();
  const verifyDraftExists = options?.verifyDraftExists ?? false;

  return async (request: PluginRuntimeRequest): Promise<Result<unknown, string>> => {
    if (request.type === 'loopback-fetch') {
      if (verifyDraftExists) {
        const draftKey = PLUGIN_DRAFT_PREFIX + request.pluginId;
        const draftLoaded = await storage.get(draftKey);
        const draft = draftLoaded[draftKey];
        if (!isStoredPluginDraft(draft) || draft.enabled === false || !draft.permissions?.includes('net.loopback')) {
          return failure('forbidden');
        }
      }
      const target = parseLoopbackFetchUrl(request.url);
      if (!target) return failure('forbidden-url');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), request.timeoutMs);
      try {
        const response = await fetchImpl(target.href, {
          method: request.method,
          headers: request.headers,
          body: request.body,
          redirect: 'error',
          credentials: 'omit',
          signal: controller.signal,
        });
        const textResult = await readBoundedText(response);
        if (!textResult.ok) return textResult;
        return success({ status: response.status, ok: response.ok, text: textResult.value });
      } catch (error) {
        return failure(error instanceof Error ? error.message : 'fetch-failed');
      } finally {
        clearTimeout(timer);
      }
    }

    if (request.type === 'plugin-asset-set') {
      return runExclusive('__vacnet_assets__', () => runExclusive(request.pluginId, async () => {
        try {
          if (verifyDraftExists) {
            const draftKey = PLUGIN_DRAFT_PREFIX + request.pluginId;
            const draftLoaded = await storage.get(draftKey);
            if (!Object.hasOwn(draftLoaded, draftKey)) return failure('not-found');
          }
          const targetKey = pluginAssetStorageKey(request.pluginId, request.assetKey);
          const otherKeys = (await listStorageKeys(storage)).filter(
            (key) => key.startsWith(PLUGIN_ASSET_PREFIX) && key !== targetKey,
          );
          let totalBytes = utf8Encoder.encode(request.value).byteLength;
          for (const key of otherKeys) {
            const entry = await storage.get(key);
            if (typeof entry[key] === 'string') totalBytes += utf8Encoder.encode(entry[key]).byteLength;
          }
          if (totalBytes > MAX_TOTAL_PLUGIN_ASSET_BYTES) return failure('storage-limit');
          await storage.set({ [targetKey]: request.value });
          return success(undefined);
        } catch {
          return failure('storage');
        }
      }));
    }

    if (request.type === 'plugin-asset-remove') {
      return runExclusive(request.pluginId, async () => {
        try {
          if (verifyDraftExists) {
            const draftKey = PLUGIN_DRAFT_PREFIX + request.pluginId;
            const draftLoaded = await storage.get(draftKey);
            if (!Object.hasOwn(draftLoaded, draftKey)) return failure('not-found');
          }
          const targetKey = pluginAssetStorageKey(request.pluginId, request.assetKey);
          if (request.tombstone) await storage.set({ [targetKey]: '' });
          else await storage.remove(targetKey);
          return success(undefined);
        } catch {
          return failure('storage');
        }
      });
    }

    return runExclusive(request.pluginId, async () => {
      const storageKey = request.type === 'plugin-settings-get' || request.type === 'plugin-settings-set'
        ? PLUGIN_SETTINGS_PREFIX + request.pluginId
        : PLUGIN_DATA_PREFIX + request.pluginId;
      try {
        if (verifyDraftExists && (request.type === 'plugin-storage-set' || request.type === 'plugin-storage-remove'
          || request.type === 'plugin-storage-clear' || request.type === 'plugin-settings-set')) {
          const draftKey = PLUGIN_DRAFT_PREFIX + request.pluginId;
          const draftLoaded = await storage.get(draftKey);
          if (!Object.hasOwn(draftLoaded, draftKey)) return failure('not-found');
        }
        const loaded = await storage.get(storageKey);
        const current = isObject(loaded[storageKey]) ? { ...loaded[storageKey] } : {};
        switch (request.type) {
          case 'plugin-storage-get':
          case 'plugin-settings-get':
            return success(current);
          case 'plugin-storage-keys':
            return success(Object.keys(current));
          case 'plugin-storage-clear':
            await storage.remove(storageKey);
            return success(undefined);
          case 'plugin-storage-set': {
            if (!Object.hasOwn(current, request.key) && Object.keys(current).length >= MAX_PLUGIN_STORAGE_KEYS) {
              return failure('storage-limit');
            }
            current[request.key] = request.value;
            await storage.set({ [storageKey]: current });
            return success(undefined);
          }
          case 'plugin-storage-remove': {
            if (Object.hasOwn(current, request.key)) {
              delete current[request.key];
              if (Object.keys(current).length === 0) await storage.remove(storageKey);
              else await storage.set({ [storageKey]: current });
            }
            return success(undefined);
          }
          case 'plugin-settings-set': {
            const next = { ...current, ...request.values };
            if (utf8Encoder.encode(JSON.stringify(next)).byteLength > MAX_PLUGIN_SETTINGS_BYTES) return failure('storage-limit');
            await storage.set({ [storageKey]: next });
            return success(next);
          }
        }
      } catch {
        return failure('storage');
      }
    });
  };
}
