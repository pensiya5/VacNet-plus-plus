import { failure, success, type Result } from '../domain/result';
import { CURRENT_SCHEMA_VERSION, defaultStorageState, parseStorageState, type StorageState } from './schema';
import type { StorageRepository } from './repository';

export type MigrationError = {
  code: 'invalid-state' | 'unsupported-version';
  message: string;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function migrateState(input: unknown): Result<StorageState, MigrationError> {
  if (input === undefined || input === null) return success(defaultStorageState());
  if (!isObject(input)) {
    return failure({ code: 'invalid-state', message: 'Stored data must be an object.' });
  }

  if (input.schemaVersion === CURRENT_SCHEMA_VERSION) {
    const parsed = parseStorageState(input);
    return parsed.ok
      ? parsed
      : failure({ code: 'invalid-state', message: parsed.error.message });
  }

  if (input.schemaVersion !== 0 && input.schemaVersion !== 1) {
    return failure({ code: 'unsupported-version', message: 'Stored data uses an unsupported schema version.' });
  }

  if ((!isObject(input.settings) && input.schemaVersion === 1)
    || (input.settings !== undefined && !isObject(input.settings))) {
    return failure({ code: 'invalid-state', message: 'Legacy settings are invalid.' });
  }

  const history = input.schemaVersion === 0 ? input.history ?? [] : input.history;
  const previousSettings = isObject(input.settings) ? input.settings : {};
  const legacyState = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    history,
    presets: [],
    settings: {
      locale: input.schemaVersion === 0 ? previousSettings.locale ?? 'ru' : previousSettings.locale,
      instantSubmit: input.schemaVersion === 0 ? previousSettings.instantSubmit ?? false : previousSettings.instantSubmit,
    },
  };
  const parsed = parseStorageState(legacyState);
  return parsed.ok
    ? parsed
    : failure({ code: 'invalid-state', message: parsed.error.message });
}

export async function loadStorageState(
  repository: StorageRepository,
): Promise<Result<StorageState, MigrationError>> {
  const raw = await repository.readRaw();
  const migrated = migrateState(raw);
  if (!migrated.ok) return migrated;

  if (isObject(raw) && raw.schemaVersion !== CURRENT_SCHEMA_VERSION) {
    await repository.write(migrated.value);
  }
  return migrated;
}
