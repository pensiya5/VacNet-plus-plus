import { expect, it } from 'vitest';
import { createPluginDraftWriter, parsePluginDraftRequest, PLUGIN_DRAFT_CHANNEL, PLUGIN_DRAFT_PREFIX } from '../../../src/portal/plugins/pluginDrafts';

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
