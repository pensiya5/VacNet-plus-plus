import { failure, success, type Result } from '../../domain/result';
import type { StorageArea } from '../../storage/repository';

export interface PluginDraft {
  id: string;
  name: string;
  version: string;
  source: string;
  enabled?: boolean;
}
export interface StoredPluginDraft extends PluginDraft { revision?: string }

export const PLUGIN_DRAFT_PREFIX = 'vacnet.live.plugin-draft.';
export const PLUGIN_DATA_PREFIX = 'vacnet.live.plugin-data.';
export const PLUGIN_SETTINGS_PREFIX = 'vacnet.live.plugin-settings.';
export const PLUGIN_DRAFT_CHANNEL = 'vacnet-live-plugin-draft';
export const MAX_PLUGIN_DRAFT_BYTES = 256 * 1024;
export const MAX_PLUGINS = 20;

type PluginDraftCommand =
  | { type: 'save-draft'; draft: PluginDraft; expected?: StoredPluginDraft }
  | { type: 'delete-draft'; expected: StoredPluginDraft };
export type PluginDraftRequest = { channel: typeof PLUGIN_DRAFT_CHANNEL } & PluginDraftCommand;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isPluginDraft(value: unknown): value is PluginDraft {
  if (!isObject(value)) return false;
  const { id, name, version, source, enabled } = value;
  return typeof id === 'string' && id.length <= 36 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)
    && typeof name === 'string' && name.trim().length > 0 && name.length <= 60
    && typeof version === 'string' && version.trim().length > 0 && version.length <= 20
    && typeof source === 'string' && source.length <= MAX_PLUGIN_DRAFT_BYTES
    && new TextEncoder().encode(source).byteLength <= MAX_PLUGIN_DRAFT_BYTES
    && (enabled === undefined || typeof enabled === 'boolean');
}

export function isStoredPluginDraft(value: unknown): value is StoredPluginDraft {
  if (!isObject(value)) return false;
  const { revision } = value;
  return (revision === undefined || (typeof revision === 'string'
    && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(revision))) && isPluginDraft(value);
}

export function parsePluginDraftRequest(value: unknown): PluginDraftCommand | null {
  if (!isObject(value) || value.channel !== PLUGIN_DRAFT_CHANNEL) return null;
  const { type, expected, draft } = value;
  if (expected !== undefined && !isStoredPluginDraft(expected)) return null;
  if (type === 'delete-draft') return expected ? { type, expected } : null;
  if (type !== 'save-draft' || !isPluginDraft(draft) || (expected && expected.id !== draft.id)) return null;
  const { id, name, version, source, enabled } = draft;
  return {
    type,
    draft: { id, name, version, source, ...(typeof enabled === 'boolean' ? { enabled } : {}) },
    expected,
  };
}

export function createPluginDraftWriter(
  storage: StorageArea & { remove(key: string): Promise<void>; getKeys?: () => Promise<string[]> },
) {
  let queue = Promise.resolve();

  return (command: PluginDraftCommand): Promise<Result<void, 'conflict' | 'limit' | 'storage'>> => {
    const pending = queue.then(async (): Promise<Result<void, 'conflict' | 'limit'>> => {
      const { expected } = command;
      const id = command.type === 'save-draft' ? command.draft.id : command.expected.id;
      const key = PLUGIN_DRAFT_PREFIX + id;
      const stored = await storage.get(key);
      const current = stored[key];
      if (expected) {
        if (!isStoredPluginDraft(current) || current.id !== expected.id || current.revision !== expected.revision
          || current.name !== expected.name || current.version !== expected.version || current.source !== expected.source
          || (current.enabled ?? true) !== (expected.enabled ?? true)) {
          return failure('conflict');
        }
      } else if (Object.hasOwn(stored, key)) {
        return failure('conflict');
      } else if (typeof storage.getKeys === 'function') {
        const keys = (await storage.getKeys()).filter((candidate) => candidate.startsWith(PLUGIN_DRAFT_PREFIX));
        if (keys.length >= MAX_PLUGINS) return failure('limit');
      }

      if (command.type === 'save-draft') {
        await storage.set({ [key]: { ...command.draft, revision: crypto.randomUUID() } });
      } else {
        await Promise.all([
          storage.remove(key),
          storage.remove(PLUGIN_DATA_PREFIX + id).catch(() => {}),
          storage.remove(PLUGIN_SETTINGS_PREFIX + id).catch(() => {}),
        ]);
      }
      return success(undefined);
    });
    queue = pending.then(() => undefined, () => undefined);
    return pending.catch(() => failure('storage'));
  };
}
