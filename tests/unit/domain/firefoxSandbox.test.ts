import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { connectFirefoxSandbox } from '../../../src/portal/plugins/firefoxSandbox';
import { storePackages } from '../../../src/portal/plugins/storePackages';
import { MAX_PLUGIN_SETTINGS, PLUGIN_SETTING_KEY_PATTERN, type PluginSettingField } from '../../../src/portal/plugins/pluginTypes';

const guest = stripTypeScriptTypes(readFileSync('src/portal/plugins/sandboxRuntime.ts', 'utf8'))
  .replace('export function connectSandbox', 'function connectSandbox');
const cleanups: (() => void)[] = [];

beforeEach(() => { vi.stubGlobal('__VACNET_GUEST__', guest); });
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop();
  vi.unstubAllGlobals();
});

function launch(source: string, id = 'test') {
  const { port1, port2 } = new MessageChannel();
  const messages: Record<string, unknown>[] = [];
  const errors: string[] = [];
  const stop = connectFirefoxSandbox(port2, error => errors.push(error));
  cleanups.push(() => { port1.close(); stop(); });
  port1.onmessage = ({ data }) => {
    messages.push(data);
    if (data.type === 'sandbox-ready') {
      port1.postMessage({ type: 'start-plugin', plugin: { id, name: id, apiVersion: 2, version: '1', source } });
    }
    if (data.type === 'rpc') {
      port1.postMessage({ type: 'rpc-result', requestId: data.requestId, ok: true, value: data.action === 'session-get' ? undefined : {} });
    }
  };
  return { messages, errors, send: (event: string, payload: unknown) =>
    port1.postMessage({ type: 'emit-event', targetPluginId: id, event, payload }) };
}

it('starts all bundled scripts and delivers a localized statistics event in Firefox', async () => {
  const plugins = storePackages('ru').map(({ id, source }) => ({ id, ...launch(source, id) }));
  await vi.waitFor(() => {
    for (const plugin of plugins) {
      expect(plugin.errors).toEqual([]);
      expect(plugin.messages).toContainEqual({ type: 'plugin-status', pluginId: plugin.id, state: 'running' });
    }
  });
  for (const plugin of plugins) {
    for (const call of plugin.messages.filter(message => message.action === 'settings-define')) {
      const fields = call.schema as PluginSettingField[];
      expect(fields.length).toBeLessThanOrEqual(MAX_PLUGIN_SETTINGS);
      expect(new Set(fields.map(field => field.key)).size).toBe(fields.length);
      for (const field of fields) expect(field.key, plugin.id).toMatch(PLUGIN_SETTING_KEY_PATTERN);
    }
  }
  const timer = plugins.find(p => p.id === 'review-timer')!;
  timer.send('panel-changed', { panel: 'statistics' });
  await vi.waitFor(() => expect(timer.messages).toContainEqual(expect.objectContaining({
    type: 'set-card', card: expect.objectContaining({ slot: 'statistics' }),
  })));
});

it('isolates plugins, keeps host callbacks private and supports async settings and timers', async () => {
  const first = launch("globalThis.secret = 'private';");
  const second = launch(`
    await vacnet.settings.define([]);
    await new Promise(resolve => setTimeout(resolve, 12));
    vacnet.log(typeof secret, typeof browser, typeof document, typeof fetch, typeof send);
  `, 'second');
  await vi.waitFor(() => {
    expect(first.messages).toContainEqual(expect.objectContaining({ state: 'running' }));
    expect(second.messages).toContainEqual({ type: 'log', pluginId: 'second', args: Array(5).fill('undefined') });
  });
});

it('interrupts a runaway guest without stopping another plugin', async () => {
  const broken = launch('while (true) {}');
  const other = launch("vacnet.log('ok')", 'other');
  await vi.waitFor(() => {
    expect(broken.errors.length || broken.messages.some(message => message.state === 'error')).toBeTruthy();
    expect(other.messages).toContainEqual({ type: 'log', pluginId: 'other', args: ['ok'] });
  });
});

it('provides Web API parity globals in QuickJS while keeping host bridges private', async () => {
  const plugin = launch(`
    const u = new URL('https://example.com/a/b?x=1&y=two+words');
    const encoded = new TextEncoder().encode('привет');
    const decoded = new TextDecoder().decode(encoded);
    const b64 = btoa('vacnet');
    const unb64 = atob(b64);
    const dateText = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 15)));
    const obj = { a: 1, nested: new Map([['k', [2, 3]]]) };
    obj.self = obj;
    const cloned = structuredClone(obj);
    let microtaskRan = false;
    await new Promise(resolve => queueMicrotask(() => { microtaskRan = true; resolve(); }));
    console.info('console-ok');
    vacnet.log({
      host: u.hostname,
      y: u.searchParams.get('y'),
      decoded,
      roundtrip: unb64,
      dateHas2026: dateText.includes('2026'),
      perf: typeof performance.now() === 'number' && performance.now() >= 0,
      cloneOk: cloned !== obj && cloned.self === cloned && cloned.nested.get('k')[1] === 3,
      microtaskRan,
      privates: [typeof browser, typeof document, typeof fetch, typeof window, typeof send, typeof parseUrl, typeof intl, typeof now],
    });
  `, 'parity');
  await vi.waitFor(() => {
    expect(plugin.errors).toEqual([]);
    expect(plugin.messages).toContainEqual({ type: 'log', pluginId: 'parity', args: ['console-ok'] });
    expect(plugin.messages).toContainEqual({
      type: 'log',
      pluginId: 'parity',
      args: [{
        host: 'example.com',
        y: 'two words',
        decoded: 'привет',
        roundtrip: 'vacnet',
        dateHas2026: true,
        perf: true,
        cloneOk: true,
        microtaskRan: true,
        privates: Array(8).fill('undefined'),
      }],
    });
  });
});

it('allows cleanup() to invoke vacnet.storage.set during graceful stop-plugin shutdown', async () => {
  const { port1, port2 } = new MessageChannel();
  const messages: Record<string, unknown>[] = [];
  const errors: string[] = [];
  const stop = connectFirefoxSandbox(port2, error => errors.push(error));
  cleanups.push(() => { port1.close(); stop(); });
  port1.onmessage = ({ data }) => {
    messages.push(data);
    if (data.type === 'sandbox-ready') {
      port1.postMessage({
        type: 'start-plugin',
        plugin: {
          id: 'graceful',
          name: 'Graceful',
          apiVersion: 2,
          version: '1.0.0',
          source: "return async () => { await vacnet.storage.set('savedOnStop', true); };",
        },
      });
    }
    if (data.type === 'plugin-status' && data.state === 'running') {
      port1.postMessage({ type: 'stop-plugin', pluginId: 'graceful' });
    }
    if (data.type === 'rpc') {
      port1.postMessage({ type: 'rpc-result', requestId: data.requestId, ok: true, value: undefined });
    }
  };
  await vi.waitFor(() => {
    expect(errors).toEqual([]);
    expect(messages).toContainEqual(expect.objectContaining({
      type: 'rpc', action: 'storage-set', pluginId: 'graceful', key: 'savedOnStop', value: true,
    }));
    expect(messages).toContainEqual({ type: 'plugin-stopped', pluginId: 'graceful' });
  });
});
