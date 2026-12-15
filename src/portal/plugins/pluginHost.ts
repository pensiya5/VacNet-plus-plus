import { browser } from 'wxt/browser';
import { isPublishedMatchId, isPublishedTaskId, REVIEW_VERDICT_GROUPS, type TaskFormat } from '../../domain/task';
import { matchesVerdictGroups, VERDICT_IDS, type VerdictAnswer, type VerdictId } from '../../domain/verdict';
import { formatClipTimestamp, isValidClipTimestamp } from '../../domain/webmMetadata';
import { isExtensionContextValid, listenStorageChanges, sendRuntimeMessage } from '../browserReview';
import { displayMediaUrl, MATCH_ID_LABELS, nativeVerdictFields, readPublishedDetails, resolveClipEventTime, TASK_ID_LABELS, type NativeReview, type PluginPlayerCommand } from '../nativeReview';
import { isStoredPluginDraft, PLUGIN_DRAFT_PREFIX, PLUGIN_SETTINGS_PREFIX, type StoredPluginDraft } from './pluginDrafts';
import { PLUGIN_RUNTIME_CHANNEL } from './pluginRuntimeProtocol';
import {
  MAX_CARD_ACTIONS, MAX_CARD_BARS, MAX_PLUGIN_CSS_BYTES, MAX_PLUGIN_SETTINGS, PLUGIN_SETTING_KEY_PATTERN, PLUGIN_STATE_EVENTS,
  type PluginCard, type PluginCardAction, type PluginCardBar, type PluginClipPayload,
  type PluginDeduplicationStatus, type PluginEventName, type PluginRuntimeStatus,
  type PluginSettingField, type PluginSettingValue,
} from './pluginTypes';

export interface PluginRuntimeSnapshot {
  statuses: Record<string, PluginRuntimeStatus>;
  metricsCards: readonly PluginCard[];
  reviewCards: readonly PluginCard[];
  settingSchemas: Record<string, readonly PluginSettingField[]>;
  settingValues: Record<string, Record<string, PluginSettingValue>>;
}

interface HostBridge {
  review: NativeReview;
  runPlayerCommand: (command: PluginPlayerCommand) => boolean;
  applyReviewVerdicts: (format: TaskFormat, answers: VerdictAnswer[], submit: boolean) => boolean;
  confirmVerdict: () => boolean;
  reportBadClip: () => boolean;
  onStateChange: (snapshot: PluginRuntimeSnapshot) => void;
}

type LocalStorageWithKeys = typeof browser.storage.local & { getKeys?: () => Promise<string[]> };

