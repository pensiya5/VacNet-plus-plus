import { describe, expect, it } from 'vitest';
import {
  createWelcomeService,
  parseMajorVersion,
  shouldTriggerWelcomeOnInstalled,
  WELCOME_STORAGE_KEY,
  WELCOME_TARGET_MAJOR,
} from '../../../src/domain/welcomeTrigger';
import type { StorageArea } from '../../../src/storage/repository';

function createRawMemoryArea(initial?: Record<string, unknown>) {
  const store = new Map<string, unknown>(Object.entries(initial ?? {}));
  let writes = 0;
  const area: StorageArea = {
    async get(key) {
      return store.has(key) ? { [key]: structuredClone(store.get(key)) } : {};
    },
    async set(items) {
      writes += 1;
      for (const [key, value] of Object.entries(items)) {
        store.set(key, structuredClone(value));
      }
    },
  };
  return {
    area,
    read: () => store.get(WELCOME_STORAGE_KEY),
    getWrites: () => writes,
  };
}

describe('welcomeTrigger', () => {
  it('parses integer major versions cleanly and rejects malformed strings', () => {
    expect(parseMajorVersion('4.7.0')).toBe(4);
    expect(parseMajorVersion('5.0.0.2')).toBe(5);
    expect(parseMajorVersion('5')).toBe(5);
    expect(parseMajorVersion(' 10.2 ')).toBe(10);
    expect(parseMajorVersion(undefined)).toBeNull();
    expect(parseMajorVersion('')).toBeNull();
    expect(parseMajorVersion('5.0-beta')).toBeNull();
    expect(parseMajorVersion('v5.0')).toBeNull();
  });

  it('triggers on first install and upgrades from versions below 5, but never on 5.x updates', () => {
    expect(shouldTriggerWelcomeOnInstalled({ reason: 'install' })).toBe(true);
    expect(shouldTriggerWelcomeOnInstalled({ reason: 'update', previousVersion: '4.7.0' })).toBe(true);
    expect(shouldTriggerWelcomeOnInstalled({ reason: 'update', previousVersion: '4.0' })).toBe(true);
    expect(shouldTriggerWelcomeOnInstalled({ reason: 'update', previousVersion: '3.9.1' })).toBe(true);

    expect(shouldTriggerWelcomeOnInstalled({ reason: 'update', previousVersion: '5.0.0.2' })).toBe(false);
    expect(shouldTriggerWelcomeOnInstalled({ reason: 'update', previousVersion: '5.0' })).toBe(false);
    expect(shouldTriggerWelcomeOnInstalled({ reason: 'update', previousVersion: '5.1.0' })).toBe(false);
    expect(shouldTriggerWelcomeOnInstalled({ reason: 'update', previousVersion: '6.0' })).toBe(false);
    expect(shouldTriggerWelcomeOnInstalled({ reason: 'update', previousVersion: undefined })).toBe(false);
    expect(shouldTriggerWelcomeOnInstalled({ reason: 'update', previousVersion: 'bad' })).toBe(false);
    expect(shouldTriggerWelcomeOnInstalled({ reason: 'chrome_update', previousVersion: '4.7.0' })).toBe(false);
  });

  it('persists pending welcome state on install and pre-v5 upgrades, and stays dismissed on 5.x upgrades', async () => {
    const installMem = createRawMemoryArea();
    const installService = createWelcomeService(installMem.area);
    await expect(installService.handleInstalled({ reason: 'install' })).resolves.toEqual({
      pending: true,
      completedMajor: 0,
      reason: 'install',
    });
    await expect(installService.getStatus()).resolves.toEqual({
      ok: true,
      value: { pending: true, completedMajor: 0, reason: 'install' },
    });
    await expect(installService.dismiss()).resolves.toEqual({
      ok: true,
      value: { pending: false, completedMajor: WELCOME_TARGET_MAJOR },
    });
    // Subsequent 5.0 -> 5.1 update must remain dismissed.
    await expect(installService.handleInstalled({ reason: 'update', previousVersion: '5.0.0.2' })).resolves.toEqual({
      pending: false,
      completedMajor: WELCOME_TARGET_MAJOR,
    });

    const upgradeMem = createRawMemoryArea();
    const upgradeService = createWelcomeService(upgradeMem.area);
    await expect(upgradeService.handleInstalled({ reason: 'update', previousVersion: '4.7.0' })).resolves.toEqual({
      pending: true,
      completedMajor: 0,
      reason: 'upgrade',
    });

    const fiveOneMem = createRawMemoryArea();
    const fiveOneService = createWelcomeService(fiveOneMem.area);
    await expect(fiveOneService.handleInstalled({ reason: 'update', previousVersion: '5.0' })).resolves.toEqual({
      pending: false,
      completedMajor: WELCOME_TARGET_MAJOR,
    });
    expect(fiveOneMem.getWrites()).toBe(1);
  });
});
