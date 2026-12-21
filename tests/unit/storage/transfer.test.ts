import { expect, it } from 'vitest';
import type { HistoryRecord } from '../../../src/domain/history';
import { createReviewService } from '../../../src/portal/reviewService';
import { defaultStorageState } from '../../../src/storage/schema';
import { exportStorageState, MAX_IMPORT_BYTES, parseImport } from '../../../src/storage/transfer';
import { createMemoryStorage } from './memoryStorage';

it('rejects malformed and oversized imports without writing', async () => {
  const memory = createMemoryStorage(undefined);

  const service = createReviewService(memory.repository);
  const malformed = await service.importBackup('{');
  const oversized = await service.importBackup(' '.repeat(MAX_IMPORT_BYTES + 1));
  const nullBackup = await service.importBackup('null');

  expect(malformed.ok).toBe(false);
  expect(oversized.ok).toBe(false);
  expect(nullBackup.ok).toBe(false);
  expect(memory.getWrites()).toBe(0);
});

it('resets only retired playback speeds when importing older settings', () => {
  const state = defaultStorageState();
  state.settings.player.volume = 0.35;
  for (const rate of [0.25, 0.75, 1.25, 1.5, 1.75, 3]) {
    state.settings.player.rate = rate;
    expect(parseImport(JSON.stringify(state))).toMatchObject({
      ok: true, value: { settings: { player: { rate: 1, volume: 0.35 } } },
    });
  }
  state.settings.player.rate = 1.37;
  expect(parseImport(JSON.stringify(state)).ok).toBe(false);
});

it('exports and parses the complete versioned state', () => {
  const state = defaultStorageState();

  const result = parseImport(exportStorageState(state));

  expect(result.ok).toBe(true);
  if (result.ok) expect(result.value).toEqual(state);
});

it('retains an older entry with an invalid extra published-task field', () => {
  const record: HistoryRecord = {
    recordId: 'native:legacy', taskId: 'opaque', completedAt: '2026-10-19T12:00:00Z', taskFormat: 'modern',
    verdict: { id: 'negative', label: 'negative' }, isRepeat: false, activeWatchSeconds: 0,
  };
  const backup = JSON.stringify({ ...defaultStorageState(), history: [{ ...record, publishedTaskId: { label: 'legacy' } }] });
  expect(parseImport(backup)).toEqual({ ok: true, value: { ...defaultStorageState(), history: [record] } });
});

it('round-trips a compact backup close to the import size limit', () => {
  const state = defaultStorageState();
  state.history = Array.from({ length: 1_000 }, (_, index) => ({
    recordId: String(index), completedAt: '2026-10-19T12:00:00Z', taskFormat: 'legacy',
    verdict: { id: 'old', label: 'a'.repeat(1_870) }, isRepeat: false, activeWatchSeconds: 0,
  }));

  const exported = exportStorageState(state);
  expect(new TextEncoder().encode(exported).byteLength).toBeLessThan(MAX_IMPORT_BYTES);
  expect(parseImport(exported).ok).toBe(true);
});

it('restores a backup that grew beyond 2 MiB after recording a review', async () => {
  const state = defaultStorageState();
  const previous: HistoryRecord = {
    recordId: 'previous', completedAt: '2026-10-19T12:00:00Z', taskFormat: 'legacy',
    verdict: { id: 'old', label: '' }, isRepeat: false, activeWatchSeconds: 0,
  };
  state.history = [previous];
  const previousLimit = 2 * 1024 * 1024;
  previous.verdict.label = 'a'.repeat(previousLimit - exportStorageState(state).length);
  const review = createReviewService(createMemoryStorage(undefined).repository);
  expect((await review.importBackup(exportStorageState(state))).ok).toBe(true);

  const saved = await review.recordObservedReview({
    taskId: 'abcdef0123456789abcdef01', format: 'modern', activeWatchSeconds: 4, taskSeconds: 6,
    answers: [{ groupId: 'cheating', verdictId: 'positive' }],
  });
  expect(saved.ok).toBe(true);
  if (!saved.ok) throw new Error('Expected the observed review to be saved.');
  const backup = exportStorageState(saved.value);
  expect(backup.length).toBeGreaterThan(previousLimit);

  const restored = await createReviewService(createMemoryStorage(undefined).repository).importBackup(backup);
  expect(restored.ok).toBe(true);
  expect(restored).toEqual(saved);
});