const SANDBOX_PATH = '/plugin-sandbox.html';
const GROUP_ALIASES: Record<string, string> = {
  cheating: 'verdict',
  verdict: 'verdict',
  aim: 'aim',
  aimassist: 'aim',
  wall: 'wall',
  wallhack: 'wall',
  movement: 'movement',
  bhop: 'movement',
  autobhop: 'movement',
  bot: 'bot',
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function readPluginDrafts(): Promise<StoredPluginDraft[]> {
  if (!isExtensionContextValid()) return [];
  const local = browser.storage.local as LocalStorageWithKeys;
  const values = typeof local.getKeys === 'function'
    ? await (() => local.getKeys().then((keys) => {
      const target = keys.filter((key) => key.startsWith(PLUGIN_DRAFT_PREFIX));
      return target.length ? local.get(target) : {};
    }))()
    : await local.get(null);
  return Object.entries(values)
    .flatMap(([key, value]) => key.startsWith(PLUGIN_DRAFT_PREFIX) && isStoredPluginDraft(value)
      && key === PLUGIN_DRAFT_PREFIX + value.id ? [value] : [])
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function sanitizePluginCss(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.length > MAX_PLUGIN_CSS_BYTES || new TextEncoder().encode(raw).length > MAX_PLUGIN_CSS_BYTES) return null;
  if (/[\\\0]/.test(raw)) return null;
  // CSS is installed on the portal, outside the sandbox CSP. Reject escaped tokens
  // and functions accepting resource strings, including vendor-prefixed variants.
  const bounded = raw.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ');
  const collapsed = bounded.replace(/@import\b[^;]*(?:;|$)/gi, '');
  if (/(?:image-set|image|src|paint|cross-fade)\s*\(/i.test(bounded)
    || /(?:image-set|image|src|paint|cross-fade)\s*\(/i.test(collapsed)) {
    return null;
  }
  const cleaned = bounded
    .replace(/@import\b[^;]*(?:;|$)/gi, ' ')
    .replace(/url\s*\((?:"[^"]*"|'[^']*'|[^)])*\)/gi, 'none');
  if (/[\\\0]|@(?!media\b|supports\b|keyframes\b)|(?:url|image-set|image|src|paint|cross-fade)\s*\(/i.test(cleaned)) {
    return null;
  }
  return cleaned.trim() ? cleaned : null;
}

function sanitizeCard(pluginId: string, pluginName: string, raw: unknown): PluginCard | null {
  if (!isObject(raw)) return null;
  const slot: 'metrics' | 'review' = raw.slot === 'review' ? 'review' : 'metrics';
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 120) : pluginName;
  const text = typeof raw.text === 'string' ? raw.text.slice(0, 2_000) : '';
  const bars: PluginCardBar[] = [];
  if (Array.isArray(raw.bars)) {
    for (const entry of raw.bars.slice(0, MAX_CARD_BARS)) {
      if (!isObject(entry) || typeof entry.label !== 'string' || typeof entry.value !== 'number' || !Number.isFinite(entry.value)) continue;
      const label = entry.label.trim().slice(0, 60);
      if (!label) continue;
      bars.push({ label, value: Math.max(0, Math.min(1, entry.value)) });
    }
  }
  let progress: PluginCard['progress'];
  if (isObject(raw.progress) && typeof raw.progress.value === 'number' && Number.isFinite(raw.progress.value)) {
    const label = typeof raw.progress.label === 'string' && raw.progress.label.trim()
      ? raw.progress.label.trim().slice(0, 120) : undefined;
    progress = { value: Math.max(0, Math.min(1, raw.progress.value)), ...(label ? { label } : {}) };
  }
  const actions: PluginCardAction[] = [];
  if (Array.isArray(raw.actions)) {
    for (const entry of raw.actions.slice(0, MAX_CARD_ACTIONS)) {
      if (!isObject(entry) || typeof entry.key !== 'string' || typeof entry.label !== 'string') continue;
      const key = entry.key.trim().slice(0, 40);
      const label = entry.label.trim().slice(0, 40);
      if (key && label && !actions.some((existing) => existing.key === key)) actions.push({ key, label });
    }
  }
  return {
    pluginId,
    pluginName,
    slot,
    title,
    text,
    ...(bars.length ? { bars } : {}),
    ...(progress ? { progress } : {}),
    ...(actions.length ? { actions } : {}),
  };
}

function sanitizeSettingSchema(raw: unknown): PluginSettingField[] | null {
  if (!Array.isArray(raw)) return null;
  const fields: PluginSettingField[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, MAX_PLUGIN_SETTINGS)) {
    if (!isObject(item) || typeof item.key !== 'string' || !PLUGIN_SETTING_KEY_PATTERN.test(item.key) || seen.has(item.key)) continue;
    const label = typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 80) : item.key;
    seen.add(item.key);
    switch (item.type) {
      case 'toggle':
        fields.push({ key: item.key, type: 'toggle', label, default: Boolean(item.default) });
        break;
      case 'choice': {
        if (!Array.isArray(item.options)) break;
        const options = [...new Set(item.options.filter((opt): opt is string => typeof opt === 'string' && opt.length <= 80))].slice(0, 128);
        if (!options.length) break;
        const def = typeof item.default === 'string' && options.includes(item.default) ? item.default : options[0]!;
        fields.push({ key: item.key, type: 'choice', label, options, default: def });
        break;
      }
      case 'number': {
        const rawMin = typeof item.min === 'number' && Number.isFinite(item.min) ? item.min : undefined;
        const rawMax = typeof item.max === 'number' && Number.isFinite(item.max) ? item.max : undefined;
        const min = rawMin !== undefined && rawMax !== undefined ? Math.min(rawMin, rawMax) : rawMin;
        const max = rawMin !== undefined && rawMax !== undefined ? Math.max(rawMin, rawMax) : rawMax;
        let def = typeof item.default === 'number' && Number.isFinite(item.default) ? item.default : (min ?? 0);
        if (min !== undefined) def = Math.max(min, def);
        if (max !== undefined) def = Math.min(max, def);
        fields.push({ key: item.key, type: 'number', label, default: def, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) });
        break;
      }
      case 'text': {
        const def = typeof item.default === 'string' ? item.default.slice(0, 200) : '';
        fields.push({ key: item.key, type: 'text', label, default: def });
        break;
      }
    }
  }
  return fields;
}

function mergeSettingValues(fields: readonly PluginSettingField[], stored: Record<string, unknown>): Record<string, PluginSettingValue> {
  const merged: Record<string, PluginSettingValue> = {};
  for (const field of fields) {
    const raw = stored[field.key];
    switch (field.type) {
      case 'toggle':
        merged[field.key] = typeof raw === 'boolean' ? raw : field.default;
        break;
      case 'choice':
        merged[field.key] = typeof raw === 'string' && field.options.includes(raw) ? raw : field.default;
        break;
      case 'number':
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          let next = raw;
          if (field.min !== undefined) next = Math.max(field.min, next);
          if (field.max !== undefined) next = Math.min(field.max, next);
          merged[field.key] = next;
        } else {
          merged[field.key] = field.default;
        }
        break;
      case 'text':
        merged[field.key] = typeof raw === 'string' ? raw.slice(0, 200) : field.default;
        break;
    }
  }
  return merged;
}

function parsePluginPlayerCommand(raw: unknown): PluginPlayerCommand | null {
  if (!isObject(raw) || typeof raw.type !== 'string') return null;
  switch (raw.type) {
    case 'toggle-playback':
    case 'restart':
    case 'toggle-zoom':
    case 'jump-to-event':
      return { type: raw.type };
    case 'change-speed':
    case 'step': {
      const direction = raw.direction === -1 ? -1 : raw.direction === 1 ? 1 : null;
      return direction ? { type: raw.type, direction } : null;
    }
    default:
      return null;
  }
}

function mapPluginVerdicts(container: HTMLElement, rawVerdicts: unknown): { format: TaskFormat; answers: VerdictAnswer[] } | null {
  const native = nativeVerdictFields(container);
  if (!native || !isObject(rawVerdicts)) return null;
  const answers: VerdictAnswer[] = [];
  for (const [rawGroup, rawOutcome] of Object.entries(rawVerdicts)) {
    const groupId = GROUP_ALIASES[rawGroup.toLowerCase().replace(/[-_]/g, '')];
    if (!groupId || !native.groups.includes(groupId)) continue;
    const mapped = rawOutcome === 'skip' ? 'unclear' : rawOutcome;
    if (!VERDICT_IDS.some((id) => id === mapped)) continue;
    if (!answers.some((item) => item.groupId === groupId)) answers.push({ groupId, verdictId: mapped as VerdictId });
  }
  return matchesVerdictGroups(answers, REVIEW_VERDICT_GROUPS[native.format])
    ? { format: native.format, answers } : null;
}

export function parsePublishedClipTimestamp(raw: string | undefined): number | undefined {
  if (!raw) return;
  const trimmed = raw.trim();
  if (!trimmed) return;
  if (/^\d{10}$/.test(trimmed)) return Number(trimmed);
  if (/^\d{13}$/.test(trimmed)) return Math.floor(Number(trimmed) / 1000);
  const dmy = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})(?:(?:[,\s]+|\s*\|\s*)(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(trimmed);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const rawYear = Number(dmy[3]);
    const year = dmy[3]!.length === 2 ? 2000 + rawYear : rawYear;
    const hour = Number(dmy[4] ?? 0);
    const minute = Number(dmy[5] ?? 0);
    const second = Number(dmy[6] ?? 0);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return;
    const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return;
    return Math.floor(date.getTime() / 1000);
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : undefined;
}

export function buildClipEventPayload(
  review: NativeReview,
  format: TaskFormat | undefined,
  videoId: string | undefined,
  deduplication: PluginDeduplicationStatus,
  taskFingerprint?: string,
  webmTimestamp?: number,
  webmEventTime?: number,
): { clip: PluginClipPayload; deduplication: PluginDeduplicationStatus } {
  const doc = review.layout.ownerDocument;
  const { map } = readPublishedDetails(doc);
  const pick = (aliases: readonly string[]) => aliases.map((key) => map.get(key)).find(Boolean);
  const clipCountRaw = review.verdictColumn.querySelector('.panel-clipcount b')?.textContent?.trim();
  const clipCount = clipCountRaw && /^\d+$/.test(clipCountRaw) ? Number(clipCountRaw) : undefined;
  const duration = Number.isFinite(review.video.duration) && review.video.duration > 0 ? review.video.duration : undefined;
  const eventSeconds = resolveClipEventTime(review, format, webmEventTime);
  const rawMatchId = pick(MATCH_ID_LABELS);
  const publishedTaskId = TASK_ID_LABELS.map((key) => map.get(key)).find(isPublishedTaskId);
  const publishedVideoId = ['video id', 'id видео'].map((key) => map.get(key)).find(isPublishedTaskId);
  const matchId = isPublishedMatchId(rawMatchId) ? rawMatchId : undefined;
  const publishedClipDate = pick(['clip date', 'дата клипа']);
  const validWebmTs = isValidClipTimestamp(webmTimestamp) ? Math.floor(webmTimestamp) : undefined;
  const clipDate = formatClipTimestamp(validWebmTs) ?? publishedClipDate;
  const matchTimestamp = validWebmTs ?? parsePublishedClipTimestamp(pick(['match timestamp', 'время матча']) ?? publishedClipDate);
  return {
    clip: {
      taskId: publishedTaskId ?? taskFingerprint,
      publishedTaskId,
      sourceWebmUrl: displayMediaUrl(review.video),
      videoId: publishedVideoId ?? videoId,
      ...(matchId ? { matchId } : {}),
      ...(matchTimestamp !== undefined ? { matchTimestamp } : {}),
      ...(duration !== undefined ? { range: { start: 0, end: duration } } : {}),
      ...(eventSeconds !== undefined ? { eventTime: eventSeconds } : {}),
      ...(format ? { reviewType: format } : {}),
      ...(clipCount !== undefined ? { clipCount } : {}),
      clipDate,
      app: pick(['application', 'app', 'приложение']),
      ...(duration !== undefined ? { webmDuration: duration } : {}),
    },
    deduplication,
  };
}

export function createPluginHost(bridge: HostBridge) {
  let disposed = false;
  let drafts: StoredPluginDraft[] = [];
  let sandboxHost: HTMLElement | undefined;
  let port: MessagePort | undefined;
  let sandboxReady = false;
  let sandboxEpoch = 0;
  const statuses: Record<string, PluginRuntimeStatus> = {};
  const cards = new Map<string, PluginCard>();
  const settingSchemas: Record<string, readonly PluginSettingField[]> = {};
  const settingValues: Record<string, Record<string, PluginSettingValue>> = {};
  const settingWriteSeq: Record<string, number> = {};
  const cssElements = new Map<string, HTMLStyleElement>();
  const lastEvents = new Map<PluginEventName, unknown>();

  function emitSnapshot() {
    if (disposed) return;
    const allCards = [...cards.values()];
    bridge.onStateChange({
      statuses: { ...statuses },
      metricsCards: allCards.filter((card) => card.slot === 'metrics'),
      reviewCards: allCards.filter((card) => card.slot === 'review'),
      settingSchemas: { ...settingSchemas },
      settingValues: { ...settingValues },
    });
  }

  function clearPluginArtifacts(pluginId: string, clearCachedSettings = false) {
    cards.delete(`${pluginId}:metrics`);
    cards.delete(`${pluginId}:review`);
    delete settingSchemas[pluginId];
    if (clearCachedSettings) {
      delete settingValues[pluginId];
      delete settingWriteSeq[pluginId];
    }
    cssElements.get(pluginId)?.remove();
    cssElements.delete(pluginId);
  }

  function teardownSandbox() {
    sandboxReady = false;
    sandboxEpoch++;
    port?.close();
    port = undefined;
    sandboxHost?.remove();
    sandboxHost = undefined;
    for (const style of cssElements.values()) style.remove();
    cssElements.clear();
    cards.clear();
    for (const key of Object.keys(settingSchemas)) delete settingSchemas[key];
    for (const key of Object.keys(settingValues)) delete settingValues[key];
    for (const key of Object.keys(settingWriteSeq)) delete settingWriteSeq[key];
  }

  function syncStatusesForDrafts() {
    const known = new Set(drafts.map((item) => item.id));
    for (const id of Object.keys(statuses)) {
      if (!known.has(id)) {
        delete statuses[id];
        clearPluginArtifacts(id, true);
      }
    }
    for (const id of Object.keys(settingValues)) {
      if (!known.has(id)) {
        clearPluginArtifacts(id, true);
      }
    }
    for (const item of drafts) {
      if (item.enabled === false) {
        statuses[item.id] = { state: 'disabled' };
        clearPluginArtifacts(item.id);
      } else if (statuses[item.id]?.state === 'disabled') {
        delete statuses[item.id];
      }
    }
  }

  async function handleRpc(action: string, message: Record<string, unknown>): Promise<unknown> {
    const pluginId = typeof message.pluginId === 'string' ? message.pluginId : '';
    const active = drafts.find((item) => item.id === pluginId && item.enabled !== false);
    if (!active) throw new Error('Plugin is not active');

    switch (action) {
      case 'storage-get': {
        const res = await browser.runtime.sendMessage({ channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-storage-get', pluginId });
        if (!res?.ok) throw new Error('Storage read failed');
        return res.value ?? {};
      }
      case 'storage-set': {
        const res = await browser.runtime.sendMessage({
          channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-storage-set', pluginId, key: message.key, value: message.value,
        });
        if (!res?.ok) throw new Error(res?.error || 'Storage write failed');
        return undefined;
      }
      case 'storage-remove': {
        const res = await browser.runtime.sendMessage({
          channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-storage-remove', pluginId, key: message.key,
        });
        if (!res?.ok) throw new Error('Storage remove failed');
        return undefined;
      }
      case 'settings-define': {
        const parsed = sanitizeSettingSchema(message.schema);
        if (!parsed) throw new Error('Invalid settings schema');
        settingSchemas[pluginId] = parsed;
        const res = await browser.runtime.sendMessage({ channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-settings-get', pluginId });
        const stored = res?.ok && isObject(res.value) ? res.value : {};
        settingValues[pluginId] = mergeSettingValues(parsed, stored);
        emitSnapshot();
        return undefined;
      }
      case 'settings-get': {
        const schema = settingSchemas[pluginId];
        if (schema && settingValues[pluginId]) return { ...settingValues[pluginId] };
        const res = await browser.runtime.sendMessage({ channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-settings-get', pluginId });
        const stored = res?.ok && isObject(res.value) ? res.value : {};
        if (!schema) return mergeSettingValues([], stored);
        const merged = mergeSettingValues(schema, stored);
        settingValues[pluginId] = merged;
        return { ...merged };
      }
      case 'net-fetch': {
        const options = isObject(message.options) ? message.options : {};
        const res = await browser.runtime.sendMessage({
          channel: PLUGIN_RUNTIME_CHANNEL,
          type: 'loopback-fetch',
          pluginId,
          url: message.url,
          method: typeof options.method === 'string' ? options.method : 'GET',
          headers: options.headers,
          body: options.body,
          timeoutMs: options.timeoutMs,
        });
        if (!res?.ok) throw new Error(res?.error || 'Loopback fetch rejected');
        return res.value;
      }
      case 'player-command': {
        const command = parsePluginPlayerCommand(message.command);
        if (!command) throw new Error('Invalid player command');
        return bridge.runPlayerCommand(command);
      }
      case 'review-command': {
        const command = message.command;
        if (!isObject(command) || typeof command.type !== 'string') throw new Error('Invalid review command');
        if (command.type === 'confirm-verdict') return bridge.confirmVerdict();
        if (command.type === 'set-verdicts' || command.type === 'submit') {
          if (command.type === 'submit' && command.badClip === true) return bridge.reportBadClip();
          const mapped = mapPluginVerdicts(bridge.review.verdictColumn, command.verdicts);
          if (!mapped) return false;
          return bridge.applyReviewVerdicts(mapped.format, mapped.answers, command.type === 'submit');
        }
        throw new Error('Unknown review command');
      }
      default:
        throw new Error('Unknown plugin action');
    }
  }

  function handleSandboxMessage(data: unknown) {
    if (disposed || !isObject(data) || typeof data.type !== 'string') return;
    if (data.type !== 'sandbox-ready' && typeof data.epoch === 'number' && data.epoch !== sandboxEpoch) return;
    const pluginId = typeof data.pluginId === 'string' ? data.pluginId : '';
    const plugin = drafts.find((item) => item.id === pluginId);

    switch (data.type) {
      case 'sandbox-ready':
        sandboxReady = true;
        pushPluginsToSandbox();
        break;
      case 'rpc': {
        const requestId = typeof data.requestId === 'number' ? data.requestId : undefined;
        if (requestId === undefined) return;
        const messageEpoch = typeof data.epoch === 'number' ? data.epoch : sandboxEpoch;
        const action = typeof data.action === 'string' ? data.action : '';
        void handleRpc(action, data).then(
          (value) => {
            if (messageEpoch === sandboxEpoch) port?.postMessage({ type: 'rpc-result', requestId, ok: true, value });
          },
          (error) => {
            if (messageEpoch === sandboxEpoch) {
              port?.postMessage({
                type: 'rpc-result', requestId, ok: false, error: error instanceof Error ? error.message : String(error),
              });
            }
          },
        );
        break;
      }
      case 'plugin-status': {
        if (!plugin || plugin.enabled === false) return;
        const state = data.state === 'error' ? 'error' : 'running';
        statuses[pluginId] = { state, ...(state === 'error' && typeof data.error === 'string' ? { error: data.error } : {}) };
        if (state === 'error') clearPluginArtifacts(pluginId);
        emitSnapshot();
        break;
      }
      case 'set-card': {
        if (!plugin || plugin.enabled === false) return;
        const card = sanitizeCard(pluginId, plugin.name, data.card);
        if (!card) return;
        cards.set(`${pluginId}:${card.slot}`, card);
        emitSnapshot();
        break;
      }
      case 'clear-card': {
        const slot = data.slot === 'review' ? 'review' : 'metrics';
        if (cards.delete(`${pluginId}:${slot}`)) emitSnapshot();
        break;
      }
      case 'set-css': {
        if (!plugin || plugin.enabled === false) return;
        const sanitized = sanitizePluginCss(data.css);
        const existing = cssElements.get(pluginId);
        if (!sanitized) {
          existing?.remove();
          cssElements.delete(pluginId);
          return;
        }
        const styleEl = existing ?? bridge.review.layout.ownerDocument.createElement('style');
        styleEl.dataset.vacnetPluginCss = pluginId;
        styleEl.textContent = sanitized;
        if (!existing) (bridge.review.layout.ownerDocument.head ?? bridge.review.layout.ownerDocument.documentElement).append(styleEl);
        cssElements.set(pluginId, styleEl);
        break;
      }
      case 'log': {
        if (!plugin || !Array.isArray(data.args)) return;
        console.info(`[vacnet-plugin:${pluginId}]`, ...data.args.slice(0, 12));
        break;
      }
    }
  }

  function pushPluginsToSandbox() {
    if (!port || !sandboxReady || disposed) return;
    const epoch = ++sandboxEpoch;
    const enabled = drafts.filter((item) => item.enabled !== false)
      .map(({ id, name, version, source }) => ({ id, name, version, source }));
    for (const item of drafts) {
      clearPluginArtifacts(item.id, true);
      if (item.enabled !== false) delete statuses[item.id];
    }
    port.postMessage({ type: 'sync-plugins', epoch, plugins: enabled, events: [...lastEvents] });
    emitSnapshot();
  }

  function ensureSandboxMounted() {
    if (sandboxHost || disposed || import.meta.env.FIREFOX) return;
    const doc = bridge.review.layout.ownerDocument;
    if (!doc.body) return;
    if (!isExtensionContextValid()) return;
    const host = doc.createElement('div');
    host.hidden = true;
    host.setAttribute('aria-hidden', 'true');
    const shadow = host.attachShadow({ mode: 'closed' });
    const iframe = doc.createElement('iframe');
    iframe.setAttribute('title', 'VacNet++ Plugin Sandbox');
    iframe.src = browser.runtime.getURL(SANDBOX_PATH as never);
    iframe.addEventListener('load', () => {
      if (disposed || sandboxHost !== host) return;
      const channel = new MessageChannel();
      port?.close();
      port = channel.port1;
      sandboxReady = false;
      port.onmessage = (event) => handleSandboxMessage(event.data);
      port.start();
      iframe.contentWindow?.postMessage({ type: 'vacnet-sandbox-init' }, '*', [channel.port2]);
    });
    shadow.append(iframe);
    doc.body.append(host);
    sandboxHost = host;
  }

  async function reload() {
    if (disposed || import.meta.env.FIREFOX) return;
    try {
      drafts = await readPluginDrafts();
      syncStatusesForDrafts();
      const hasEnabled = drafts.some((item) => item.enabled !== false);
      if (!hasEnabled) {
        teardownSandbox();
      } else {
        ensureSandboxMounted();
        pushPluginsToSandbox();
      }
      emitSnapshot();
    } catch {
      // Surface storage errors in LivePluginDrafts directly.
    }
  }

  const stopListening = !import.meta.env.FIREFOX
    ? listenStorageChanges((changes, area) => {
      if (area !== 'local') return;
      const keys = Object.keys(changes);
      if (keys.some((key) => key.startsWith(PLUGIN_DRAFT_PREFIX))) {
        void reload();
        return;
      }
      for (const key of keys) {
        if (!key.startsWith(PLUGIN_SETTINGS_PREFIX)) continue;
        const pluginId = key.slice(PLUGIN_SETTINGS_PREFIX.length);
        const nextRaw = changes[key]?.newValue;
        if (!isObject(nextRaw)) {
          if (settingValues[pluginId]) {
            delete settingValues[pluginId];
            emitSnapshot();
          }
          continue;
        }
        const schema = settingSchemas[pluginId];
        if (!schema) continue;
        const merged = mergeSettingValues(schema, nextRaw);
        const prev = settingValues[pluginId];
        if (!prev || JSON.stringify(prev) !== JSON.stringify(merged)) {
          settingValues[pluginId] = merged;
          emitSnapshot();
          if (port && sandboxReady && !disposed) {
            port.postMessage({
              type: 'emit-event',
              targetPluginId: pluginId,
              event: 'settings-changed',
              payload: { pluginId, values: { ...merged } },
            });
          }
        }
      }
    })
    : () => {};
  if (!import.meta.env.FIREFOX) {
    void reload();
  }

  return {
    emitEvent(event: PluginEventName, payload: unknown) {
      if (PLUGIN_STATE_EVENTS.has(event)) {
        lastEvents.set(event, payload);
      }
      if (port && sandboxReady && !disposed) {
        port.postMessage({ type: 'emit-event', event, payload });
      }
    },
    async updateSettingValue(pluginId: string, key: string, value: PluginSettingValue) {
      const schema = settingSchemas[pluginId];
      if (schema && !schema.some((field) => field.key === key)) return;
      const current = settingValues[pluginId] ?? {};
      const candidate = { ...current, [key]: value };
      const next = schema ? mergeSettingValues(schema, candidate) : candidate;
      const sanitizedValue = next[key];
      if (sanitizedValue === undefined) return;
      settingValues[pluginId] = next;
      const seq = (settingWriteSeq[pluginId] = (settingWriteSeq[pluginId] ?? 0) + 1);
      emitSnapshot();
      await sendRuntimeMessage({
        channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-settings-set', pluginId, values: { [key]: sanitizedValue },
      });
      if (settingWriteSeq[pluginId] !== seq) return;
      if (port && sandboxReady && !disposed) {
        const latest = settingValues[pluginId] ?? next;
        port.postMessage({
          type: 'emit-event',
          targetPluginId: pluginId,
          event: 'settings-changed',
          payload: { pluginId, values: { ...latest } },
        });
      }
    },
    triggerCardAction(pluginId: string, key: string) {
      if (port && sandboxReady && !disposed) {
        port.postMessage({ type: 'emit-event', targetPluginId: pluginId, event: 'card-action', payload: { pluginId, key } });
      }
    },
    destroy() {
      disposed = true;
      stopListening();
      teardownSandbox();
    },
  };
}
