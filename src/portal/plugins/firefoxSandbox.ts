import variant from '@jitl/quickjs-singlefile-browser-release-sync';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule, type VmFunctionImplementation, type QuickJSHandle } from 'quickjs-emscripten-core';
import { PLUGIN_STATE_EVENTS } from './pluginTypes';

declare const __VACNET_GUEST__: string;

let engine: Promise<QuickJSWASMModule> | undefined;

// Only JSON crosses this boundary. Each plugin gets a separate heap and job queue.
// This bootstrap runs inside QuickJS, never in the browser's JavaScript realm.
const bootstrap = () => `(function (send, schedule, cancel, intl, now, parseUrl, events) {
  "use strict";
  // Keep the host callbacks out of the global scope of the plugin factory.
  for (const key of ["send", "schedule", "cancel", "intl", "now", "parseUrl"]) delete globalThis[key];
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
  globalThis.Intl = Object.freeze({
    NumberFormat: class {
      constructor(locale, options) {
        this.format = n => intl('number', JSON.stringify([locale, options, Number(n)]));
      }
    },
    DateTimeFormat: class {
      constructor(locale, options) {
        this.format = d => intl('date', JSON.stringify([locale, options, d instanceof Date ? d.getTime() : d]));
      }
    },
  });
  globalThis.performance = Object.freeze({ now: () => now() });

  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const B64_LOOKUP = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) B64_LOOKUP[B64.charCodeAt(i)] = i;
  globalThis.btoa = input => {
    const str = String(input);
    let out = '';
    for (let i = 0; i < str.length; i += 3) {
      const a = str.charCodeAt(i);
      if (a > 255) throw new TypeError('InvalidCharacterError: The string contains characters outside the Latin1 range.');
      const hasB = i + 1 < str.length;
      const b = hasB ? str.charCodeAt(i + 1) : 0;
      if (b > 255) throw new TypeError('InvalidCharacterError: The string contains characters outside the Latin1 range.');
      const hasC = i + 2 < str.length;
      const c = hasC ? str.charCodeAt(i + 2) : 0;
      if (c > 255) throw new TypeError('InvalidCharacterError: The string contains characters outside the Latin1 range.');
      const n = (a << 16) | (b << 8) | c;
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (hasB ? B64[(n >> 6) & 63] : '=') + (hasC ? B64[n & 63] : '=');
    }
    return out;
  };
  globalThis.atob = input => {
    const cleaned = String(input).replace(/[\\t\\n\\f\\r ]+/g, '');
    if (cleaned.length % 4 === 1 || /[^A-Za-z0-9+/=]/.test(cleaned) || /=[^=]/.test(cleaned) || /===/.test(cleaned)) {
      throw new TypeError('InvalidCharacterError: The string to be decoded is not correctly encoded.');
    }
    const pad = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
    const len = cleaned.length;
    let out = '';
    for (let i = 0; i < len; i += 4) {
      const c0 = B64_LOOKUP[cleaned.charCodeAt(i)];
      const c1 = B64_LOOKUP[cleaned.charCodeAt(i + 1)];
      const c2 = i + 2 < len - pad ? B64_LOOKUP[cleaned.charCodeAt(i + 2)] : 0;
      const c3 = i + 3 < len - pad ? B64_LOOKUP[cleaned.charCodeAt(i + 3)] : 0;
      if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) throw new TypeError('InvalidCharacterError');
      const n = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
      out += String.fromCharCode((n >> 16) & 255);
      if (i + 2 < len - pad) out += String.fromCharCode((n >> 8) & 255);
      if (i + 3 < len - pad) out += String.fromCharCode(n & 255);
    }
    return out;
  };

  globalThis.TextEncoder = class TextEncoder {
    get encoding() { return 'utf-8'; }
    encode(input = '') {
      const str = String(input);
      const bytes = [];
      for (let i = 0; i < str.length; i++) {
        let code = str.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
          const low = str.charCodeAt(i + 1);
          if (low >= 0xdc00 && low <= 0xdfff) {
            code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
            i++;
          } else code = 0xfffd;
        } else if (code >= 0xd800 && code <= 0xdfff) {
          code = 0xfffd;
        }
        if (code <= 0x7f) bytes.push(code);
        else if (code <= 0x7ff) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
        else if (code <= 0xffff) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
        else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
      }
      return new Uint8Array(bytes);
    }
  };
  globalThis.TextDecoder = class TextDecoder {
    constructor(label = 'utf-8') {
      const normalized = String(label).trim().toLowerCase();
      if (normalized && normalized !== 'utf-8' && normalized !== 'utf8') {
        throw new RangeError('Unsupported encoding: ' + label);
      }
      this.encoding = 'utf-8';
    }
    decode(input) {
      if (input == null) return '';
      const bytes = input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : ArrayBuffer.isView(input)
          ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
          : (() => { throw new TypeError('Expected BufferSource'); })();
      let out = '';
      for (let i = 0; i < bytes.length;) {
        const b0 = bytes[i++];
        if (b0 < 0x80) { out += String.fromCharCode(b0); continue; }
        if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
          const b1 = bytes[i];
          if ((b1 & 0xc0) === 0x80) {
            const cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
            if (cp >= 0x80) { i++; out += String.fromCharCode(cp); continue; }
          }
        } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
          const b1 = bytes[i], b2 = bytes[i + 1];
          if ((b1 & 0xc0) === 0x80 && (b2 & 0xc0) === 0x80) {
            const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
            if (cp >= 0x800 && !(cp >= 0xd800 && cp <= 0xdfff)) { i += 2; out += String.fromCharCode(cp); continue; }
          }
        } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
          const b1 = bytes[i], b2 = bytes[i + 1], b3 = bytes[i + 2];
          if ((b1 & 0xc0) === 0x80 && (b2 & 0xc0) === 0x80 && (b3 & 0xc0) === 0x80) {
            const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
            if (cp >= 0x10000 && cp <= 0x10ffff) {
              i += 3;
              const off = cp - 0x10000;
              out += String.fromCharCode(0xd800 + (off >> 10), 0xdc00 + (off & 0x3ff));
              continue;
            }
          }
        }
        out += '\\ufffd';
      }
      return out;
    }
  };

  function encodeParam(str) {
    return encodeURIComponent(String(str)).replace(/%20/g, '+')
      .replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  }
  function decodeParam(str) {
    return decodeURIComponent(String(str).replace(/\\+/g, ' '));
  }
  globalThis.URLSearchParams = class URLSearchParams {
    constructor(init = '') {
      this._entries = [];
      if (init instanceof URLSearchParams) {
        for (const [k, v] of init._entries) this._entries.push([k, v]);
      } else if (Array.isArray(init)) {
        for (const pair of init) {
          if (!pair || pair.length !== 2) throw new TypeError('Each pair must contain two items');
          this._entries.push([String(pair[0]), String(pair[1])]);
        }
      } else if (init && typeof init === 'object') {
        for (const [k, v] of Object.entries(init)) this._entries.push([String(k), String(v)]);
      } else if (typeof init === 'string' && init) {
        const raw = init.startsWith('?') ? init.slice(1) : init;
        for (const part of raw.split('&')) {
          if (!part) continue;
          const eq = part.indexOf('=');
          const k = eq >= 0 ? part.slice(0, eq) : part;
          const v = eq >= 0 ? part.slice(eq + 1) : '';
          this._entries.push([decodeParam(k), decodeParam(v)]);
        }
      }
    }
    append(name, value) { this._entries.push([String(name), String(value)]); }
    delete(name) { const k = String(name); this._entries = this._entries.filter(([key]) => key !== k); }
    get(name) { const k = String(name); const found = this._entries.find(([key]) => key === k); return found ? found[1] : null; }
    getAll(name) { const k = String(name); return this._entries.filter(([key]) => key === k).map(([, v]) => v); }
    has(name) { const k = String(name); return this._entries.some(([key]) => key === k); }
    set(name, value) {
      const k = String(name), v = String(value);
      let placed = false;
      const next = [];
      for (const [key, cur] of this._entries) {
        if (key !== k) next.push([key, cur]);
        else if (!placed) { next.push([k, v]); placed = true; }
      }
      if (!placed) next.push([k, v]);
      this._entries = next;
    }
    entries() { return this._entries.map(([k, v]) => [k, v])[Symbol.iterator](); }
    keys() { return this._entries.map(([k]) => k)[Symbol.iterator](); }
    values() { return this._entries.map(([, v]) => v)[Symbol.iterator](); }
    forEach(cb, thisArg) { for (const [k, v] of this._entries.slice()) cb.call(thisArg, v, k, this); }
    [Symbol.iterator]() { return this.entries(); }
    toString() { return this._entries.map(([k, v]) => encodeParam(k) + '=' + encodeParam(v)).join('&'); }
  };

  globalThis.URL = class URL {
    constructor(input, base) {
      const parsed = JSON.parse(parseUrl(String(input), base === undefined ? null : String(base)));
      Object.assign(this, parsed);
    }
    get searchParams() { return new URLSearchParams(this.search); }
    toString() { return this.href; }
    toJSON() { return this.href; }
  };

  globalThis.structuredClone = function structuredClone(value, seen = new WeakMap()) {
    if (value === null || typeof value !== 'object') return value;
    if (seen.has(value)) return seen.get(value);
    if (value instanceof Date) return new Date(value.getTime());
    if (value instanceof RegExp) return new RegExp(value.source, value.flags);
    if (value instanceof ArrayBuffer) return value.slice(0);
    if (ArrayBuffer.isView(value)) {
      const copy = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
      if (value instanceof DataView) return new DataView(copy);
      return new value.constructor(copy);
    }
    if (Array.isArray(value)) {
      const out = [];
      seen.set(value, out);
      for (let i = 0; i < value.length; i++) {
        if (i in value) out[i] = structuredClone(value[i], seen);
      }
      return out;
    }
    if (value instanceof Map) {
      const out = new Map();
      seen.set(value, out);
      for (const [k, v] of value.entries()) out.set(structuredClone(k, seen), structuredClone(v, seen));
      return out;
    }
    if (value instanceof Set) {
      const out = new Set();
      seen.set(value, out);
      for (const v of value.values()) out.add(structuredClone(v, seen));
      return out;
    }
    const out = {};
    seen.set(value, out);
    for (const key of Object.keys(value)) out[key] = structuredClone(value[key], seen);
    return out;
  };

  const port = { start() {}, close() {}, postMessage(data) { send(JSON.stringify(data)); } };
  ${__VACNET_GUEST__}
  const controller = connectSandbox(port, new Set(events));
  globalThis.queueMicrotask = fn => {
    if (typeof fn !== 'function') throw new TypeError('Expected a function');
    Promise.resolve().then(fn).catch(controller.fail);
  };
  globalThis.console = Object.freeze({
    log: (...a) => controller.log(...a),
    info: (...a) => controller.log(...a),
    warn: (...a) => controller.log(...a),
    error: (...a) => controller.log(...a),
    debug: (...a) => controller.log(...a),
  });
  return (kind, data) => {
    if (kind === 'close') return controller.close();
    if (kind === 'message') return port.onmessage({ data: JSON.parse(data) });
    const timer = timers.get(data);
    if (!timer) return;
    if (!timer.repeat) timers.delete(data);
    try { Promise.resolve(timer.callback(...timer.args)).catch(controller.fail); }
    catch (error) { controller.fail(error); }
  };
})(send, schedule, cancel, intl, now, parseUrl, ${JSON.stringify([...PLUGIN_STATE_EVENTS])})`;

