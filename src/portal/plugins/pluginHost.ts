import { isGoal } from '../../domain/dailyGoal';
import { PLAYBACK_RATES } from '../../player/playerState';
import { localDay, type HistoryRecord } from '../../domain/history';
import { browser } from 'wxt/browser';
import type { Locale } from '../../i18n/messages';
import { connectFirefoxSandbox } from './firefoxSandbox';
import { isCurrentBundledCopy, updateStorePlugins } from './pluginUpdates';
import { isPublishedMatchId, isPublishedTaskId, REVIEW_VERDICT_GROUPS, type TaskFormat } from '../../domain/task';
import { matchesVerdictGroups, VERDICT_IDS, type VerdictAnswer, type VerdictId } from '../../domain/verdict';
import { formatClipTimestamp, isValidClipTimestamp } from '../../domain/webmMetadata';
import { isExtensionContextValid, listenStorageChanges, sendRuntimeMessage } from '../browserReview';
import { displayMediaUrl, isCurrentNativeReview, MATCH_ID_LABELS, nativeVerdictFields, parsePublishedClipRange, readPublishedDetails, readScriptClipRange, resolveClipEventTime, TASK_ID_LABELS, type NativeReview, type PluginPlayerCommand } from '../nativeReview';
import { exportPackage, isStoredPluginDraft, PLUGIN_DRAFT_PREFIX, PLUGIN_SETTINGS_PREFIX, type StoredPluginDraft } from './pluginDrafts';
import { parseBuiltinToolScript } from './storePackages';
import { startTool } from './reviewTools';
import { temporarySpeed } from './temporarySpeed';
import { toolIds, type ToolId } from './pluginPermissions';
import { createPluginPlayer, type PlayerExtras } from './pluginPlayer';
import { allowedEvent, type Permission } from './pluginPermissions';
import { PLUGIN_DRAFT_CHANNEL } from './pluginDrafts';
import { PLUGIN_RUNTIME_CHANNEL } from './pluginRuntimeProtocol';
import {
  MAX_CARD_ACTIONS, MAX_CARD_BARS, MAX_CARD_ROWS, MAX_PLUGIN_CSS_BYTES, MAX_PLUGIN_SETTINGS,
  PLUGIN_SETTING_KEY_PATTERN, PLUGIN_STATE_EVENTS,
  type PluginCard, type PluginCardAction, type PluginCardBar, type PluginCardRow, type PluginCardTone,
  type PluginClipPayload, type PluginDeduplicationStatus, type PluginEventName, type PluginRuntimeStatus,
  type PluginSettingField, type PluginSettingValue,
} from './pluginTypes';

export interface PluginLog { seq: number; id: string; time: number; text: string; error: boolean }

export interface PluginRuntimeSnapshot {
  dailyGoal?: number;
  logs: readonly PluginLog[];
  statuses: Record<string, PluginRuntimeStatus>;
  metricsCards: readonly PluginCard[];
  statisticsCards: readonly PluginCard[];
  reviewCards: readonly PluginCard[];
  settingSchemas: Record<string, readonly PluginSettingField[]>;
  settingValues: Record<string, Record<string, PluginSettingValue>>;
}

interface HostBridge {
  getLocale: () => Locale;
  review: NativeReview;
  blocked: (tool: ToolId) => boolean;
  onStream: (value: boolean) => void;
  getDuplicate: () => string;
  getGoalPlacement: () => PluginSettingField;
  getWatch: () => { watchSeconds: number; sessionSeconds: number };
  getHistory: () => readonly HistoryRecord[];
  getPlayerUiState: () => { zoom: 1 | 2; fullscreen: boolean };
  publish: (extras: PlayerExtras) => void;
  notify: (text: string) => void;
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
  if (/\bvacnet-live-[a-z-]+\b|#submitverdict(?:form|button)\b|#backbutton\b|reportbadclip/i.test(cleaned)) {
    return null;
  }
  return cleaned.trim() ? cleaned : null;
}

const CARD_TONES = new Set<PluginCardTone>(['info', 'warn', 'danger', 'success']);

