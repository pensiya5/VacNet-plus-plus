import { PLUGIN_STATE_EVENTS, type PluginEventName } from '../../src/portal/plugins/pluginTypes';

interface RunningPlugin {
  id: string;
  stopped: boolean;
  handlers: Map<PluginEventName, Set<(payload: unknown) => void>>;
  ready: boolean;
  cleanup?: () => unknown;
}

interface PluginSource {
  apiVersion: number;
  id: string;
  name: string;
  version: string;
  source: string;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

// Each frame receives exactly one source over its own port.
let current: RunningPlugin | undefined;
const pendingRpc = new Map<number, PendingRpc>();
const stateEvents = new Map<PluginEventName, unknown>();
let hostPort: MessagePort | null = null;
let rpcId = 0;

function callHost(action: string, payload: Record<string, unknown>): Promise<unknown> {
  if (!hostPort) return Promise.reject(new Error('Sandbox port is not connected'));
  const requestId = ++rpcId;
  return new Promise((resolve, reject) => {
    pendingRpc.set(requestId, { resolve, reject });
    hostPort!.postMessage({ type: 'rpc', requestId, action, ...payload });
  });
}

function post(message: Record<string, unknown>) {
  hostPort?.postMessage(message);
}

function reportError(pluginId: string, error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  post({ type: 'plugin-status', pluginId, state: 'error', error: text || 'Plugin error' });
}

async function stopPlugin(running: RunningPlugin) {
  running.stopped = true;
  running.handlers.clear();
  const cleanup = running.cleanup;
  running.cleanup = undefined;
  if (typeof cleanup === 'function') {
    try {
      await cleanup();
    } catch {
      // Ignore cleanup errors on shutdown or replacement.
    }
  }
}

function failPlugin(instance: RunningPlugin, error: unknown) {
  if (instance.stopped || current !== instance) return;
  void stopPlugin(instance);
  reportError(instance.id, error);
}

async function startPlugin(plugin: PluginSource) {
  const handlers = new Map<PluginEventName, Set<(payload: unknown) => void>>();
  const record: RunningPlugin = { id: plugin.id, stopped: false, handlers, ready: false };
  current = record;
  const isActive = () => !record.stopped && current === record;
  const callActiveHost = (action: string, payload: Record<string, unknown>) =>
    isActive() ? callHost(action, payload) : Promise.reject(new Error('Plugin stopped'));

  const vacnet = Object.freeze({
    plugin: Object.freeze({ id: plugin.id, name: plugin.name, version: plugin.version, apiVersion: plugin.apiVersion }),
    tools: Object.freeze({
      activate: (id: string) => callActiveHost('activate-tool', { pluginId: plugin.id, id }),
    }),
    player: Object.freeze({
      getState: () => callActiveHost('player-state', { pluginId: plugin.id }),
      seek: (seconds: number) => callActiveHost('player-command', { pluginId: plugin.id, command: { type: 'seek', seconds } }),
      setSpeed: (rate: number) => callActiveHost('player-command', { pluginId: plugin.id, command: { type: 'set-speed', rate } }),
      setLoop: (start: number, end: number) => callActiveHost('set-loop', { pluginId: plugin.id, start, end }),
      getLoop: () => callActiveHost('get-loop', { pluginId: plugin.id }),
      clearLoop: () => callActiveHost('clear-loop', { pluginId: plugin.id }),
      captureFrame: (options: Record<string, unknown> = {}) => callActiveHost('capture-frame', { pluginId: plugin.id, options }),
    }),
    history: Object.freeze({
      getSummary: () => callActiveHost('history-summary', { pluginId: plugin.id }),
      query: (filter: Record<string, unknown> = {}) => callActiveHost('history-query', { pluginId: plugin.id, filter }),
    }),
    session: Object.freeze({
      get: () => callActiveHost('session-get', { pluginId: plugin.id }),
      set: (value: unknown) => callActiveHost('session-set', { pluginId: plugin.id, value }),
      clear: () => callActiveHost('session-clear', { pluginId: plugin.id }),
    }),
    on(event: PluginEventName, handler: (payload: unknown) => void) {
      if (typeof handler !== 'function' || !isActive()) return () => {};
      const bucket = handlers.get(event) ?? new Set<(payload: unknown) => void>();
      bucket.add(handler);
      handlers.set(event, bucket);
      return () => bucket.delete(handler);
    },
    storage: Object.freeze({
      get: () => callActiveHost('storage-get', { pluginId: plugin.id }),
      set: (key: string, value: unknown) => callActiveHost('storage-set', { pluginId: plugin.id, key, value }),
      remove: (key: string) => callActiveHost('storage-remove', { pluginId: plugin.id, key }),
      keys: () => callActiveHost('storage-keys', { pluginId: plugin.id }),
      clear: () => callActiveHost('storage-clear', { pluginId: plugin.id }),
    }),
    settings: Object.freeze({
      define: (schema: unknown) => callActiveHost('settings-define', { pluginId: plugin.id, schema }),
      get: () => callActiveHost('settings-get', { pluginId: plugin.id }),
    }),
    net: Object.freeze({
      fetch: (url: string, options: Record<string, unknown> = {}) =>
        callActiveHost('net-fetch', { pluginId: plugin.id, url, options }),
    }),
    ui: Object.freeze({
      notify: (text: string) => callActiveHost('notify', { pluginId: plugin.id, text }),
      copy: (text: string) => callActiveHost('copy', { pluginId: plugin.id, text }),
      setButtons: (actions: unknown) => callActiveHost('buttons', { pluginId: plugin.id, actions }),
      setMarkers: (times: unknown) => callActiveHost('markers', { pluginId: plugin.id, times }),
      setCard: (card: unknown) => {
        if (isActive()) post({ type: 'set-card', pluginId: plugin.id, card });
      },
      clearCard: (slot: 'metrics' | 'review' = 'metrics') => {
        if (isActive()) post({ type: 'clear-card', pluginId: plugin.id, slot });
      },
    }),
    dom: Object.freeze({
      addCss: (css: string | null) => {
        if (isActive()) post({ type: 'set-css', pluginId: plugin.id, css });
      },
    }),
    emitReviewCommand: (command: unknown) => callActiveHost('review-command', { pluginId: plugin.id, command }),
    emitPlayerCommand: (command: unknown) => callActiveHost('player-command', { pluginId: plugin.id, command }),
    log: (...args: unknown[]) => {
      if (!isActive()) return;
      const safe = args.map((item) => {
        if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean' || item == null) return item;
        try { return JSON.parse(JSON.stringify(item)) as unknown; } catch { return String(item); }
      });
      post({ type: 'log', pluginId: plugin.id, args: safe });
    },
  });

  try {
    const factory = new Function(
      'vacnet', `'use strict';\nreturn (async () => {\n${plugin.source}\n})();`,
    ) as (api: typeof vacnet) => Promise<unknown>;
    const maybeCleanup = await factory(vacnet);
    if (!isActive()) {
      if (typeof maybeCleanup === 'function') await Promise.resolve((maybeCleanup as () => unknown)()).catch(() => {});
      return;
    }
    if (typeof maybeCleanup === 'function') record.cleanup = maybeCleanup as () => unknown;
    record.ready = true;
    post({ type: 'plugin-status', pluginId: plugin.id, state: 'running' });
    for (const [event, payload] of stateEvents) deliverEvent(record, event, payload);
  } catch (error) {
    failPlugin(record, error);
  }
}

function deliverEvent(instance: RunningPlugin, event: PluginEventName, payload: unknown) {
  if (instance.stopped || current !== instance) return;
  const bucket = instance.handlers.get(event);
  if (!bucket?.size) return;
  for (const handler of [...bucket]) {
    try {
      void Promise.resolve(handler(payload)).catch((error) => failPlugin(instance, error));
    } catch (error) {
      failPlugin(instance, error);
      break;
    }
  }
}

function attachPort(port: MessagePort) {
  hostPort = port;
  port.onmessage = (event) => {
    const data = event.data as Record<string, unknown> | null;
    if (!data || typeof data.type !== 'string') return;
    if (data.type === 'rpc-result' && typeof data.requestId === 'number') {
      const pending = pendingRpc.get(data.requestId);
      if (!pending) return;
      pendingRpc.delete(data.requestId);
      if (data.ok) pending.resolve(data.value);
      else pending.reject(new Error(typeof data.error === 'string' ? data.error : 'RPC failed'));
      return;
    }
    if (data.type === 'start-plugin' && !current && data.plugin) {
      if (Array.isArray(data.events)) {
        for (const [name, payload] of data.events as [PluginEventName, unknown][]) {
          if (PLUGIN_STATE_EVENTS.has(name)) stateEvents.set(name, payload);
        }
      }
      void startPlugin(data.plugin as PluginSource);
      return;
    }
    if (data.type === 'emit-event' && typeof data.event === 'string') {
      const event = data.event as PluginEventName;
      const stateEvent = PLUGIN_STATE_EVENTS.has(event);
      if (stateEvent) stateEvents.set(event, data.payload);
      if (current?.ready && data.targetPluginId === current.id) deliverEvent(current, event, data.payload);
    }
  };
  port.start();
  post({ type: 'sandbox-ready' });
}

window.addEventListener('error', event => {
  if (current) failPlugin(current, event.error ?? event.message);
});
window.addEventListener('unhandledrejection', event => {
  if (current) failPlugin(current, event.reason);
});

window.addEventListener('pagehide', () => {
  if (current) void stopPlugin(current);
  hostPort?.close();
  pendingRpc.clear();
});

window.addEventListener('message', (event) => {
  if (hostPort) return;
  if (event.source !== window.parent) return;
  if (event.data?.type === 'vacnet-sandbox-init' && event.ports[0]) {
    attachPort(event.ports[0]);
  }
});
