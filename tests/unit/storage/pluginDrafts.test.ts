import { expect, it } from 'vitest';
import { GOAL_PROGRESS_KEY } from '../../../src/domain/dailyGoal';
import { LIVE_STORAGE_STATE_KEY } from '../../../src/storage/repository';
import { storePackages } from '../../../src/portal/plugins/storePackages';
import {
  createPluginDraftWriter, createPluginStorageQueue, parsePluginDraftRequest, PLUGIN_ASSET_PREFIX,
  PLUGIN_DATA_PREFIX, PLUGIN_DRAFT_CHANNEL, PLUGIN_DRAFT_PREFIX, PLUGIN_SETTINGS_PREFIX, type StoredPluginDraft,
} from '../../../src/portal/plugins/pluginDrafts';
import { createPluginRuntimeHandler, parsePluginRuntimeRequest, PLUGIN_RUNTIME_CHANNEL } from '../../../src/portal/plugins/pluginRuntimeProtocol';

const draft = { id: 'timer', name: 'Timer', version: '1.0.0', source: '// Original' };
const key = PLUGIN_DRAFT_PREFIX + draft.id;

function setupDraftStorage(initial?: typeof draft) {
  const stored = new Map<string, unknown>();
  if (initial) stored.set(key, initial);
  return {
    stored,
    write: createPluginDraftWriter({
      async get(requested) { return stored.has(requested) ? { [requested]: stored.get(requested) } : {}; },
      async set(items) { for (const [id, value] of Object.entries(items)) stored.set(id, value); },
      async remove(requested) { stored.delete(requested); },
    }),
  };
}

it('moves the old daily goal into the plugin once and preserves history on removal', async () => {
  const { stored, write } = setupDraftStorage();
  const plugin = storePackages('en').find(p => p.id === 'daily-goal')!;
  const streak = { day: '2026-01-02', days: 4 };
  const original = { history: [{ taskId: 'task' }], settings: { dailyGoal: 8 }, goalStreak: streak };
  stored.set(LIVE_STORAGE_STATE_KEY, original);
  stored.set(GOAL_PROGRESS_KEY, { day: streak.day, stage: 2 });
  const install = () => write({ type: 'save-draft', draft: plugin });
  const settings = PLUGIN_SETTINGS_PREFIX + plugin.id;
  expect((await install()).ok).toBe(true);
  expect(stored.get(settings)).toEqual({ target: 8 });
  expect(stored.get(GOAL_PROGRESS_KEY)).toEqual({ day: streak.day, stage: 2, streak });
  const expected = stored.get(PLUGIN_DRAFT_PREFIX + plugin.id) as StoredPluginDraft;
  expect((await write({ type: 'delete-draft', expected })).ok).toBe(true);
  expect(stored.get(GOAL_PROGRESS_KEY)).toBeUndefined();
  expect(stored.get(LIVE_STORAGE_STATE_KEY)).toEqual(original);
  expect((await install()).ok).toBe(true);
  expect(stored.has(settings)).toBe(false);
  expect(stored.has(GOAL_PROGRESS_KEY)).toBe(false);
});

it('saves only the first of two concurrent creates for the same ID', async () => {
  const { stored, write } = setupDraftStorage();
  const [first, second] = await Promise.all([
    write({ type: 'save-draft', draft }),
    write({ type: 'save-draft', draft: { ...draft, name: 'Second tab' } }),
  ]);

  expect(first.ok).toBe(true);
  expect(second).toEqual({ ok: false, error: 'conflict' });
  expect(stored.get(key)).toMatchObject({ name: 'Timer', source: '// Original' });
});

it('preserves the catalog across toggles and detaches edited source', async () => {
  const { stored, write } = setupDraftStorage();
  await write({ type: 'save-draft', draft, store: 'builtin' });
  const first = stored.get(key) as StoredPluginDraft;
  await write({ type: 'save-draft', expected: first, draft: { ...draft, enabled: false } });
  const second = stored.get(key) as StoredPluginDraft;
  expect(second.store).toBe('builtin');
  await write({ type: 'save-draft', expected: second, draft: { ...draft, source: '// edited' } });
  expect(stored.get(key)).not.toHaveProperty('store');
  expect(parsePluginDraftRequest({ channel: PLUGIN_DRAFT_CHANNEL, type: 'save-draft', draft,
    store: 'https://example.com/catalog.json' })).toBeNull();
});

