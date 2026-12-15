import { version } from '../../../package.json';
import { describe, expect, it, vi } from 'vitest';

const mockState = {
  contextAlive: true,
  manifest: { version: '5.0.0.2', version_name: '5.0.0-alpha.2' },
  addListener: vi.fn(),
  removeListener: vi.fn(),
  sendMessage: vi.fn(),
};

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      get id() {
        if (!mockState.contextAlive) throw new Error('Extension context invalidated.');
        return 'test-extension-id';
      },
      getManifest() {
        if (!mockState.contextAlive) throw new Error('Extension context invalidated.');
        return mockState.manifest;
      },
      sendMessage: (...args: unknown[]) => mockState.sendMessage(...args),
    },
    storage: {
      onChanged: {
        addListener: (...args: unknown[]) => mockState.addListener(...args),
        removeListener: (...args: unknown[]) => mockState.removeListener(...args),
      },
    },
  },
}));

import {
  isExtensionContextValid, listenStorageChanges, readExtensionVersion, requestLiveReview, sendRuntimeMessage,
} from '../../../src/portal/browserReview';

describe('browserReview extension context invalidation guards', () => {
  it('swallows synchronous Extension context invalidated errors on sendMessage and storage listener cleanup', async () => {
    const invalidated = () => {
      throw new Error('Extension context invalidated.');
    };

    mockState.contextAlive = true;
    mockState.addListener.mockClear();
    mockState.removeListener.mockImplementation(invalidated);
    mockState.sendMessage.mockImplementation(invalidated);

    expect(isExtensionContextValid()).toBe(true);
    expect(readExtensionVersion()).toBe('5.0.0-alpha.2');
    const stop = listenStorageChanges(() => {});
    expect(mockState.addListener).toHaveBeenCalledTimes(1);

    // Synchronous throw inside sendMessage resolves cleanly without unhandled throw.
    await expect(sendRuntimeMessage({ type: 'ping' })).resolves.toBeUndefined();
    await expect(requestLiveReview({ type: 'load-state' })).resolves.toEqual({ ok: false, error: 'storage' });

    // Even if removeListener throws before runtime.id flips, cleanup never throws.
    expect(() => stop()).not.toThrow();
    expect(mockState.removeListener).toHaveBeenCalledTimes(1);

    // Once context invalidates, listeners, manifest reads, and messages short-circuit without throwing.
    mockState.contextAlive = false;
    expect(isExtensionContextValid()).toBe(false);
    expect(readExtensionVersion()).toBe(version);
    expect(readExtensionVersion('5.0.0.2')).toBe('5.0.0.2');
    const noopStop = listenStorageChanges(() => {});
    expect(() => noopStop()).not.toThrow();
  });
});
