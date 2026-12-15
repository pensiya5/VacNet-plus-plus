import { limitHistory } from '../domain/history';
import type { StorageState } from './schema';
import { parseStorageState } from './schema';

export const STORAGE_STATE_KEY = 'vacnet.state.v1';
export const LIVE_STORAGE_STATE_KEY = 'vacnet.live.state.v1';

export interface StorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface StorageRepository {
  readRaw(): Promise<unknown>;
  write(next: StorageState): Promise<void>;
}

export function createStorageRepository(area: StorageArea, key = STORAGE_STATE_KEY): StorageRepository {
  return {
    async readRaw() {
      const items = await area.get(key);
      return items[key];
    },
    async write(next) {
      const parsed = parseStorageState({ ...next, history: limitHistory(next.history) });
      if (!parsed.ok) throw new TypeError(parsed.error.message);
      await area.set({ [key]: parsed.value });
    },
  };
}