it('keeps an edited legacy draft when deletion targets its older snapshot', async () => {
  const { stored, write } = setupDraftStorage(draft);

  expect((await write({ type: 'save-draft', expected: draft, draft: { ...draft, source: '// Updated' } })).ok).toBe(true);
  expect(await write({ type: 'delete-draft', expected: draft })).toEqual({ ok: false, error: 'conflict' });
  expect(stored.get(key)).toMatchObject({ source: '// Updated' });
});

it('protects an identical replacement draft from deletion by an old tab', async () => {
  const { stored, write } = setupDraftStorage(draft);

  expect((await write({ type: 'delete-draft', expected: draft })).ok).toBe(true);
  expect((await write({ type: 'save-draft', draft })).ok).toBe(true);
  expect(await write({ type: 'delete-draft', expected: draft })).toEqual({ ok: false, error: 'conflict' });
  expect(stored.get(key)).toMatchObject(draft);
});

it('rejects requests with mismatched draft IDs and oversized UTF-8 source', () => {
  const message = { channel: PLUGIN_DRAFT_CHANNEL, type: 'save-draft' };
  expect(parsePluginDraftRequest({ ...message, draft, expected: { ...draft, id: 'other' } })).toBeNull();
  expect(parsePluginDraftRequest({ ...message, draft: { ...draft, source: 'я'.repeat(131_073) } })).toBeNull();
});

