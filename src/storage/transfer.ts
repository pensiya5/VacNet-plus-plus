import { failure, success, type Result } from '../domain/result';
import { DEFAULT_PLAYER_PREFERENCES } from '../player/playerState';
import { migrateState } from './migrations';
import { readHistoryV4 } from './historyV4';
import { defaultStorageState, type StorageState } from './schema';

export const MAX_IMPORT_BYTES = 4 * 1024 * 1024;
const MAX_EXTRA_BACKUP_BYTES = 2 * 1024 * 1024;
// The 1,000 stored reviews and nine presets each have room for an ordinary entry.
const STANDARD_ENTRY_BYTES = 1024;
const encoder = new TextEncoder();

type ImportError =
  | { code: 'too-large'; message: string }
  | { code: 'invalid-json'; message: string }
  | { code: 'invalid-data'; message: string };

export function parseImport(text: string): Result<StorageState & { historyOnly?: true }, ImportError> {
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
  });
}

export function exportStorageState(state: StorageState): string {
  return JSON.stringify(state);
}
