import { expect, it, vi } from 'vitest';
import { createBackgroundRouter } from '../../../src/portal/backgroundRouter';
import { parseLiveRequest } from '../../../src/portal/reviewProtocol';
import { createReviewService } from '../../../src/portal/reviewService';
import { defaultStorageState } from '../../../src/storage/schema';
import { createMemoryStorage } from '../storage/memoryStorage';

it('only accepts known review appearance settings including themes and notifications', () => {
  const request = { channel: 'vacnet-live', type: 'update-settings' };
  expect(parseLiveRequest({ ...request, patch: { reviewAppearance: { light: 'true' } } })).toBeNull();
  expect(parseLiveRequest({ ...request, patch: { reviewAppearance: { unknown: true } } })).toBeNull();
  expect(parseLiveRequest({ ...request, patch: { reviewAppearance: { theme: 'neon-pink' } } })).toBeNull();
  expect(parseLiveRequest({ ...request, patch: { reviewAppearance: { notifications: 'yes' } } })).toBeNull();
  expect(parseLiveRequest({ ...request, patch: { reviewAppearance: { snow: 'false' } } })).toBeNull();
  const patch = { reviewAppearance: { theme: 'ultraviolet', light: true, mask: false, notifications: false, snow: false } };
  expect(parseLiveRequest({ ...request, patch })).toEqual({ type: 'update-settings', patch });
});

it('validates preset colors and rejects invalid channels or slots', () => {
  expect(parseLiveRequest({ channel: 'vacnet-demo', type: 'load-state' })).toBeNull();
  expect(parseLiveRequest({ channel: 'vacnet-live', type: 'delete-preset', expected: { slot: 10 } })).toBeNull();
  expect(parseLiveRequest({ channel: 'vacnet-live', type: 'update-settings', patch: { locale: 'fr' } })).toBeNull();
  expect(parseLiveRequest({
    channel: 'vacnet-live',
    type: 'save-preset',
    preset: {
      slot: 1,
      name: 'Green preset',
      format: 'modern',
      answers: [{ groupId: 'verdict', verdictId: 'negative' }],
      instantSubmit: false,
      color: 'green',
    },
  })).toMatchObject({ type: 'save-preset', preset: { slot: 1, color: 'green' } });
  expect(parseLiveRequest({
    channel: 'vacnet-live',
    type: 'save-preset',
    preset: {
      slot: 1,
      name: 'Bad color',
      format: 'modern',
      answers: [{ groupId: 'verdict', verdictId: 'negative' }],
      instantSubmit: false,
      color: 'neon-pink',
    },
  })).toBeNull();
  const expected = {
    slot: 4, name: 'Existing preset', format: 'modern', instantSubmit: false,
    answers: [{ groupId: 'verdict', verdictId: 'negative' }],
  };
  expect(parseLiveRequest({
    channel: 'vacnet-live',
    type: 'save-preset',
    expected,
    preset: {
      slot: 1,
      name: 'Moved preset',
      format: 'modern',
      answers: [{ groupId: 'verdict', verdictId: 'negative' }],
      instantSubmit: false,
    },
  })).toMatchObject({ type: 'save-preset', expected, preset: { slot: 1 } });
  expect(parseLiveRequest({ channel: 'vacnet-live', type: 'delete-preset', expected })).toEqual({
    type: 'delete-preset', expected,
  });
  expect(parseLiveRequest({
    channel: 'vacnet-live',
    type: 'save-preset',
    expected: { ...expected, slot: 10 },
    preset: {
      slot: 1,
      name: 'Invalid previous slot',
      format: 'modern',
      answers: [{ groupId: 'verdict', verdictId: 'negative' }],
      instantSubmit: false,
    },
  })).toBeNull();
});

it('validates observed live submissions and ignores non-fingerprint IDs', () => {
  const validObservation = {
    taskId: 'abcdef0123456789abcdef01',
    publishedTaskId: '2071339',
    videoId: '0123456789abcdef01234567',
    matchId: 'match-8842',
    format: 'modern' as const,
    answers: [{ groupId: 'verdict', verdictId: 'positive' as const }],
    activeWatchSeconds: 4.5,
    taskSeconds: 7.2,
  };
  expect(parseLiveRequest({ channel: 'vacnet-live', type: 'record-observed', observation: validObservation }))
    .toEqual({ type: 'record-observed', observation: validObservation });
  expect(parseLiveRequest({
    channel: 'vacnet-live',
    type: 'record-observed',
    observation: { ...validObservation, taskId: 'raw-task-id' },
  })).toBeNull();
  expect(parseLiveRequest({
    channel: 'vacnet-live',
    type: 'record-observed',
    observation: { ...validObservation, matchId: 'bad match id!' },
  })).toBeNull();
  expect(parseLiveRequest({
    channel: 'vacnet-live',
    type: 'record-observed',
    observation: { ...validObservation, matchId: 'none' },
  })).toBeNull();
});