it('serializes draft deletion with runtime writes and cleans up multi-slot assets', async () => {
  const stored = new Map<string, unknown>();
  const storage = {
    async get(requested: string | string[]) {
      const list = Array.isArray(requested) ? requested : [requested];
      const out: Record<string, unknown> = {};
      for (const k of list) if (stored.has(k)) out[k] = stored.get(k);
      return out;
    },
    async set(items: Record<string, unknown>) { for (const [id, value] of Object.entries(items)) stored.set(id, value); },
    async remove(requested: string | string[]) {
      const list = Array.isArray(requested) ? requested : [requested];
      for (const k of list) stored.delete(k);
    },
    async getKeys() { return [...stored.keys()]; },
  };
  const queue = createPluginStorageQueue();
  const write = createPluginDraftWriter(storage, queue);
  const runtime = createPluginRuntimeHandler(storage, fetch, { enqueue: queue, verifyDraftExists: true });

  expect((await write({ type: 'save-draft', draft })).ok).toBe(true);
  const expected = stored.get(key) as StoredPluginDraft;
  stored.set(PLUGIN_ASSET_PREFIX + draft.id + '.play', 'data:audio/wav;base64,AA==');
  stored.set(PLUGIN_ASSET_PREFIX + draft.id + '.submit', 'data:audio/wav;base64,AA==');

  const setReq = parsePluginRuntimeRequest({
    channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-storage-set', pluginId: draft.id, key: 'k', value: 'v',
  })!;
  const [delRes, writeRes] = await Promise.all([
    write({ type: 'delete-draft', expected }),
    runtime(setReq),
  ]);
  expect(delRes.ok).toBe(true);
  expect(writeRes).toEqual({ ok: false, error: 'not-found' });
  expect(stored.has(PLUGIN_DATA_PREFIX + draft.id)).toBe(false);
  expect(stored.has(PLUGIN_ASSET_PREFIX + draft.id + '.play')).toBe(false);
  expect(stored.has(PLUGIN_ASSET_PREFIX + draft.id + '.submit')).toBe(false);

  // Storage keys & clear on active draft
  expect((await write({ type: 'save-draft', draft })).ok).toBe(true);
  expect((await runtime(setReq)).ok).toBe(true);
  const keysReq = parsePluginRuntimeRequest({ channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-storage-keys', pluginId: draft.id })!;
  const clearReq = parsePluginRuntimeRequest({ channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-storage-clear', pluginId: draft.id })!;
  expect(await runtime(keysReq)).toEqual({ ok: true, value: ['k'] });
  expect((await runtime(clearReq)).ok).toBe(true);
  expect(await runtime(keysReq)).toEqual({ ok: true, value: [] });
});

it('preserves stored catalog binding on reset-draft and rejects tampered store values', async () => {
  const { stored, write } = setupDraftStorage();
  await write({ type: 'save-draft', draft, store: 'builtin' });
  const saved = stored.get(key) as StoredPluginDraft;
  expect(parsePluginDraftRequest({
    channel: PLUGIN_DRAFT_CHANNEL, type: 'reset-draft', expected: { ...saved, store: 'https://evil.invalid/catalog.json' },
  })).toBeNull();
  const { store: _omitted, ...withoutStore } = saved;
  expect((await write({ type: 'reset-draft', expected: withoutStore })).ok).toBe(true);
  expect(stored.get(key)).toMatchObject({ store: 'builtin' });
});

it('allows creating more than 20 plugins and cleans up multi-slot assets when getKeys is absent', async () => {
  const stored = new Map<string, unknown>();
  const storage = {
    async get(requested: string | null) {
      if (requested === null) return Object.fromEntries(stored);
      return stored.has(requested) ? { [requested]: stored.get(requested) } : {};
    },
    async set(items: Record<string, unknown>) { for (const [id, value] of Object.entries(items)) stored.set(id, value); },
    async remove(requested: string) { stored.delete(requested); },
  };
  const write = createPluginDraftWriter(storage);
  for (let i = 0; i < 23; i++) {
    expect((await write({ type: 'save-draft', draft: { ...draft, id: 'p-' + i } })).ok).toBe(true);
  }
  const [a, b] = await Promise.all([
    write({ type: 'save-draft', draft: { ...draft, id: 'race-a' } }),
    write({ type: 'save-draft', draft: { ...draft, id: 'race-b' } }),
  ]);
  expect(a.ok).toBe(true);
  expect(b.ok).toBe(true);
  expect([...stored.keys()].filter((k) => k.startsWith(PLUGIN_DRAFT_PREFIX))).toHaveLength(25);
  const target = stored.get(PLUGIN_DRAFT_PREFIX + 'p-0') as StoredPluginDraft;
  stored.set(PLUGIN_ASSET_PREFIX + 'p-0.play', 'data:audio/wav;base64,AA==');
  stored.set(PLUGIN_ASSET_PREFIX + 'p-0.submit', 'data:audio/wav;base64,AA==');
  expect((await write({ type: 'delete-draft', expected: target })).ok).toBe(true);
  expect(stored.has(PLUGIN_ASSET_PREFIX + 'p-0.play')).toBe(false);
  expect(stored.has(PLUGIN_ASSET_PREFIX + 'p-0.submit')).toBe(false);
});

it('enforces the 4.5 MiB combined asset budget and serializes asset writes with delete-draft', async () => {
  const stored = new Map<string, unknown>();
  const storage = {
    async get(requested: string) { return stored.has(requested) ? { [requested]: stored.get(requested) } : {}; },
    async set(items: Record<string, unknown>) { for (const [id, value] of Object.entries(items)) stored.set(id, value); },
    async remove(requested: string) { stored.delete(requested); },
    async getKeys() { return [...stored.keys()]; },
  };
  const queue = createPluginStorageQueue();
  const write = createPluginDraftWriter(storage, queue);
  const runtime = createPluginRuntimeHandler(storage, fetch, { enqueue: queue, verifyDraftExists: true });
  expect((await write({ type: 'save-draft', draft })).ok).toBe(true);
  const saved = stored.get(key) as StoredPluginDraft;
  const large = 'data:audio/wav;base64,' + 'A'.repeat(2_500_000);
  const req1 = parsePluginRuntimeRequest({
    channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-asset-set', pluginId: draft.id, assetKey: 'play', value: large,
  })!;
  const req2 = parsePluginRuntimeRequest({
    channel: PLUGIN_RUNTIME_CHANNEL, type: 'plugin-asset-set', pluginId: draft.id, assetKey: 'pause', value: large,
  })!;
  expect((await runtime(req1)).ok).toBe(true);
  expect(await runtime(req2)).toEqual({ ok: false, error: 'storage-limit' });
  const [delRes, assetRes] = await Promise.all([
    write({ type: 'delete-draft', expected: saved }),
    runtime(req1),
  ]);
  expect(delRes.ok).toBe(true);
  expect(assetRes).toEqual({ ok: false, error: 'not-found' });
});
