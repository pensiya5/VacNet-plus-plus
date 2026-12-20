import { failure, success, type Result } from '../../domain/result';
import type { StorageArea } from '../../storage/repository';
import {
  createPluginStorageQueue, PLUGIN_DATA_PREFIX, PLUGIN_DRAFT_PREFIX, PLUGIN_SETTINGS_PREFIX,
  type PluginStorageQueue,
} from './pluginDrafts';
import type { PluginSettingValue } from './pluginTypes';

export const PLUGIN_RUNTIME_CHANNEL = 'vacnet-live-plugin-runtime';
export const MAX_PLUGIN_STORAGE_VALUE_BYTES = 64 * 1024;
export const MAX_PLUGIN_STORAGE_KEYS = 100;
export const MAX_PLUGIN_SETTINGS_BYTES = 16 * 1024;
export const MAX_FETCH_RESPONSE_BYTES = 2 * 1024 * 1024;
export const MAX_FETCH_BODY_BYTES = 1024 * 1024;

const PLUGIN_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STORAGE_KEY_RE = /^[\w.:-]{1,80}$/;
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD']);
const utf8Encoder = new TextEncoder();

export type PluginRuntimeRequest =
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-storage-get'; pluginId: string }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-storage-keys'; pluginId: string }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-storage-clear'; pluginId: string }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-storage-set'; pluginId: string; key: string; value: unknown }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-storage-remove'; pluginId: string; key: string }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-settings-get'; pluginId: string }
  | { channel: typeof PLUGIN_RUNTIME_CHANNEL; type: 'plugin-settings-set'; pluginId: string; values: Record<string, PluginSettingValue> }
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

async function readBoundedText(response: Response): Promise<string> {
  if (!response.body) return (await response.text()).slice(0, MAX_FETCH_RESPONSE_BYTES);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < MAX_FETCH_RESPONSE_BYTES) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const remaining = MAX_FETCH_RESPONSE_BYTES - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (value.byteLength >= remaining) break;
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
  return new TextDecoder().decode(merged);
}

export function createPluginRuntimeHandler(
  storage: StorageArea & { remove(key: string): Promise<void> },
  fetchImpl: typeof fetch = fetch,
  options?: { enqueue?: PluginStorageQueue; verifyDraftExists?: boolean },
) {
  const runExclusive = options?.enqueue ?? createPluginStorageQueue();
  const verifyDraftExists = options?.verifyDraftExists ?? false;

  return async (request: PluginRuntimeRequest): Promise<Result<unknown, string>> => {
    if (request.type === 'loopback-fetch') {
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
        const text = await readBoundedText(response);
        return success({ status: response.status, ok: response.ok, text });
      } catch (error) {
        return failure(error instanceof Error ? error.message : 'fetch-failed');
      } finally {
        clearTimeout(timer);
      }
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