it('allows shared views to use player settings but rejects verdict observations', async () => {
  const live = createReviewService(createMemoryStorage(defaultStorageState()).repository);
  const route = createBackgroundRouter({ runtimeId: 'ext-id', live, checkUpdates: vi.fn() });
  const sender = { id: 'ext-id', frameId: 0, url: 'https://www.counter-strike.net/vacnet/view?s=' + 'a'.repeat(48) };
  const load = { channel: 'vacnet-live', type: 'load-state' };
  expect(route(load, { ...sender, frameId: 1 })).toBeUndefined();
  expect(route(load, { ...sender, url: sender.url + '&extra=value' })).toBeUndefined();
  expect(await route({ channel: 'vacnet-live', type: 'update-settings', patch: { player: { muted: true } } }, sender))
    .toMatchObject({ ok: true });
  const observation = {
    taskId: 'a'.repeat(24), format: 'modern', answers: [{ groupId: 'verdict', verdictId: 'negative' }],
    activeWatchSeconds: 1, taskSeconds: 2,
  };
  expect(route({ channel: 'vacnet-live', type: 'record-observed', observation }, sender)).toBeUndefined();
  expect(await route(load, sender)).toMatchObject({ ok: true, value: { settings: { player: { muted: true } }, history: [] } });
});

it('restricts Welcome/Invite background messages strictly to load-state and reviewAppearance updates', async () => {
  const storage = createMemoryStorage(defaultStorageState());
  const live = createReviewService(storage.repository);
  const checkUpdates = vi.fn().mockResolvedValue({ ok: true });
  const handleWelcome = vi.fn().mockResolvedValue({ ok: true, value: { pending: true, completedMajor: 0 } });
  const writePluginDraft = vi.fn().mockResolvedValue({ ok: true });
  const handlePluginRuntime = vi.fn().mockResolvedValue({ ok: true });
  const route = createBackgroundRouter({
    runtimeId: 'ext-id',
    live,
    checkUpdates,
    handleWelcome,
    writePluginDraft,
    handlePluginRuntime,
  });

  const portalSender = { id: 'ext-id', frameId: 0, url: 'https://www.counter-strike.net/vacnet/createinvite' };
  const welcomeSender = { id: 'ext-id', frameId: 0, url: 'https://www.counter-strike.net/vacnet' };
  const reviewSender = { id: 'ext-id', frameId: 0, url: 'https://www.counter-strike.net/vacnet/clips' };

  expect(await route({ channel: 'vacnet-live', type: 'load-state' }, welcomeSender)).toMatchObject({ ok: true });
  expect(await route({
    channel: 'vacnet-live',
    type: 'update-settings',
    patch: { reviewAppearance: { light: true, mask: false } },
  }, portalSender)).toMatchObject({ ok: true, value: { settings: { reviewAppearance: { light: true, mask: false } } } });

  // Disallowed commands from Welcome/Invite pages must be rejected (undefined).
  expect(route({ channel: 'vacnet-live', type: 'clear-history' }, portalSender)).toBeUndefined();
  expect(route({ channel: 'vacnet-live', type: 'update-settings', patch: { presetsEnabled: true } }, portalSender)).toBeUndefined();
  expect(route({
    channel: 'vacnet-live',
    type: 'update-settings',
    patch: { reviewAppearance: { light: false }, presetsEnabled: true },
  }, portalSender)).toBeUndefined();
  expect(route({
    channel: 'vacnet-live',
    type: 'record-observed',
    observation: {
      taskId: 'a'.repeat(24),
      format: 'modern',
      answers: [{ groupId: 'verdict', verdictId: 'negative' }],
      activeWatchSeconds: 1,
      taskSeconds: 2,
    },
  }, portalSender)).toBeUndefined();
  expect(route({ channel: 'vacnet-live-updates', type: 'get-status' }, welcomeSender)).toBeUndefined();
  expect(route({ channel: 'vacnet-welcome', type: 'get-status' }, portalSender)).toBeUndefined();
  expect(route({ channel: 'vacnet-live-plugin-draft', type: 'delete-draft', expected: { id: 'a', name: 'A', version: '1', source: '' } }, portalSender)).toBeUndefined();
  expect(checkUpdates).not.toHaveBeenCalled();
  expect(handleWelcome).not.toHaveBeenCalled();
  expect(writePluginDraft).not.toHaveBeenCalled();
  expect(handlePluginRuntime).not.toHaveBeenCalled();

  // Review sender and non-subframe guard remain intact.
  expect(route({ channel: 'vacnet-live', type: 'load-state' }, { ...reviewSender, frameId: 1 })).toBeUndefined();
  expect(route({ channel: 'vacnet-welcome', type: 'get-status' }, { ...reviewSender, frameId: 1 })).toBeUndefined();
  expect(await route({ channel: 'vacnet-welcome', type: 'get-status' }, reviewSender)).toEqual({
    ok: true,
    value: { pending: true, completedMajor: 0 },
  });
  expect(handleWelcome).toHaveBeenCalledWith({ type: 'get-status' });
  expect(await route({ channel: 'vacnet-live', type: 'clear-history' }, reviewSender)).toMatchObject({ ok: true });
});
