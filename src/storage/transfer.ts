import { failure, success, type Result } from '../domain/result';
import { DEFAULT_PLAYER_PREFERENCES } from '../player/playerState';
import { isPluginDraft, validSettings, type PluginDraft } from '../portal/plugins/pluginDrafts';
import { SENSITIVE_PERMISSIONS } from '../portal/plugins/pluginPermissions';
import type { PluginSettingValue } from '../portal/plugins/pluginTypes';
import { migrateState } from './migrations';
import { readHistoryV4 } from './historyV4';
import { defaultStorageState, type StorageState } from './schema';

export const MAX_IMPORT_BYTES = 4 * 1024 * 1024;
const MAX_EXTRA_BACKUP_BYTES = 2 * 1024 * 1024;
// The 1,000 stored reviews and nine presets each have room for an ordinary entry.
const STANDARD_ENTRY_BYTES = 1024;
const encoder = new TextEncoder();

export interface BackupPluginEntry {
  draft: PluginDraft;
  settings?: Record<string, PluginSettingValue>;
  reviewPermissions?: true;
}

type ImportError =
  | { code: 'too-large'; message: string }
  | { code: 'invalid-json'; message: string }
  | { code: 'invalid-data'; message: string };

function parseBackupPlugins(raw: unknown): Result<BackupPluginEntry[] | undefined, ImportError> {
  if (raw === undefined) return success(undefined);
  if (!Array.isArray(raw)) {
    return failure({ code: 'invalid-data', message: 'Invalid plugins list in backup.' });
  }
  const seen = new Set<string>();
  const plugins: BackupPluginEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return failure({ code: 'invalid-data', message: 'Invalid plugin entry in backup.' });
    }
    const candidate = item as Record<string, unknown>;
    if (!isPluginDraft(candidate.draft) || seen.has(candidate.draft.id)) {
      return failure({ code: 'invalid-data', message: 'Invalid plugin draft in backup.' });
    }
    if (candidate.settings !== undefined && !validSettings(candidate.settings)) {
      return failure({ code: 'invalid-data', message: 'Invalid plugin settings in backup.' });
    }
    seen.add(candidate.draft.id);
    const { id, name, version, source, enabled, author, description, apiVersion, permissions } = candidate.draft;
    const hadSensitive = Boolean(permissions?.some((grant) => SENSITIVE_PERMISSIONS.includes(grant)));
    const safePermissions = permissions?.filter((grant) => !SENSITIVE_PERMISSIONS.includes(grant));
    const sanitizedDraft: PluginDraft = {
      id, name, version, source,
      ...(author !== undefined ? { author } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(apiVersion !== undefined ? { apiVersion } : {}),
      ...(safePermissions !== undefined ? { permissions: safePermissions } : {}),
      enabled: hadSensitive ? false : (enabled ?? true),
    };
    plugins.push({
      draft: sanitizedDraft,
      ...(hadSensitive ? { reviewPermissions: true as const } : {}),
      ...(candidate.settings !== undefined ? { settings: { ...candidate.settings } } : {}),
    });
  }
  return success(plugins);
}

export function parseImport(text: string): Result<StorageState & { historyOnly?: true; plugins?: BackupPluginEntry[] }, ImportError> {
  if (text.length > MAX_IMPORT_BYTES || encoder.encode(text).byteLength > MAX_IMPORT_BYTES) {
    return failure({ code: 'too-large', message: 'Import exceeds the 4 MiB file limit.' });
  }

  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return failure({ code: 'invalid-json', message: 'Import is not valid JSON.' });
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return failure({ code: 'invalid-data', message: 'Import must contain a versioned backup object.' });
  }

  if ('version' in input && input.version === 4) {
    const data = readHistoryV4(input);
    return data ? success({ ...defaultStorageState(), ...data, historyOnly: true as const })
      : failure({ code: 'invalid-data', message: 'Invalid v4 clip history.' });
  }
  const migrated = migrateState(input);
  if (!migrated.ok) return failure({ code: 'invalid-data', message: migrated.error.message });
  const parsedPlugins = parseBackupPlugins('plugins' in input ? input.plugins : undefined);
  if (!parsedPlugins.ok) return parsedPlugins;
  try {
    const { history, presets, settings } = migrated.value;
    // Updating ordinary player settings must leave the extra-data budget unchanged.
    const extraPlayerSettings = Object.fromEntries(Object.entries(settings.player)
      .filter(([key]) => !Object.hasOwn(DEFAULT_PLAYER_PREFERENCES, key)));
    let extraBytes = encoder.encode(JSON.stringify(extraPlayerSettings)).byteLength - 2;
    for (const entry of [...history, ...presets]) {
      extraBytes += Math.max(0, encoder.encode(JSON.stringify(entry)).byteLength - STANDARD_ENTRY_BYTES);
    }
    if (extraBytes > MAX_EXTRA_BACKUP_BYTES) {
      return failure({ code: 'too-large', message: 'Backup exceeds the size budget for extra data.' });
    }
  } catch {
    return failure({ code: 'invalid-data', message: 'Backup data could not be serialized.' });
  }
  // A file can restore the answers, but cannot grant consent to submit them.
  return success({
    ...migrated.value,
    settings: { ...migrated.value.settings, instantSubmit: false },
    presets: migrated.value.presets.map((preset) => ({ ...preset, instantSubmit: false })),
    ...(parsedPlugins.value !== undefined ? { plugins: parsedPlugins.value } : {}),
  });
}

export function exportStorageState(state: StorageState, plugins?: readonly BackupPluginEntry[]): string {
  return JSON.stringify(plugins !== undefined ? { ...state, plugins } : state);
}