export function connectFirefoxSandbox(port: MessagePort, onError: (message: string) => void) {
  let stopped = false;
  let disposed = false;
  let dispose: (() => void) | undefined;
  const startedAt = performance.now();
  const fail = (error: unknown) => {
    if (!stopped) onError(error instanceof Error ? error.message : String(error));
  };
  engine ??= newQuickJSWASMModuleFromVariant(variant).catch(error => {
    engine = undefined;
    throw error;
  });
  void engine.then(module => {
    if (stopped) return;
    const vm = module.newContext();
    const timers = new Map<number, number>();
    let deadline = 0;
    let receive: QuickJSHandle | undefined;
    dispose = () => {
      if (disposed) return;
      disposed = true;
      try { if (receive) dispatch('close', ''); } catch { /* discard the entire guest */ }
      for (const handle of timers.values()) window.clearTimeout(handle);
      timers.clear();
      try { receive?.dispose(); } catch { /* already disposed */ }
      try { vm.dispose(); } catch { /* already disposed */ }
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
    expose('intl', (kind, value) => {
      const mode = vm.getString(kind);
      const [locale, options, raw] = JSON.parse(vm.getString(value));
      if (mode === 'date') {
        return vm.newString(new Intl.DateTimeFormat(locale ?? undefined, options ?? undefined).format(raw));
      }
      return vm.newString(new Intl.NumberFormat(locale ?? undefined, options ?? undefined).format(raw));
    });
    expose('now', () => vm.newNumber(performance.now() - startedAt));
    expose('parseUrl', (input, base) => {
      const rawInput = vm.getString(input);
      const rawBase = vm.eq(base, vm.null) || vm.eq(base, vm.undefined) ? undefined : vm.getString(base);
      const parsed = rawBase !== undefined ? new URL(rawInput, rawBase) : new URL(rawInput);
      return vm.newString(JSON.stringify({
        href: parsed.href,
        origin: parsed.origin,
        protocol: parsed.protocol,
        username: parsed.username,
        password: parsed.password,
        host: parsed.host,
        hostname: parsed.hostname,
        port: parsed.port,
        pathname: parsed.pathname,
        search: parsed.search,
        hash: parsed.hash,
      }));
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
