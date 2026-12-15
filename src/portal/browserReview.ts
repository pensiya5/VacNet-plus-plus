import { browser } from 'wxt/browser';
import { version } from '../../package.json';
import { failure, type Result } from '../domain/result';
import type { LiveCommand } from './reviewProtocol';

export function isExtensionContextValid(): boolean {
  try {
    return Boolean(browser?.runtime?.id);
  } catch {
    return false;
  }
}

export function readExtensionVersion(fallback = version): string {
  try {
    if (!isExtensionContextValid()) return fallback;
    const manifest = browser.runtime.getManifest?.();
    return manifest?.version_name || manifest?.version || fallback;
  } catch {
    return fallback;
  }
}

export async function sendRuntimeMessage<T = unknown>(message: unknown): Promise<T | undefined> {
  try {
    if (!isExtensionContextValid()) return undefined;
    return await browser.runtime.sendMessage(message) as T;
  } catch {
    return undefined;
  }
}

export function listenStorageChanges(
  listener: Parameters<typeof browser.storage.onChanged.addListener>[0],
): () => void {
  try {
    if (!isExtensionContextValid()) return () => {};
    browser.storage.onChanged.addListener(listener);
  } catch {
    return () => {};
  }
  return () => {
    try {
      if (!isExtensionContextValid()) return;
      browser.storage.onChanged.removeListener(listener);
    } catch {
      // Ignore Chromium "Extension context invalidated" throws during extension reload.
    }
  };
}

export async function requestLiveReview<T>(command: LiveCommand): Promise<Result<T, string>> {
  const response = await sendRuntimeMessage<Result<T, string>>({ channel: 'vacnet-live', ...command });
  return response?.ok === true || response?.ok === false ? response : failure('storage');
}
