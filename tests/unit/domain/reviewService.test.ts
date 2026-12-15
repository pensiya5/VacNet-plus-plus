import { expect, it } from 'vitest';
import { defaultStorageState, type StorageState } from '../../../src/storage/schema';
import { createReviewService } from '../../../src/portal/reviewService';
import { createMemoryStorage } from '../storage/memoryStorage';

const answer = [{ groupId: 'verdict', verdictId: 'unclear' }] as const;

it('merges independent player changes from two tabs against the latest settings', async () => {
  const storage = createMemoryStorage(defaultStorageState());
  const service = createReviewService(storage.repository);

  await Promise.all([
    service.updateSettings({ player: { rate: 2 } }),
    service.updateSettings({ player: { volume: 0.25 } }),
  ]);

  expect(storage.getValue()).toMatchObject({ settings: { player: { rate: 2, volume: 0.25, zoom: 1 } } });
});

it('merges review appearance updates from two tabs without overwriting unrelated preferences', async () => {
  const storage = createMemoryStorage(defaultStorageState());
  const service = createReviewService(storage.repository);

  await Promise.all([
    service.updateSettings({ reviewAppearance: { light: true, theme: 'cobalt' } }),
    service.updateSettings({ reviewAppearance: { pinned: true, notifications: false } }),
  ]);

  expect(storage.getValue()).toMatchObject({ settings: {
    reviewAppearance: { theme: 'cobalt', light: true, mask: true, repeat: false, pinned: true, notifications: false },
    presetsEnabled: false,
  } });
});

it('records an observed live review once across simultaneous submissions and marks repeats', async () => {
  const storage = createMemoryStorage(undefined);
  const service = createReviewService(storage.repository);
  const observation = {
    taskId: 'abcdef0123456789abcdef01',
    publishedTaskId: '2071339',
    videoId: '0123456789abcdef01234567',
    format: 'modern' as const,
    answers: [...answer],
    activeWatchSeconds: 2.5,
    taskSeconds: 9,
  };

  const [first, duplicate] = await Promise.all([
    service.recordObservedReview(observation),
    service.recordObservedReview(observation),
  ]);

  expect(first.ok).toBe(true);
  expect(duplicate.ok).toBe(true);
  expect(storage.getWrites()).toBe(2);
  expect(storage.getValue()).toMatchObject({
    history: [{ taskId: observation.taskId, publishedTaskId: '2071339', isRepeat: false }],
  });

  await service.recordObservedReview({
    ...observation,
    taskId: 'abcdef0123456789abcdef02',
    publishedTaskId: '2071340',
  });
  expect(storage.getValue()).toMatchObject({
    history: [
      { taskId: observation.taskId, isRepeat: false },
      { taskId: 'abcdef0123456789abcdef02', isRepeat: true },
    ],
  });
});

it('persists preset accent colors alongside concurrent history updates', async () => {
  const storage = createMemoryStorage(undefined);
  const service = createReviewService(storage.repository);
  const preset = {
    slot: 2,
    name: 'Needs more review',
    format: 'modern' as const,
    answers: [...answer],
    instantSubmit: false,
    color: 'teal' as const,
  };

  await Promise.all([
    service.recordObservedReview({
      taskId: 'abcdef0123456789abcdef01',
      format: 'modern',
      answers: [...answer],
      activeWatchSeconds: 0,
      taskSeconds: 1,
    }),
    service.savePreset(preset),
  ]);

  expect(storage.getValue()).toMatchObject({
    presets: [preset],
    history: [{ taskId: 'abcdef0123456789abcdef01' }],
  });
});

it('moves a preset to a free slot without overwriting occupied slots and persists matchId', async () => {
  const storage = createMemoryStorage(defaultStorageState());
  const service = createReviewService(storage.repository);
  const first = {
    slot: 1,
    name: 'First',
    format: 'modern' as const,
    answers: [...answer],
    instantSubmit: false,
  };
  const second = {
    slot: 2,
    name: 'Second',
    format: 'modern' as const,
    answers: [...answer],
    instantSubmit: false,
  };

  await service.savePreset(first);
  await service.savePreset(second);

  const collision = await service.savePreset({ ...first, slot: 2 }, first);
  expect(collision).toEqual({ ok: false, error: 'invalid-preset' });
  expect((storage.getValue() as StorageState).presets.map((item) => item.slot)).toEqual([1, 2]);

  const moved = await service.savePreset({ ...first, slot: 5 }, first);
  expect(moved.ok).toBe(true);
  expect((storage.getValue() as StorageState).presets.map((item) => ({ slot: item.slot, name: item.name }))).toEqual([
    { slot: 2, name: 'Second' },
    { slot: 5, name: 'First' },
  ]);

  await service.recordObservedReview({
    taskId: 'abcdef0123456789abcdef03',
    matchId: 'match-777',
    format: 'modern',
    answers: [...answer],
    activeWatchSeconds: 1,
    taskSeconds: 3,
  });
  expect((storage.getValue() as StorageState).history[0]?.matchId).toBe('match-777');
});

it('preserves the winning preset when concurrent writes target the same slot', async () => {
  const storage = createMemoryStorage(defaultStorageState());
  const service = createReviewService(storage.repository);
  const first = {
    slot: 1, name: 'First', format: 'modern' as const, answers: [...answer], instantSubmit: false,
  };
  const second = { ...first, name: 'Second' };
  const [created, conflict] = await Promise.all([service.savePreset(first), service.savePreset(second)]);
  expect(created.ok).toBe(true);
  expect(conflict).toEqual({ ok: false, error: 'invalid-preset' });
  expect(storage.getValue()).toMatchObject({ presets: [first] });

  const edited = { ...first, name: 'Updated', instantSubmit: true };
  expect((await service.savePreset(edited, first)).ok).toBe(true);
  await expect(service.savePreset(second, first)).resolves.toEqual({ ok: false, error: 'invalid-preset' });
  await expect(service.savePreset({ ...second, slot: 2 }, first)).resolves.toEqual({ ok: false, error: 'invalid-preset' });
  await expect(service.deletePreset(first)).resolves.toEqual({ ok: false, error: 'invalid-preset' });
  expect(storage.getValue()).toMatchObject({ presets: [edited] });
  expect((await service.deletePreset(edited)).ok).toBe(true);
  expect(storage.getValue()).toMatchObject({ presets: [] });
});

it('replaces an observed attempt on retry without counting a task as its own repeat', async () => {
  const storage = createMemoryStorage(undefined);
  const service = createReviewService(storage.repository);
  const base = {
    taskId: 'abcdef0123456789abcdef01', videoId: '0123456789abcdef01234567',
    format: 'modern' as const, activeWatchSeconds: 2, taskSeconds: 3,
  };
  await service.recordObservedReview({ ...base, answers: [...answer] });
  await service.recordObservedReview({ ...base, taskSeconds: 6, badClip: true });
  expect(storage.getValue()).toMatchObject({
    history: [{ verdict: { id: 'bad-clip' }, isRepeat: false, taskSeconds: 6 }],
  });
  const next = { ...base, taskId: 'abcdef0123456789abcdef02' };
  await service.recordObservedReview({ ...next, badClip: true });
  await service.recordObservedReview({ ...next, answers: [...answer] });
  expect(storage.getValue()).toMatchObject({
    history: [{ isRepeat: false }, { isRepeat: true, answers: answer, verdict: { id: 'unclear' } }],
  });
});