function sanitizeCard(pluginId: string, pluginName: string, raw: unknown): PluginCard | null {
  if (!isObject(raw)) return null;
  const slot = raw.slot === 'review' || raw.slot === 'statistics' ? raw.slot : 'metrics';
  const tone = typeof raw.tone === 'string' && CARD_TONES.has(raw.tone as PluginCardTone)
    ? raw.tone as PluginCardTone : undefined;
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 120) : pluginName;
  const text = typeof raw.text === 'string' ? raw.text.slice(0, 2_000) : '';
  const rows: PluginCardRow[] = [];
  if (Array.isArray(raw.rows)) {
    for (const entry of raw.rows.slice(0, MAX_CARD_ROWS)) {
      if (!isObject(entry) || typeof entry.label !== 'string' || (typeof entry.value !== 'string' && typeof entry.value !== 'number')) continue;
      const label = entry.label.trim().slice(0, 60);
      const value = String(entry.value).slice(0, 160);
      if (label) rows.push({ label, value });
    }
  }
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
      const actionTitle = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim().slice(0, 120) : undefined;
      const active = typeof entry.active === 'boolean' ? entry.active : undefined;
      if (key && label && !actions.some((existing) => existing.key === key)) {
        actions.push({
          key,
          label,
          ...(active !== undefined ? { active } : {}),
          ...(actionTitle ? { title: actionTitle } : {}),
        });
      }
    }
  }
  return {
    pluginId,
    pluginName,
    slot,
    ...(tone ? { tone } : {}),
    title,
    text,
    ...(rows.length ? { rows } : {}),
    ...(isObject(raw.input) && typeof raw.input.label === 'string'
      ? { input: {
        ...(typeof raw.input.id === 'string' && raw.input.id.trim() ? { id: raw.input.id.trim().slice(0, 40) } : {}),
        label: raw.input.label.slice(0, 80),
        ...(typeof raw.input.placeholder === 'string' ? { placeholder: raw.input.placeholder.slice(0, 120) } : {}),
        maxLength: typeof raw.input.maxLength === 'number' && Number.isInteger(raw.input.maxLength)
          ? Math.max(1, Math.min(500, raw.input.maxLength)) : 500,
        value: typeof raw.input.value === 'string' ? raw.input.value.slice(0, 500) : '',
        ...(raw.input.multiline === true ? { multiline: true } : {}),
      } } : {}),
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
      case 'range': {
        const rawMin = typeof item.min === 'number' && Number.isFinite(item.min) ? item.min : 0;
        const rawMax = typeof item.max === 'number' && Number.isFinite(item.max) ? item.max : 100;
        const min = Math.min(rawMin, rawMax);
        const max = Math.max(rawMin, rawMax);
        const step = typeof item.step === 'number' && Number.isFinite(item.step) && item.step > 0 ? item.step : undefined;
        const unit = typeof item.unit === 'string' && item.unit.trim() ? item.unit.trim().slice(0, 12) : undefined;
        let def = typeof item.default === 'number' && Number.isFinite(item.default) ? item.default : min;
        def = Math.max(min, Math.min(max, def));
        fields.push({
          key: item.key, type: 'range', label, default: def, min, max,
          ...(step !== undefined ? { step } : {}),
          ...(unit ? { unit } : {}),
        });
        break;
      }
      case 'hotkey': {
        const def = typeof item.default === 'string' && /^[A-Z]$/.test(item.default.toUpperCase())
          ? item.default.toUpperCase() : 'P';
        fields.push({ key: item.key, type: 'hotkey', label, default: def });
        break;
      }
      case 'text': {
        const maxLength = typeof item.maxLength === 'number' && Number.isInteger(item.maxLength)
          ? Math.max(1, Math.min(500, item.maxLength)) : 200;
        const def = typeof item.default === 'string' ? item.default.slice(0, maxLength) : '';
        fields.push({ key: item.key, type: 'text', label, default: def, ...(item.maxLength !== undefined ? { maxLength } : {}) });
        break;
      }
      case 'textarea': {
        const maxLength = typeof item.maxLength === 'number' && Number.isInteger(item.maxLength)
          ? Math.max(1, Math.min(2000, item.maxLength)) : 1000;
        const def = typeof item.default === 'string' ? item.default.slice(0, maxLength) : '';
        fields.push({ key: item.key, type: 'textarea', label, default: def, ...(item.maxLength !== undefined ? { maxLength } : {}) });
        break;
      }
      case 'asset': {
        const accept = item.accept === 'audio' ? 'audio' : item.accept === 'image' ? 'image' : null;
        if (accept) fields.push({ key: item.key, type: 'asset', label, accept });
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
      case 'range':
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          let next = raw;
          if (field.min !== undefined) next = Math.max(field.min, next);
          if (field.max !== undefined) next = Math.min(field.max, next);
          merged[field.key] = next;
        } else {
          merged[field.key] = field.default;
        }
        break;
      case 'hotkey':
        merged[field.key] = typeof raw === 'string' && /^[A-Z]$/.test(raw.toUpperCase())
          ? raw.toUpperCase() : field.default;
        break;
      case 'text':
        merged[field.key] = typeof raw === 'string' ? raw.slice(0, field.maxLength ?? 200) : field.default;
        break;
      case 'textarea':
        merged[field.key] = typeof raw === 'string' ? raw.slice(0, field.maxLength ?? 1000) : field.default;
        break;
      case 'asset':
        break;
    }
  }
  return merged;
}

