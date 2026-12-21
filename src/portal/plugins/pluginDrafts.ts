import { failure, success, type Result } from '../../domain/result';
import { LIVE_STORAGE_STATE_KEY, type StorageArea } from '../../storage/repository';
import { GOAL_PROGRESS_KEY, isGoal, isGoalStreak } from '../../domain/dailyGoal';
import { validPermissions, type Permission } from './pluginPermissions';
import { storeSource } from './storeProtocol';

export interface PluginDraft {
  author?: string;
  description?: string;
  apiVersion?: 1 | 2;
  permissions?: Permission[];
  id: string;
  name: string;
  version: string;
  source: string;
  enabled?: boolean;
}
export interface StoredPluginDraft extends PluginDraft { revision?: string; store?: string; reviewPermissions?: true }

export const PLUGIN_DRAFT_PREFIX = 'vacnet.live.plugin-draft.';
export const PLUGIN_ASSET_PREFIX = 'vacnet.live.plugin-asset.';
export const PLUGIN_DATA_PREFIX = 'vacnet.live.plugin-data.';
export const PLUGIN_SETTINGS_PREFIX = 'vacnet.live.plugin-settings.';
export const PLUGIN_DRAFT_CHANNEL = 'vacnet-live-plugin-draft';
export const MAX_PLUGIN_DRAFT_BYTES = 256 * 1024;

type PluginDraftCommand =
  | { type: 'reset-draft'; expected: StoredPluginDraft }
  | { type: 'save-draft'; store?: string; settings?: Record<string, string | boolean | number>; draft: PluginDraft; expected?: StoredPluginDraft }
  | { type: 'delete-draft'; expected: StoredPluginDraft };
export type PluginDraftRequest = { channel: typeof PLUGIN_DRAFT_CHANNEL } & PluginDraftCommand;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function pluginAssetStorageKey(id: string, assetKey?: string) {
  return assetKey && assetKey !== 'asset' ? PLUGIN_ASSET_PREFIX + id + '.' + assetKey : PLUGIN_ASSET_PREFIX + id;
}

export async function listStorageKeys(
  storage: StorageArea & { getKeys?: () => Promise<string[]> },
): Promise<string[]> {
  if (typeof storage.getKeys === 'function') return storage.getKeys();
  const all = await (storage.get as (keys?: string | string[] | null) => Promise<Record<string, unknown>>)(null);
  return isObject(all) ? Object.keys(all) : [];
}

export function isPluginDraft(value: unknown): value is PluginDraft {
  if (!isObject(value)) return false;
  const { id, name, version, source, enabled } = value;
  return typeof id === 'string' && id.length <= 36 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)
    && typeof name === 'string' && name.trim().length > 0 && name.length <= 60
    && typeof version === 'string' && version.trim().length > 0 && version.length <= 20
    && typeof source === 'string' && source.length <= MAX_PLUGIN_DRAFT_BYTES
    && new TextEncoder().encode(source).byteLength <= MAX_PLUGIN_DRAFT_BYTES
    && (value.author === undefined || (typeof value.author === 'string' && value.author.length <= 60))
    && (value.description === undefined || (typeof value.description === 'string' && value.description.length <= 300))
    && (value.apiVersion === undefined || value.apiVersion === 1 || value.apiVersion === 2)
    && (value.permissions === undefined || (validPermissions(value.permissions)
      && value.permissions.every(key => !key.startsWith('tool.') || key === 'tool.' + id)))
    && (enabled === undefined || typeof enabled === 'boolean');
}

export function isStoredPluginDraft(value: unknown): value is StoredPluginDraft {
  if (!isObject(value)) return false;
  const { revision, store, reviewPermissions } = value;
  return (revision === undefined || (typeof revision === 'string'
    && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(revision)))
    && (store === undefined || store === 'builtin' || storeSource(store))
    && (reviewPermissions === undefined || reviewPermissions === true)
    && isPluginDraft(value);
}

