import variant from '@jitl/quickjs-singlefile-browser-release-sync';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule, type VmFunctionImplementation, type QuickJSHandle } from 'quickjs-emscripten-core';
import { PLUGIN_STATE_EVENTS } from './pluginTypes';

declare const __VACNET_GUEST__: string;

let engine: Promise<QuickJSWASMModule> | undefined;

// Only JSON crosses this boundary. Each plugin gets a separate heap and job queue.
// This bootstrap runs inside QuickJS, never in the browser's JavaScript realm.
const bootstrap = () => `(function (send, schedule, cancel, format, events) {
  "use strict";
  // Keep the host callbacks out of the global scope of the plugin factory.
  for (const key of ["send", "schedule", "cancel", "format"]) delete globalThis[key];
  const timers = new Map();
  let next = 0;
  function timer(repeat, callback, delay, args) {
    if (typeof callback !== 'function') throw Error('Expected a function');
    const id = ++next;
    schedule(id, Number(delay) || 0, repeat);
    timers.set(id, { repeat, callback, args });
    return id;
  }
  globalThis.setTimeout = (fn, delay, ...args) => timer(false, fn, delay, args);
  globalThis.setInterval = (fn, delay, ...args) => timer(true, fn, delay, args);
  globalThis.clearTimeout = globalThis.clearInterval = id => {
    if (timers.delete(id)) cancel(id);
  };
  globalThis.Intl = { NumberFormat: class {
    constructor(locale, options) {
      this.format = n => format(JSON.stringify([locale, options, Number(n)]));
    }
  }};
  const port = { start() {}, close() {}, postMessage(data) { send(JSON.stringify(data)); } };
  ${__VACNET_GUEST__}
  const controller = connectSandbox(port, new Set(events));
  return (kind, data) => {
    if (kind === 'close') return controller.close();
    if (kind === 'message') return port.onmessage({ data: JSON.parse(data) });
    const timer = timers.get(data);
    if (!timer) return;
    if (!timer.repeat) timers.delete(data);
    try { Promise.resolve(timer.callback(...timer.args)).catch(controller.fail); }
    catch (error) { controller.fail(error); }
  };
})(send, schedule, cancel, format, ${JSON.stringify([...PLUGIN_STATE_EVENTS])})`;

export function connectFirefoxSandbox(port: MessagePort, onError: (message: string) => void) {
  let stopped = false;
  let dispose: (() => void) | undefined;
  const fail = (error: unknown) => {
    if (!stopped) onError(error instanceof Error ? error.message : String(error));
  };
  engine ??= newQuickJSWASMModuleFromVariant(variant);
  void engine.then(module => {
    if (stopped) return;
    const vm = module.newContext();
    const timers = new Map<number, number>();
    let deadline = 0;
    let receive: QuickJSHandle | undefined;
    dispose = () => {
      try { if (receive) dispatch('close', ''); } catch { /* discard the entire guest */ }
      for (const handle of timers.values()) window.clearTimeout(handle);
      receive?.dispose();
      vm.dispose();
    };
    vm.runtime.setMemoryLimit(24 * 1024 * 1024);
    vm.runtime.setMaxStackSize(512 * 1024);
    vm.runtime.setInterruptHandler(() => performance.now() > deadline);
    function expose(name: string, fn: VmFunctionImplementation<QuickJSHandle>) {
      const handle = vm.newFunction(name, fn);
      vm.setProp(vm.global, name, handle);
      handle.dispose();
    }
    function dispatch(kind: string, data: string | number) {
      if (!receive) return;
      messages = 0;
      deadline = performance.now() + 150;
      const event = vm.newString(kind);
      const arg = typeof data === 'number' ? vm.newNumber(data) : vm.newString(data);
      try {
        vm.unwrapResult(vm.callFunction(receive, vm.undefined, event, arg)).dispose();
        const jobs = vm.unwrapResult(vm.runtime.executePendingJobs(1024));
        if (jobs === 1024 || performance.now() > deadline) throw Error('Plugin execution limit exceeded');
      } finally {
        event.dispose();
        arg.dispose();
      }
    }
    let messages = 0;
    expose('send', value => {
      if (++messages > 256) throw Error('Plugin message limit exceeded');
      const json = vm.getString(value);
      if (json.length > 4 * 1024 * 1024) throw Error('Plugin message too large');
      port.postMessage(JSON.parse(json));
    });
    expose('schedule', (key, ms, repeat) => {
      const id = vm.getNumber(key);
      if (!Number.isSafeInteger(id) || timers.has(id) || timers.size >= 64) throw Error('Invalid timer');
      const delay = Math.min(2147483647, Math.max(10, vm.getNumber(ms) || 0));
      const recurring = vm.eq(repeat, vm.true);
      const tick = () => {
        if (stopped) return;
        if (!recurring) timers.delete(id);
        try { dispatch('timer', id); } catch (error) { fail(error); }
      };
      timers.set(id, recurring ? window.setInterval(tick, delay) : window.setTimeout(tick, delay));
    });
    expose('cancel', key => {
      const id = vm.getNumber(key);
      window.clearTimeout(timers.get(id));
      timers.delete(id);
    });
    expose('format', value => {
      const [locale, options, number] = JSON.parse(vm.getString(value));
      return vm.newString(new Intl.NumberFormat(locale ?? undefined, options ?? undefined).format(number));
    });
    deadline = performance.now() + 1000;
    receive = vm.unwrapResult(vm.evalCode(bootstrap(), 'vacnet-guest.js'));
    port.onmessage = event => {
      try { dispatch('message', JSON.stringify(event.data)); } catch (error) { fail(error); }
    };
  }).catch(fail);
  return () => {
    stopped = true;
    port.close();
    dispose?.();
  };
}
