import { PLUGIN_STATE_EVENTS, type PluginEventName } from '../../src/portal/plugins/pluginTypes';

interface RunningPlugin {
  id: string;
  stopped: boolean;
  handlers: Map<PluginEventName, Set<(payload: unknown) => void>>;
  ready: boolean;
  cleanup?: () => unknown;
}

interface PluginSource {
  id: string;
  name: string;
  version: string;
  source: string;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

const instances = new Map<string, RunningPlugin>();
const pendingRpc = new Map<number, PendingRpc>();
const stateEvents = new Map<PluginEventName, unknown>();
let hostPort: MessagePort | null = null;
let rpcId = 0;
let syncRevision = 0;
let activeEpoch = 0;
let syncQueue = Promise.resolve();

function clearPendingRpc(reason: string) {
  for (const [, entry] of pendingRpc) entry.reject(new Error(reason));
  pendingRpc.clear();
}

function callHost(action: string, epoch: number, payload: Record<string, unknown>): Promise<unknown> {
  if (!hostPort) return Promise.reject(new Error('Sandbox port is not connected'));
  const requestId = ++rpcId;
  return new Promise((resolve, reject) => {
    pendingRpc.set(requestId, { resolve, reject });
    hostPort!.postMessage({ type: 'rpc', epoch, requestId, action, ...payload });
  });
}

function post(message: Record<string, unknown>) {
  hostPort?.postMessage(message);
}

function reportError(pluginId: string, epoch: number, error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  post({ type: 'plugin-status', epoch, pluginId, state: 'error', error: text || 'Plugin error' });
}

async function stopPlugin(running: RunningPlugin) {
  running.stopped = true;
  if (instances.get(running.id) === running) {
    instances.delete(running.id);
  }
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

function failPlugin(instance: RunningPlugin, epoch: number, error: unknown) {
  if (instance.stopped || instances.get(instance.id) !== instance) return;
  void stopPlugin(instance);
  reportError(instance.id, epoch, error);
}

async function startPlugin(plugin: PluginSource, epoch: number) {
  const handlers = new Map<PluginEventName, Set<(payload: unknown) => void>>();
  const record: RunningPlugin = { id: plugin.id, stopped: false, handlers, ready: false };
  instances.set(plugin.id, record);
  const isActive = () => !record.stopped && instances.get(plugin.id) === record && activeEpoch === epoch;
  const callActiveHost = (action: string, payload: Record<string, unknown>) =>
    isActive() ? callHost(action, epoch, payload) : Promise.reject(new Error('Plugin stopped'));

  const vacnet = Object.freeze({
    plugin: Object.freeze({ id: plugin.id, name: plugin.name, version: plugin.version }),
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
      setCard: (card: unknown) => {
        if (isActive()) post({ type: 'set-card', epoch, pluginId: plugin.id, card });
      },
      clearCard: (slot: 'metrics' | 'review' = 'metrics') => {
        if (isActive()) post({ type: 'clear-card', epoch, pluginId: plugin.id, slot });
      },
    }),
    dom: Object.freeze({
      addCss: (css: string | null) => {
        if (isActive()) post({ type: 'set-css', epoch, pluginId: plugin.id, css });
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
      post({ type: 'log', epoch, pluginId: plugin.id, args: safe });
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
    post({ type: 'plugin-status', epoch, pluginId: plugin.id, state: 'running' });
    for (const [event, payload] of stateEvents) deliverEvent(record, epoch, event, payload);
  } catch (error) {
    failPlugin(record, epoch, error);
  }
}

function deliverEvent(instance: RunningPlugin, epoch: number, event: PluginEventName, payload: unknown) {
  if (instance.stopped || instances.get(instance.id) !== instance) return;
  const bucket = instance.handlers.get(event);
  if (!bucket?.size) return;
  for (const handler of [...bucket]) {
    try {
      void Promise.resolve(handler(payload)).catch((error) => failPlugin(instance, epoch, error));
    } catch (error) {
      failPlugin(instance, epoch, error);
      break;
    }
  }
}

function syncPlugins(plugins: PluginSource[], epoch: number) {
  const revision = ++syncRevision;
  activeEpoch = epoch;
  const previous = [...instances.values()];
  for (const running of previous) running.stopped = true;
  syncQueue = syncQueue.then(async () => {
    await Promise.all(previous.map(stopPlugin));
    if (revision !== syncRevision) return;
    await Promise.all([...instances.values()].map(stopPlugin));
    if (revision !== syncRevision) return;
    for (const plugin of plugins) void startPlugin(plugin, epoch);
  });
}

function attachPort(port: MessagePort) {
  hostPort?.close();
  clearPendingRpc('Sandbox reconnected');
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
    if (data.type === 'sync-plugins' && Array.isArray(data.plugins)) {
      const epoch = typeof data.epoch === 'number' ? data.epoch : activeEpoch + 1;
      stateEvents.clear();
      if (Array.isArray(data.events)) {
        for (const [name, payload] of data.events as [PluginEventName, unknown][]) {
          if (PLUGIN_STATE_EVENTS.has(name)) stateEvents.set(name, payload);
        }
      }
      syncPlugins(data.plugins as PluginSource[], epoch);
      return;
    }
    if (data.type === 'emit-event' && typeof data.event === 'string') {
      const event = data.event as PluginEventName;
      const stateEvent = PLUGIN_STATE_EVENTS.has(event);
      if (stateEvent) stateEvents.set(event, data.payload);
      if (typeof data.targetPluginId === 'string') {
        const target = instances.get(data.targetPluginId);
        if (target?.ready) deliverEvent(target, activeEpoch, event, data.payload);
        return;
      }
      for (const instance of instances.values()) {
        if (instance.ready) deliverEvent(instance, activeEpoch, event, data.payload);
      }
    }
  };
  port.start();
  post({ type: 'sandbox-ready' });
}

window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return;
  if (event.data?.type === 'vacnet-sandbox-init' && event.ports[0]) {
    attachPort(event.ports[0]);
  }
});