export function parsePluginDraftRequest(value: unknown): PluginDraftCommand | null {
  if (!isObject(value) || value.channel !== PLUGIN_DRAFT_CHANNEL) return null;
  const { type, expected, draft } = value;
  if (expected !== undefined && !isStoredPluginDraft(expected)) return null;
  if (type === 'delete-draft' || type === 'reset-draft') return expected ? { type, expected } : null;
  if (type !== 'save-draft' || !isPluginDraft(draft) || (expected && expected.id !== draft.id)) return null;
  const { id, name, version, source, enabled, author, description, permissions, apiVersion } = draft;
  const settings = value.settings;
  const store = value.store;
  if (store !== undefined && store !== 'builtin' && !storeSource(store)) return null;
  if (settings !== undefined && (expected || !validSettings(settings))) return null;
  return {
    type,
    draft: { id, name, version, source, ...(typeof enabled === 'boolean' ? { enabled } : {}),
      ...(author ? { author } : {}), ...(description ? { description } : {}),
      ...(apiVersion ? { apiVersion } : {}), ...(permissions ? { permissions } : {}) },
    ...(settings ? { settings } : {}),
    ...(store ? { store } : {}),
    expected,
  };
}

export function validSettings(value: unknown): value is Record<string, boolean | string | number> {
  return isObject(value) && Object.keys(value).length <= 100 && Object.entries(value).every(([key, item]) =>
    /^[a-z0-9][a-z0-9._-]{0,47}$/.test(key) && (typeof item === 'boolean' || typeof item === 'string'
      || (typeof item === 'number' && Number.isFinite(item))))
    && new TextEncoder().encode(JSON.stringify(value)).byteLength <= 16 * 1024;
}

export function parsePackage(text: string) {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!isObject(raw) || !validPermissions(raw.permissions) || (raw.apiVersion !== 1 && raw.apiVersion !== 2)) return null;
  const parsed = parsePluginDraftRequest({ channel: PLUGIN_DRAFT_CHANNEL, type: 'save-draft',
    draft: { ...raw, enabled: true }, settings: raw.settings });
  return parsed?.type === 'save-draft' ? parsed : null;
}

export function exportPackage(item: PluginDraft, settings?: unknown) {
  const { id, name, version, author, description, source, permissions, apiVersion } = item;
  return JSON.stringify({ id, name, version, author, description, apiVersion: apiVersion ?? 1,
    permissions: permissions ?? [], source, ...(validSettings(settings) ? { settings } : {}) }, null, 2);
}

// Preserve the pre-plugin goal once. Reset and reinstall must not restore old settings.
async function migrateDailyGoal(storage: StorageArea): Promise<Record<string, unknown>> {
  const marker = 'vacnet.goal.migrated';
  if ((await storage.get(marker))[marker]) return {};
  const initial: Record<string, unknown> = { [marker]: true };
  const state = (await storage.get(LIVE_STORAGE_STATE_KEY))[LIVE_STORAGE_STATE_KEY];
  if (!isObject(state)) return initial;
  if (isObject(state.settings) && isGoal(state.settings.dailyGoal)) {
    initial[PLUGIN_SETTINGS_PREFIX + 'daily-goal'] = { target: state.settings.dailyGoal };
  }
  if (isGoalStreak(state.goalStreak)) {
    const notice = (await storage.get(GOAL_PROGRESS_KEY))[GOAL_PROGRESS_KEY];
    initial[GOAL_PROGRESS_KEY] = { ...(isObject(notice) ? notice : {}), streak: state.goalStreak };
  }
  return initial;
}

export type PluginStorageQueue = <T>(pluginId: string, op: () => Promise<T>) => Promise<T>;

