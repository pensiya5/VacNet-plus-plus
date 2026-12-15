import { browser } from 'wxt/browser';
import { createStorageRepository, LIVE_STORAGE_STATE_KEY } from './repository';

/** Local extension storage adapter; no data leaves the browser. */
export const liveStorageRepository = createStorageRepository(browser.storage.local, LIVE_STORAGE_STATE_KEY);
