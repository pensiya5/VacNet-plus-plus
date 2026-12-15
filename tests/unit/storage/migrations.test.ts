import { expect, it } from 'vitest';
import { loadStorageState } from '../../../src/storage/migrations';
import { createMemoryStorage } from './memoryStorage';

it('retains v1 history and settings while introducing an empty preset collection', async () => {
  const record = {
    recordId: 'r1', completedAt: '2026-10-19T12:00:00Z',
    verdict: { id: 'uncertain', label: 'Uncertain' },
    taskFormat: 'modern', isRepeat: false, activeWatchSeconds: 3,
  };
  const memory = createMemoryStorage({
    schemaVersion: 1,
    history: [record],
    settings: { locale: 'en', instantSubmit: true },
  });

  const result = await loadStorageState(memory.repository);

  expect(result).toMatchObject({ ok: true, value: {
    schemaVersion: 2,
    history: [record],
    settings: { locale: 'en', instantSubmit: true },
    presets: [],
  } });
  expect(memory.getWrites()).toBe(1);
});

it.each([false, true])('replaces Carbon Amber with Linear while preserving light=%s and other settings', async (light) => {
  const memory = createMemoryStorage({
    schemaVersion: 2, history: [], presets: [],
    settings: {
      locale: 'en', instantSubmit: false,
      reviewAppearance: { theme: 'carbon-amber', light, snow: false, pinned: true },
    },
  });

  await expect(loadStorageState(memory.repository)).resolves.toMatchObject({
    ok: true, value: { settings: { reviewAppearance: { theme: 'linear', light, snow: false, pinned: true } } },
  });
});

it('preserves stored data when migration fails', async () => {
  const unsupported = { schemaVersion: 99, retained: 'original' };
  const memory = createMemoryStorage(unsupported);

  const result = await loadStorageState(memory.repository);

  expect(result.ok).toBe(false);
  expect(memory.getValue()).toEqual(unsupported);
  expect(memory.getWrites()).toBe(0);
});

it('enables presets for older settings and preserves an explicit off switch', async () => {
  const settings = { locale: 'en', instantSubmit: false, autoCheckUpdates: false };
  const existing = { schemaVersion: 2, history: [], presets: [] };
  const older = createMemoryStorage({ ...existing, settings });
  const disabled = createMemoryStorage({ ...existing, settings: { ...settings, presetsEnabled: false } });
  await expect(loadStorageState(older.repository)).resolves.toMatchObject({ ok: true, value: { settings: { presetsEnabled: true } } });
  await expect(loadStorageState(disabled.repository)).resolves.toMatchObject({ ok: true, value: { settings: { presetsEnabled: false } } });
});

it('rejects malformed legacy settings without replacing them with defaults', async () => {
  const malformed = { schemaVersion: 0, history: [], settings: 'corrupted' };
  const memory = createMemoryStorage(malformed);

  const result = await loadStorageState(memory.repository);

  expect(result.ok).toBe(false);
  expect(memory.getValue()).toEqual(malformed);
  expect(memory.getWrites()).toBe(0);
});