export function createPluginStorageQueue(): PluginStorageQueue {
  const queues = new Map<string, Promise<void>>();
  return <T>(pluginId: string, op: () => Promise<T>): Promise<T> => {
    const previous = queues.get(pluginId) ?? Promise.resolve();
    const pending = previous.then(op);
    const tail = pending.then(() => undefined, () => undefined);
    queues.set(pluginId, tail);
    void tail.then(() => { if (queues.get(pluginId) === tail) queues.delete(pluginId); });
    return pending;
  };
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function removePluginAssets(
  storage: StorageArea & { remove(key: string): Promise<void>; getKeys?: () => Promise<string[]> },
  id: string,
) {
  const exact = PLUGIN_ASSET_PREFIX + id;
  const prefix = exact + '.';
  const listed = (await listStorageKeys(storage)).filter((candidate) => candidate === exact || candidate.startsWith(prefix));
  const keys = listed.length ? listed : [exact];
  await Promise.all(keys.map((assetKey) => storage.remove(assetKey).catch(() => {})));
}

export function createPluginDraftWriter(
  storage: StorageArea & { remove(key: string): Promise<void>; getKeys?: () => Promise<string[]> },
  enqueue: PluginStorageQueue = createPluginStorageQueue(),
) {
  return (command: PluginDraftCommand): Promise<Result<void, 'conflict' | 'storage'>> => {
    const id = command.type === 'save-draft' ? command.draft.id : command.expected.id;
    return enqueue(id, async (): Promise<Result<void, 'conflict' | 'storage'>> => {
      try {
        const { expected } = command;
        const key = PLUGIN_DRAFT_PREFIX + id;
        const stored = await storage.get(key);
        const current = stored[key];
        if (expected) {
          if (!isStoredPluginDraft(current) || current.id !== expected.id || current.revision !== expected.revision
            || current.author !== expected.author || current.apiVersion !== expected.apiVersion
            || current.description !== expected.description || JSON.stringify(current.permissions) !== JSON.stringify(expected.permissions)
            || current.name !== expected.name || current.version !== expected.version || current.source !== expected.source
            || (current.enabled ?? true) !== (expected.enabled ?? true)) {
            return failure('conflict');
          }
        } else if (Object.hasOwn(stored, key)) {
          return failure('conflict');
        }

        if (command.type === 'save-draft') {
          const initial = !expected && id === 'daily-goal' && command.draft.permissions?.includes('tool.daily-goal')
            ? await migrateDailyGoal(storage) : {};
          // A local edit detaches the copy from its catalog. Toggling it does not.
          const unchanged = expected && exportPackage(expected) === exportPackage(command.draft);
          const store = command.store ?? (unchanged && isStoredPluginDraft(current) ? current.store : undefined);
          const registering = unchanged && command.store && !expected?.store && expected?.enabled === command.draft.enabled;
          const revision = registering && expected?.revision ? expected.revision : crypto.randomUUID();
          await storage.set({ ...initial, [key]: { ...command.draft, ...(store ? { store } : {}), revision },
            ...(command.settings ? { [PLUGIN_SETTINGS_PREFIX + id]: command.settings } : {}) });
        } else if (command.type === 'reset-draft') {
          if (id === 'daily-goal') await storage.remove(GOAL_PROGRESS_KEY);
          await removePluginAssets(storage, id);
          await storage.remove(PLUGIN_DATA_PREFIX + id);
          await storage.remove(PLUGIN_SETTINGS_PREFIX + id);
          const { revision: _revision, store: currentStore, reviewPermissions, ...base } = current as StoredPluginDraft;
          await storage.set({
            [key]: {
              ...base,
              ...(currentStore ? { store: currentStore } : {}),
              ...(reviewPermissions ? { reviewPermissions: true as const } : {}),
              revision: crypto.randomUUID(),
            },
          });
        } else {
          await Promise.all([
            storage.remove(key),
            ...(id === 'daily-goal' ? [storage.remove(GOAL_PROGRESS_KEY)] : []),
            removePluginAssets(storage, id),
            storage.remove(PLUGIN_DATA_PREFIX + id).catch(() => {}),
            storage.remove(PLUGIN_SETTINGS_PREFIX + id).catch(() => {}),
          ]);
        }
        return success(undefined);
      } catch {
        return failure('storage');
      }
    });
  };
}