it('keeps the extra restore capacity reserved for ordinary records', () => {
  const state = defaultStorageState();
  state.history = [{
    recordId: 'oversized', completedAt: '2026-10-19T12:00:00Z', taskFormat: 'legacy',
    verdict: { id: 'old', label: 'я'.repeat(1_100_000) }, isRepeat: false, activeWatchSeconds: 0,
  }];
  const backup = exportStorageState(state);
  expect(new TextEncoder().encode(backup).byteLength).toBeLessThan(4 * 1024 * 1024);
  expect(parseImport(backup)).toMatchObject({ ok: false, error: { code: 'too-large' } });
});

it('fills default theme, snow and notifications for legacy v2 backups lacking those fields', () => {
  const legacyV2 = {
    schemaVersion: 2,
    history: [],
    presets: [],
    settings: {
      locale: 'en',
      instantSubmit: false,
      autoCheckUpdates: false,
      presetsEnabled: true,
      reviewAppearance: { light: true, mask: false, repeat: true, pinned: false },
    },
  };
  const parsed = parseImport(JSON.stringify(legacyV2));
  expect(parsed).toMatchObject({
    ok: true,
    value: {
      settings: {
        autoCheckUpdates: true,
        reviewAppearance: {
          theme: 'native',
          snow: true,
          light: true,
          mask: false,
          repeat: true,
          pinned: false,
          notifications: true,
        },
      },
    },
  });
});

it('preserves public match links and rejects credentials, queries and foreign origins', () => {
  const parse = (matchUrl: string) => parseImport(JSON.stringify({
    ...defaultStorageState(),
    history: [{
      recordId: 'native:1', completedAt: '2026-10-19T12:00:00Z', taskFormat: 'modern',
      verdict: { id: 'negative', label: 'negative' }, isRepeat: false, activeWatchSeconds: 0,
      publishedVideoId: 'video-7', matchUrl,
    }],
  }));
  const url = 'https://www.counter-strike.net/matches/42';
  expect(parse(url).ok).toBe(true);
  for (const unsafe of [url + '?token=private', url + '#auth', url.replace('www.', 'user@www.'),
    url.replace('.net', '.net.example'), 'javascript:alert(1)', url + '/../../login']) {
    expect(parse(unsafe).ok).toBe(false);
  }
});

it('requires fresh per-slot consent after restore without changing the saved backup', async () => {
  const state = defaultStorageState();
  state.settings.presetsEnabled = true;
  state.settings.instantSubmit = true;
  state.presets.push({
    slot: 1, name: 'Sample', format: 'modern', instantSubmit: true,
    answers: [{ groupId: 'verdict', verdictId: 'negative' }],
  });
  const memory = createMemoryStorage(undefined);
  const service = createReviewService(memory.repository);
  const backup = exportStorageState(state);
  const result = await service.importBackup(backup);
  expect(result).toMatchObject({ ok: true, value: {
    settings: { instantSubmit: false, presetsEnabled: true },
    presets: [{ ...state.presets[0], instantSubmit: false }],
  } });
  expect(JSON.parse(backup).presets[0].instantSubmit).toBe(true);
});

it('backs up plugins with settings and strips sensitive permissions on restore', () => {
  const state = defaultStorageState();
  const plugins = [{
    draft: {
      id: 'analyzer',
      name: 'Analyzer',
      version: '1.0.0',
      apiVersion: 2 as const,
      permissions: ['clip.read', 'review.submit', 'media.frame'] as const,
      source: '// code',
      enabled: true,
    },
    settings: { threshold: 80 },
  }];
  const exported = exportStorageState(state, plugins as unknown as Parameters<typeof exportStorageState>[1]);
  const restored = parseImport(exported);
  expect(restored.ok).toBe(true);
  if (restored.ok) {
    expect(restored.value.plugins).toEqual([{
      draft: {
        id: 'analyzer',
        name: 'Analyzer',
        version: '1.0.0',
        apiVersion: 2,
        permissions: ['clip.read'],
        source: '// code',
        enabled: false,
      },
      reviewPermissions: true,
      settings: { threshold: 80 },
    }]);
  }
});

it('round-trips backups containing more than 20 plugins', () => {
  const state = defaultStorageState();
  const plugins = Array.from({ length: 25 }, (_, index) => ({
    draft: {
      id: `plugin-${index}`,
      name: `Plugin ${index}`,
      version: '1.0.0',
      apiVersion: 2 as const,
      permissions: ['clip.read'] as const,
      source: '// code',
      enabled: true,
    },
  }));
  const exported = exportStorageState(state, plugins as unknown as Parameters<typeof exportStorageState>[1]);
  const restored = parseImport(exported);
  expect(restored.ok).toBe(true);
  if (restored.ok) {
    expect(restored.value.plugins).toHaveLength(25);
  }
});