function parsePluginPlayerCommand(raw: unknown): PluginPlayerCommand | null {
  if (!isObject(raw) || typeof raw.type !== 'string') return null;
  switch (raw.type) {
    case 'seek':
      return typeof raw.seconds === 'number' && Number.isFinite(raw.seconds) ? { type: 'seek', seconds: raw.seconds } : null;
    case 'set-speed':
      return typeof raw.rate === 'number' && Number.isFinite(raw.rate) ? { type: 'set-speed', rate: raw.rate } : null;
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
  const clipRange = parsePublishedClipRange(map)
    ?? readScriptClipRange(doc)
    ?? (duration !== undefined ? { start: 0, end: duration } : undefined);
  return {
    clip: {
      taskId: publishedTaskId ?? taskFingerprint,
      publishedTaskId,
      sourceWebmUrl: displayMediaUrl(review.video),
      videoId: publishedVideoId ?? videoId,
      ...(matchId ? { matchId } : {}),
      ...(matchTimestamp !== undefined ? { matchTimestamp } : {}),
      ...(clipRange ? { range: clipRange } : {}),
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

const STARTUP_TIMEOUT_MS = 15_000;
const STARTUP_FETCH_TIMEOUT_MS = 310_000;
const FAILURES_SESSION_KEY = 'vacnet.live.plugin-failures.v1';
const AUTODISABLED_SESSION_KEY = 'vacnet.live.plugin-autodisabled.v1';

function readSessionMap<T>(key: string): Map<string, T> {
  const map = new Map<string, T>();
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    if (isObject(parsed)) {
      for (const [id, entry] of Object.entries(parsed)) {
        if (isObject(entry)) map.set(id, entry as T);
      }
    }
  } catch { /* sessionStorage may be unavailable */ }
  return map;
}

function writeSessionMap<T>(key: string, map: Map<string, T>) {
  try {
    if (!map.size) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(Object.fromEntries(map)));
  } catch { /* ignore quota or access errors */ }
}

// The session spans task remounts and reloads in this tab, never browser restarts.
const sessionData = new Map<string, { revision?: string; value: unknown }>();
const failures = readSessionMap<{ revision?: string; count: number }>(FAILURES_SESSION_KEY);
const autoDisabledErrors = readSessionMap<{ fingerprint: string; error: string }>(AUTODISABLED_SESSION_KEY);
function setFailure(id: string, entry: { revision?: string; count: number }) {
  failures.set(id, entry);
  writeSessionMap(FAILURES_SESSION_KEY, failures);
}
function deleteFailure(id: string) {
  if (failures.delete(id)) writeSessionMap(FAILURES_SESSION_KEY, failures);
}
function setAutoDisabled(id: string, entry: { fingerprint: string; error: string }) {
  autoDisabledErrors.set(id, entry);
  writeSessionMap(AUTODISABLED_SESSION_KEY, autoDisabledErrors);
}
function deleteAutoDisabled(id: string) {
  if (autoDisabledErrors.delete(id)) writeSessionMap(AUTODISABLED_SESSION_KEY, autoDisabledErrors);
}
interface Instance {
  draft: StoredPluginDraft;
  legacySpeed?: number;
  dispose?: () => void;
  port?: MessagePort;
  ready: boolean;
  timeout: number;
  inFlightFetches: number;
  tool?: ReturnType<typeof startTool>;
}

export function createPluginHost(bridge: HostBridge) {
  let disposed = false;
  let logSeq = 0;
  const instances = new Map<string, Instance>();
  const retiring = new Set<() => void>();
  const setTemporarySpeed = temporarySpeed(bridge.review.video);
  let generation = 0;
  let logs: PluginLog[] = [];
  let hotkeys: PlayerExtras['hotkeys'];
  let extras: PlayerExtras = { buttons: [], markers: [], click: () => {} };
  const publish = () => bridge.publish({ ...extras, hotkeys });
  const player = createPluginPlayer(
    bridge.review.video,
    bridge.runPlayerCommand,
    bridge.getWatch,
    emitEvent,
    next => { extras = next; publish(); },
    (id, key) => deliver(id, 'player-action', { pluginId: id, key }),
    bridge.getPlayerUiState,
  );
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
    const goal = instances.get('daily-goal');
    bridge.onStateChange({
      dailyGoal: statuses['daily-goal']?.state === 'running' ? goal?.tool?.goalTarget?.() : undefined,
      logs,
      statuses: { ...statuses },
      metricsCards: allCards.filter((card) => card.slot === 'metrics'),
      statisticsCards: allCards.filter((card) => card.slot === 'statistics'),
      reviewCards: allCards.filter((card) => card.slot === 'review'),
      settingSchemas: { ...settingSchemas },
      settingValues: { ...settingValues },
    });
  }

  function clearPluginArtifacts(pluginId: string) {
    cards.delete(`${pluginId}:metrics`);
    cards.delete(`${pluginId}:statistics`);
    cards.delete(`${pluginId}:review`);
    delete settingSchemas[pluginId];
    delete settingValues[pluginId];
    delete settingWriteSeq[pluginId];
    cssElements.get(pluginId)?.remove();
    cssElements.delete(pluginId);
  }

  function redact(text: string) {
    return text.slice(0, 800).replace(/(https?:\/\/[^\s?#]+)\?[^\s]*/gi, '$1');
  }

  function log(id: string, text: string, error = false) {
    const safe = redact(text);
    logs = [{ seq: ++logSeq, id, text: safe, time: Date.now(), error }, ...logs.slice(0, 99)];
    emitSnapshot();
  }

  function armStartupTimeout(instance: Instance, durationMs: number) {
    if (statuses[instance.draft.id]?.state === 'running' || instances.get(instance.draft.id) !== instance) return;
    window.clearTimeout(instance.timeout);
    instance.timeout = window.setTimeout(() => fail(instance, 'Startup timeout'), durationMs);
  }

  function activateTool(instance: Instance, id: typeof toolIds[number]) {
    instance.tool = startTool(id, {
      review: bridge.review, command: bridge.runPlayerCommand,
      temporarySpeed: rate => setTemporarySpeed(id, rate),
      settings: () => settingValues[id] ?? {}, blocked: () => bridge.blocked(id), stream: bridge.onStream,
      hotkeys: map => { hotkeys = map; publish(); },
    });
  }

  async function defineSettings(instance: Instance, rawSchema: unknown) {
    const { id: pluginId, permissions } = instance.draft;
    const parsed = sanitizeSettingSchema(rawSchema);
    if (!parsed) throw new Error('Invalid settings schema');
    const goalPlacement = bridge.getGoalPlacement();
    // Saved copies may omit placement or define the old default. Stored choices win on merge.
    if (pluginId === 'daily-goal' && permissions?.includes('tool.daily-goal')) {
      const [target, placement] = parsed;
      if (parsed.length <= 2 && target?.key === 'target' && target.type === 'number'
        && (!placement || (placement.key === goalPlacement.key && placement.type === 'toggle'))) {
        parsed[1] = goalPlacement;
      }
    }
    settingSchemas[pluginId] = parsed;
    const seq = settingWriteSeq[pluginId] ?? 0;
    const res = await browser.runtime.sendMessage({ channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-settings-get', pluginId });
    if (instances.get(pluginId) !== instance) return;
    if ((settingWriteSeq[pluginId] ?? 0) !== seq) {
      settingValues[pluginId] = mergeSettingValues(parsed, settingValues[pluginId] ?? {});
    } else {
      const stored = res?.ok && isObject(res.value) ? res.value : {};
      settingValues[pluginId] = mergeSettingValues(parsed, stored);
    }
    emitSnapshot();
    return undefined;
  }

  function unmount(id: string, { graceful = false } = {}) {
    const instance = instances.get(id);
    if (!instance) return;
    instances.delete(id);
    window.clearTimeout(instance.timeout);
    setTemporarySpeed(id, null);
    instance.tool?.stop();
    instance.tool = undefined;
    clearPluginArtifacts(id);
    player.remove(id);
    const port = instance.port;
    const disposeSandbox = instance.dispose;
    instance.port = undefined;
    instance.dispose = undefined;
    if (graceful && port && disposeSandbox && instance.ready) {
      let finalized = false;
      let timer = 0;
      const finalize = () => {
        if (finalized) return;
        finalized = true;
        window.clearTimeout(timer);
        retiring.delete(finalize);
        port.onmessage = null;
        port.close();
        disposeSandbox();
      };
      retiring.add(finalize);
      timer = window.setTimeout(finalize, 500);
      const pluginId = instance.draft.id;
      port.onmessage = (event) => {
        const data = event.data as unknown;
        if (!isObject(data) || data.pluginId !== pluginId) return;
        if (data.type === 'plugin-stopped') {
          finalize();
          return;
        }
        if (data.type === 'log' && Array.isArray(data.args)) {
          log(pluginId, data.args.slice(0, 12).map(value => {
            try { return typeof value === 'string' ? value : JSON.stringify(value); } catch { return '[…]'; }
          }).join(' '));
          return;
        }
        if (data.type === 'rpc' && typeof data.requestId === 'number' && typeof data.action === 'string') {
          const { requestId, action } = data;
          if (action === 'clear-loop' || action === 'buttons' || action === 'clear-card') {
            port.postMessage({ type: 'rpc-result', requestId, ok: true, value: undefined });
            return;
          }
          if (action === 'storage-get' || action === 'storage-keys' || action === 'storage-clear'
            || action === 'storage-set' || action === 'storage-remove'
            || action === 'session-get' || action === 'session-set' || action === 'session-clear') {
            void handleRpc(instance, action, data).then(
              value => { if (!finalized) port.postMessage({ type: 'rpc-result', requestId, ok: true, value }); },
              error => {
                if (!finalized) port.postMessage({ type: 'rpc-result', requestId, ok: false, error: error instanceof Error ? error.message : String(error) });
              },
            );
            return;
          }
          port.postMessage({ type: 'rpc-result', requestId, ok: false, error: 'Plugin stopping' });
        }
      };
      try {
        port.postMessage({ type: 'stop-plugin', pluginId });
      } catch {
        finalize();
      }
      return;
    }
    port?.close();
    disposeSandbox?.();
  }

  function fail(instance: Instance, error: string) {
    const { draft } = instance;
    const { id } = draft;
    if (instances.get(id) !== instance) return;
    // Keep a stopped record until an explicit restart or a new revision.
    unmount(id);
    instances.set(id, { ...instance, port: undefined, ready: false });
    statuses[id] = { state: 'error', error: redact(error).slice(0, 300) };
    log(id, error, true);
    const previous = failures.get(id);
    const count = previous && previous.revision === draft.revision ? previous.count + 1 : 1;
    setFailure(id, { revision: draft.revision, count });
    if (count >= 3) {
      deleteFailure(id);
      setAutoDisabled(id, { fingerprint: exportPackage(draft), error: redact(error).slice(0, 300) });
      void sendRuntimeMessage({ channel: PLUGIN_DRAFT_CHANNEL, type: 'save-draft',
        expected: draft, draft: { ...draft, enabled: false } });
    }
  }

  function summarizeHistory() {
    const history = bridge.getHistory();
    const today = localDay(new Date());
    const todayVerdicts: Record<string, number> = {};
    let todayCount = 0;
    let repeats = 0;
    for (const row of history) {
      if (row.isRepeat) repeats++;
      if (localDay(new Date(row.completedAt)) === today) {
        todayCount++;
        const id = row.verdict.id;
        todayVerdicts[id] = (todayVerdicts[id] ?? 0) + 1;
      }
    }
    return { total: history.length, repeats, todayCount, todayVerdicts };
  }

  function queryHistory(rawFilter: unknown) {
    const filter = isObject(rawFilter) ? rawFilter : {};
    const matchId = typeof filter.matchId === 'string' && filter.matchId.trim() ? filter.matchId.trim() : undefined;
    const videoId = typeof filter.videoId === 'string' && filter.videoId.trim() ? filter.videoId.trim() : undefined;
    const taskId = typeof filter.taskId === 'string' && filter.taskId.trim() ? filter.taskId.trim() : undefined;
    const verdict = typeof filter.verdict === 'string' && filter.verdict.trim() ? filter.verdict.trim() : undefined;
    const since = typeof filter.since === 'string' && Number.isFinite(Date.parse(filter.since)) ? Date.parse(filter.since) : undefined;
    const limit = typeof filter.limit === 'number' && Number.isInteger(filter.limit)
      ? Math.max(1, Math.min(100, filter.limit)) : 50;
    const results = [];
    const history = bridge.getHistory();
    for (let i = history.length - 1; i >= 0 && results.length < limit; i--) {
      const row = history[i]!;
      if (matchId && row.matchId !== matchId) continue;
      if (videoId && row.videoId !== videoId && row.publishedVideoId !== videoId) continue;
      if (taskId && row.taskId !== taskId && row.publishedTaskId !== taskId) continue;
      if (verdict && row.verdict.id !== verdict) continue;
      if (since !== undefined && Date.parse(row.completedAt) < since) continue;
      results.push({
        taskId: row.publishedTaskId ?? row.taskId,
        videoId: row.publishedVideoId ?? row.videoId,
        ...(row.matchId ? { matchId: row.matchId } : {}),
        completedAt: row.completedAt,
        taskFormat: row.taskFormat,
        verdict: row.verdict.id,
        ...(row.answers ? { answers: row.answers.map(({ groupId, verdictId }) => ({ groupId, verdictId })) } : {}),
        activeWatchSeconds: row.activeWatchSeconds,
        ...(row.taskSeconds !== undefined ? { taskSeconds: row.taskSeconds } : {}),
        isRepeat: row.isRepeat,
      });
    }
    return results;
  }

  function captureVideoFrame(rawOptions: unknown) {
    const video = bridge.review.video;
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      throw new Error('Video frame is not ready');
    }
    const opts = isObject(rawOptions) ? rawOptions : {};
    const requestedWidth = typeof opts.width === 'number' && Number.isFinite(opts.width) ? opts.width : 640;
    const targetWidth = Math.max(64, Math.min(1280, Math.round(requestedWidth)));
    const targetHeight = Math.max(36, Math.round(targetWidth * video.videoHeight / video.videoWidth));
    const rawQuality = typeof opts.quality === 'number' && Number.isFinite(opts.quality) ? opts.quality : 0.8;
    const quality = Math.max(0.3, Math.min(0.92, rawQuality));
    const canvas = bridge.review.layout.ownerDocument.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
    try {
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      return { dataUrl, width: targetWidth, height: targetHeight, currentTime: video.currentTime };
    } catch {
      throw new Error('Frame capture unavailable for cross-origin media');
    }
  }

  async function handleRpc(instance: Instance, action: string, message: Record<string, unknown>): Promise<unknown> {
    const { id: pluginId, permissions, apiVersion = 1 } = instance.draft;
    function requireGrant(permission: Permission) {
      if (!permissions?.includes(permission)) throw new Error('Permission denied: ' + permission);
    }
    function requireApi2() {
      if (apiVersion < 2) throw new Error('Requires API version 2');
    }

    switch (action) {
      case 'activate-tool': {
        requireApi2();
        const id = toolIds.find(key => key === message.id && key === pluginId);
        if (!id || instance.tool) throw new Error('Invalid tool');
        requireGrant(`tool.${id}`);
        activateTool(instance, id);
        emitSnapshot();
        return;
      }
      case 'session-get': {
        requireApi2();
        const saved = sessionData.get(pluginId);
        return saved?.revision === instance.draft.revision ? saved?.value : undefined;
      }
      case 'session-set': {
        requireApi2();
        const json = JSON.stringify(message.value);
        if (!json || new TextEncoder().encode(json).length > 65536) throw new Error('Invalid session data');
        const current = instances.get(pluginId);
        if (current && current !== instance && current.draft.revision !== instance.draft.revision) return;
        sessionData.set(pluginId, { revision: instance.draft.revision, value: JSON.parse(json) });
        return;
      }
      case 'session-clear': {
        requireApi2();
        const current = instances.get(pluginId);
        if (current && current !== instance && current.draft.revision !== instance.draft.revision) return;
        sessionData.delete(pluginId);
        return;
      }
      case 'player-state':
        requireApi2();
        requireGrant('player.read');
        return player.state();
      case 'temporary-speed': {
        requireApi2();
        requireGrant('player.control');
        const { rate } = message;
        if (rate !== null && rate !== 0.1 && rate !== 0.5) return false;
        return isCurrentNativeReview(bridge.review) && setTemporarySpeed(pluginId, rate);
      }
      case 'get-loop':
        requireApi2();
        requireGrant('player.read');
        return player.getLoop();
      case 'set-loop':
        requireApi2();
        requireGrant('player.control');
        return player.setLoop(pluginId, message.start, message.end);
      case 'clear-loop':
        requireApi2();
        requireGrant('player.control');
        return player.clearLoop(pluginId);
      case 'capture-frame':
        requireApi2();
        requireGrant('media.frame');
        return captureVideoFrame(message.options);
      case 'history-summary':
        requireApi2();
        if (!permissions?.includes('history.stats') && !permissions?.includes('history.read')) {
          throw new Error('Permission denied: history.stats');
        }
        return summarizeHistory();
      case 'history-query':
        requireApi2();
        requireGrant('history.read');
        return queryHistory(message.filter);
      case 'buttons': {
        requireApi2();
        requireGrant('ui.cards');
        const card = sanitizeCard(pluginId, '', { actions: message.actions });
        player.setButtons(pluginId, instance.draft.name, card?.actions ?? []);
        return;
      }
      case 'markers':
        requireApi2();
        requireGrant('ui.cards');
        return player.setMarkers(pluginId, message.times);
      case 'notify':
        requireApi2();
        requireGrant('ui.cards');
        if (typeof message.text === 'string') bridge.notify(instance.draft.name + ' · ' + message.text.slice(0, 160));
        return;
      case 'copy': {
        requireApi2();
        requireGrant('ui.cards');
        if (typeof message.text !== 'string' || !bridge.review.layout.ownerDocument.hasFocus()) return false;
        try {
          await navigator.clipboard.writeText(message.text.slice(0, 16_384));
          return true;
        } catch {
          return false;
        }
      }
      case 'storage-get': {
        const res = await browser.runtime.sendMessage({ channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-storage-get', pluginId });
        if (!res?.ok) throw new Error('Storage read failed');
        return res.value ?? {};
      }
      case 'storage-keys': {
        requireApi2();
        const res = await browser.runtime.sendMessage({ channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-storage-keys', pluginId });
        if (!res?.ok) throw new Error('Storage read failed');
        return res.value ?? [];
      }
      case 'storage-clear': {
        requireApi2();
        const res = await browser.runtime.sendMessage({ channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-storage-clear', pluginId });
        if (!res?.ok) throw new Error('Storage clear failed');
        return undefined;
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
      case 'settings-define':
        return defineSettings(instance, message.schema);
      case 'settings-get': {
        const schema = settingSchemas[pluginId];
        if (schema && settingValues[pluginId]) return { ...settingValues[pluginId] };
        const res = await browser.runtime.sendMessage({ channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-settings-get', pluginId });
        if (instances.get(pluginId) !== instance) return;
        const stored = res?.ok && isObject(res.value) ? res.value : {};
        if (!schema) return mergeSettingValues([], stored);
        const merged = mergeSettingValues(schema, stored);
        settingValues[pluginId] = merged;
        return { ...merged };
      }
      case 'net-fetch': {
        requireGrant('net.loopback');
        const options = isObject(message.options) ? message.options : {};
        const starting = statuses[pluginId]?.state !== 'running';
        if (starting) {
          instance.inFlightFetches++;
          armStartupTimeout(instance, STARTUP_FETCH_TIMEOUT_MS);
        }
        try {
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
        } finally {
          if (starting) {
            instance.inFlightFetches = Math.max(0, instance.inFlightFetches - 1);
            if (instance.inFlightFetches === 0) armStartupTimeout(instance, STARTUP_TIMEOUT_MS);
          }
        }
      }
      case 'player-command': {
        requireGrant('player.control');
        const command = parsePluginPlayerCommand(message.command);
        if (!command) throw new Error('Invalid player command');
        // Auto Slow-Mo 1.0 uses setSpeed in pairs. Never persist its temporary rate.
        if (pluginId === 'auto-slow-mo' && instance.draft.version === '1.0.0' && command.type === 'set-speed') {
          if (!PLAYBACK_RATES.includes(command.rate) || !isCurrentNativeReview(bridge.review)) return false;
          if (instance.legacySpeed !== undefined) {
            if (command.rate !== instance.legacySpeed) return false;
            instance.legacySpeed = undefined;
            return setTemporarySpeed(pluginId, null);
          }
          const previous = bridge.review.video.playbackRate;
          if (!setTemporarySpeed(pluginId, command.rate)) return false;
          instance.legacySpeed = previous;
          return true;
        }
        return bridge.runPlayerCommand(command);
      }
      case 'review-command': {
        const command = message.command;
        if (!isObject(command) || typeof command.type !== 'string') throw new Error('Invalid review command');
        if (bridge.review.viewOnly) return false;
        if (command.type !== 'set-verdicts') requireGrant('review.submit');
        if (command.type === 'set-verdicts' || (command.type === 'submit' && command.badClip !== true)) requireGrant('review.write');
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

  function handleSandboxMessage(instance: Instance, data: unknown) {
    const { draft: plugin, port } = instance;
    const { id: pluginId, permissions = [] } = plugin;
    if (disposed || !port || instances.get(pluginId) !== instance || !isObject(data)) return;
    if (data.type === 'sandbox-ready' && !instance.ready) {
      instance.ready = true;
      const events = [...lastEvents].flatMap(([event, payload]) => {
        const filtered = allowedEvent(permissions, event, payload);
        return filtered === undefined ? [] : [[event, filtered]];
      });
      const { name, version, source, apiVersion = 1 } = plugin;
      port.postMessage({ type: 'start-plugin', plugin: { id: pluginId, name, version, source, apiVersion }, events });
      return;
    }
    if (!instance.ready || data.pluginId !== pluginId) return;

    switch (data.type) {
      case 'rpc': {
        const { requestId, action } = data;
        if (typeof requestId !== 'number' || typeof action !== 'string') return;
        void handleRpc(instance, action, data).then(
          value => port.postMessage({ type: 'rpc-result', requestId, ok: true, value }),
          error => {
            if (instances.get(pluginId) !== instance) return;
            const reason = error instanceof Error ? error.message : String(error);
            log(pluginId, reason, true);
            port.postMessage({ type: 'rpc-result', requestId, ok: false, error: reason });
          },
        );
        break;
      }
      case 'plugin-status': {
        window.clearTimeout(instance.timeout);
        instance.timeout = 0;
        if (data.state === 'error') {
          fail(instance, typeof data.error === 'string' ? data.error : 'Plugin error');
          return;
        }
        deleteFailure(pluginId);
        deleteAutoDisabled(pluginId);
        statuses[pluginId] = { state: 'running' };
        emitSnapshot();
        break;
      }
      case 'set-card': {
        if (!permissions.includes('ui.cards')) return log(pluginId, 'Permission denied: ui.cards', true);
        const card = sanitizeCard(pluginId, plugin.name, data.card);
        if (!card) return;
        const cardKey = `${pluginId}:${card.slot}`;
        const prev = cards.get(cardKey);
        if (prev && JSON.stringify(prev) === JSON.stringify(card)) return;
        cards.set(cardKey, card);
        emitSnapshot();
        break;
      }
      case 'clear-card': {
        const slot = data.slot === 'review' || data.slot === 'statistics' ? data.slot : 'metrics';
        if (cards.delete(`${pluginId}:${slot}`)) emitSnapshot();
        break;
      }
      case 'set-css': {
        if (!permissions.includes('ui.styles')) return log(pluginId, 'Permission denied: ui.styles', true);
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
        if (!Array.isArray(data.args)) return;
        log(pluginId, data.args.slice(0, 12).map(value => {
          try { return typeof value === 'string' ? value : JSON.stringify(value); } catch { return '[…]'; }
        }).join(' '));
        console.info(`[vacnet-plugin:${pluginId}]`, logs[0]?.text);
        break;
      }
    }
  }

  function mount(draft: StoredPluginDraft, allowRecovery = true) {
    if (disposed || !isExtensionContextValid()) return;
    const instance: Instance = { draft, ready: false, timeout: 0, inFlightFetches: 0 };
    instances.set(draft.id, instance);
    armStartupTimeout(instance, STARTUP_TIMEOUT_MS);
    const builtinTool = parseBuiltinToolScript(draft);
    if (builtinTool) {
      void (async () => {
        try {
          if (builtinTool.fields.length) {
            await defineSettings(instance, builtinTool.fields);
            if (instances.get(draft.id) !== instance) return;
          }
          activateTool(instance, builtinTool.id);
          window.clearTimeout(instance.timeout);
          instance.timeout = 0;
          instance.ready = true;
          deleteFailure(draft.id);
          deleteAutoDisabled(draft.id);
          statuses[draft.id] = { state: 'running' };
          emitSnapshot();
        } catch (error) {
          fail(instance, error instanceof Error ? error.message : String(error));
        }
      })();
      return;
    }
    if (import.meta.env.FIREFOX) {
      const channel = new MessageChannel();
      instance.port = channel.port1;
      channel.port1.onmessage = event => handleSandboxMessage(instance, event.data);
      instance.dispose = connectFirefoxSandbox(channel.port2, error => fail(instance, error));
      return;
    }
    const doc = bridge.review.layout.ownerDocument;
    const host = doc.createElement('div');
    host.hidden = true;
    const shadow = host.attachShadow({ mode: 'closed' });
    const iframe = doc.createElement('iframe');
    iframe.title = 'VacNet++ Plugin Sandbox';
    iframe.src = browser.runtime.getURL(SANDBOX_PATH as never);
    instance.dispose = () => host.remove();
    iframe.addEventListener('load', () => {
      if (instances.get(draft.id) !== instance) return;
      if (instance.port) {
        // Never send a new port to a navigated document. Only replay known
        // bundled code, once, in a fresh frame with a fresh startup timeout.
        if (!allowRecovery || !isCurrentBundledCopy(draft) || !isExtensionContextValid()) {
          return fail(instance, 'Sandbox navigated');
        }
        unmount(draft.id);
        delete statuses[draft.id];
        mount(draft, false);
        emitSnapshot();
        return;
      }
      const channel = new MessageChannel();
      instance.port = channel.port1;
      channel.port1.onmessage = event => handleSandboxMessage(instance, event.data);
      iframe.contentWindow?.postMessage({ type: 'vacnet-sandbox-init' }, '*', [channel.port2]);
    });
    shadow.append(iframe);
    doc.body.append(host);
  }

  function deliver(id: string, event: PluginEventName, payload: unknown) {
    const instance = instances.get(id);
    if (!instance?.ready) return;
    const filtered = allowedEvent(instance.draft.permissions ?? [], event, payload);
    if (filtered !== undefined) instance.port?.postMessage({ type: 'emit-event', event, payload: filtered, targetPluginId: id });
  }

  function emitEvent(event: PluginEventName, payload: unknown) {
    if (PLUGIN_STATE_EVENTS.has(event)) lastEvents.set(event, payload);
    for (const id of instances.keys()) deliver(id, event, payload);
  }

  async function reload(checkUpdates = false) {
    const seq = ++generation;
    try {
      let drafts = await readPluginDrafts();
      if (disposed || seq !== generation) return;
      if (checkUpdates) {
        const changed = await updateStorePlugins(drafts, bridge.getLocale(), undefined, undefined, { mode: 'builtin' });
        if (disposed || seq !== generation) return;
        if (changed) {
          drafts = await readPluginDrafts();
          if (disposed || seq !== generation) return;
        }
        void updateStorePlugins(drafts, bridge.getLocale(), undefined, undefined, { mode: 'remote' });
      }
      for (const [id, instance] of instances) {
        const next = drafts.find(item => item.id === id);
        if (!next?.permissions || next.reviewPermissions || next.enabled === false || next.revision !== instance.draft.revision) {
          unmount(id, { graceful: Boolean(next) });
          delete statuses[id];
          deleteFailure(id);
          sessionData.delete(id);
        }
      }
      for (const id of Object.keys(statuses)) {
        if (!drafts.some(item => item.id === id)) {
          delete statuses[id];
          deleteFailure(id);
          deleteAutoDisabled(id);
          sessionData.delete(id);
        }
      }
      for (const draft of drafts) {
        if (draft.enabled === false || !draft.permissions || draft.reviewPermissions) {
          const autoError = autoDisabledErrors.get(draft.id);
          if (autoError && autoError.fingerprint === exportPackage(draft)) {
            statuses[draft.id] = { state: 'disabled', error: autoError.error };
          } else {
            if (autoError) deleteAutoDisabled(draft.id);
            statuses[draft.id] = { state: 'disabled' };
          }
        } else {
          deleteAutoDisabled(draft.id);
          if (!instances.has(draft.id)) {
            delete statuses[draft.id];
            mount(draft);
          }
        }
      }
      emitSnapshot();
    } catch (error) {
      log('VacNet++', String(error), true);
    }
  }

  const stopListening = listenStorageChanges((changes, area) => {
    if (area !== 'local') return;
    const keys = Object.keys(changes);
    const changedDraftIds = new Set(
      keys.filter((key) => key.startsWith(PLUGIN_DRAFT_PREFIX)).map((key) => key.slice(PLUGIN_DRAFT_PREFIX.length)),
    );
    if (changedDraftIds.size > 0) {
      void reload();
    }
    for (const key of keys) {
      if (!key.startsWith(PLUGIN_SETTINGS_PREFIX)) continue;
      const pluginId = key.slice(PLUGIN_SETTINGS_PREFIX.length);
      if (changedDraftIds.has(pluginId)) continue;
      const nextRaw = changes[key]?.newValue;
      if (!isObject(nextRaw)) {
        const schema = settingSchemas[pluginId];
        if (schema) {
          settingWriteSeq[pluginId] = (settingWriteSeq[pluginId] ?? 0) + 1;
          const defaults = mergeSettingValues(schema, {});
          settingValues[pluginId] = defaults;
          instances.get(pluginId)?.tool?.update();
          emitSnapshot();
          deliver(pluginId, 'settings-changed', { pluginId, values: { ...defaults } });
        } else if (settingValues[pluginId]) {
          settingWriteSeq[pluginId] = (settingWriteSeq[pluginId] ?? 0) + 1;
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
        settingWriteSeq[pluginId] = (settingWriteSeq[pluginId] ?? 0) + 1;
        settingValues[pluginId] = merged;
        instances.get(pluginId)?.tool?.update();
        emitSnapshot();
        deliver(pluginId, 'settings-changed', { pluginId, values: { ...merged } });
      }
    }
  });
  const updateTimer = window.setInterval(() => void reload(true), 3600000);
  void reload(true);

  return {
    emitEvent,
    clearLogs() { logs = []; emitSnapshot(); },
    restart(id: string) {
      const instance = instances.get(id);
      if (!instance) return;
      unmount(id, { graceful: true });
      delete statuses[id];
      mount(instance.draft);
      emitSnapshot();
    },
    previewSettingValue(pluginId: string, key: string, value: PluginSettingValue): boolean {
      const schema = settingSchemas[pluginId];
      const field = schema?.find((entry) => entry.key === key);
      if (!schema || !field || field.type === 'hotkey') return false;
      const current = settingValues[pluginId] ?? {};
      const next = mergeSettingValues(schema, { ...current, [key]: value });
      settingValues[pluginId] = next;
      instances.get(pluginId)?.tool?.update();
      deliver(pluginId, 'settings-changed', { pluginId, values: { ...next } });
      emitSnapshot();
      return true;
    },
    async updateSettingValue(pluginId: string, key: string, value: PluginSettingValue): Promise<boolean> {
      const schema = settingSchemas[pluginId];
      if (!schema || !schema.some((field) => field.key === key)) return false;
      if (pluginId === 'daily-goal' && key === 'target' && !isGoal(value)) {
        emitSnapshot();
        return false;
      }
      const current = settingValues[pluginId] ?? {};
      const candidate = { ...current, [key]: value };
      const next = mergeSettingValues(schema, candidate);
      const hotkeyKeys = schema.filter((field) => field.type === 'hotkey').map((field) => field.key);
      if (hotkeyKeys.length > 1) {
        const assigned = hotkeyKeys.map((hotkeyKey) => next[hotkeyKey]);
        if (new Set(assigned).size < assigned.length) {
          bridge.notify(bridge.getDuplicate());
          emitSnapshot();
          return false;
        }
      }
      const sanitizedValue = next[key];
      if (sanitizedValue === undefined) return false;
      settingValues[pluginId] = next;
      const seq = (settingWriteSeq[pluginId] = (settingWriteSeq[pluginId] ?? 0) + 1);
      emitSnapshot();
      const instance = instances.get(pluginId);
      const result = await sendRuntimeMessage<{ ok: boolean }>({
        channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-settings-set', pluginId, values: { [key]: sanitizedValue },
      });
      if (instance !== instances.get(pluginId) || settingWriteSeq[pluginId] !== seq) return false;
      if (!result?.ok) {
        settingValues[pluginId] = current;
        log(pluginId, 'Settings write failed', true);
        emitSnapshot();
        return false;
      }
      instance?.tool?.update();
      deliver(pluginId, 'settings-changed', { pluginId, values: { ...settingValues[pluginId] } });
      return true;
    },
    triggerCardAction(pluginId: string, key: string, input?: string) {
      deliver(pluginId, 'card-action', { pluginId, key, input });
    },
    destroy() {
      disposed = true;
      window.clearInterval(updateTimer);
      stopListening();
      for (const id of instances.keys()) unmount(id);
      for (const finalize of [...retiring]) finalize();
      player.destroy();
    },
  };
}
