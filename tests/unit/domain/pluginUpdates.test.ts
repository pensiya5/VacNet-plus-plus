import { expect, it, vi } from 'vitest';
import { exportPackage, sha256Hex, type PluginDraft, type StoredPluginDraft } from '../../../src/portal/plugins/pluginDrafts';
import { updateStorePlugins } from '../../../src/portal/plugins/pluginUpdates';
import { storePackages } from '../../../src/portal/plugins/storePackages';
import { LOCAL_CATALOG } from '../../../src/portal/plugins/storeProtocol';

const current: StoredPluginDraft = {
  id: 'notes', name: 'Notes', author: 'Team', version: '1.0.0', enabled: false,
  permissions: ['ui.cards'], apiVersion: 2, source: '// local', store: LOCAL_CATALOG,
};

it('updates only unchanged store copies, keeping a disabled plugin disabled', async () => {
  const timer = storePackages('ru').find(p => p.id === 'review-timer')!;
  const old = { ...timer, version: '2.1.0', source: '// older', enabled: false };
  const write = vi.fn(async () => true);
  const read = vi.fn(async () => undefined);
  await updateStorePlugins([{ ...old, store: 'builtin' }, { ...old, source: '// edited' },
    { ...timer, store: 'builtin' }, { ...timer, version: '3.0.0', store: 'builtin' }], 'ru', read, write);
  expect(read).not.toHaveBeenCalled();
  expect(write).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledWith({ ...old, store: 'builtin' }, { ...timer, enabled: false }, 'builtin');
});

it('does not interpret a four-part plugin version as a VacNet++ preview', async () => {
  const read = vi.fn(async () => JSON.stringify({ version: 1, packages: [
    { id: current.id, version: '5.0.0', sha256: 'a'.repeat(64) },
  ] }));
  await updateStorePlugins([{ ...current, version: '5.0.0.2' }], 'en', read, vi.fn());
  expect(read).toHaveBeenCalledTimes(1);
});

it('shares a catalog check and isolates missing, incompatible and corrupt packages', async () => {
  const changes: Partial<PluginDraft>[] = [
    {}, { permissions: ['ui.cards', 'history.read'] }, { author: 'Other' }, { apiVersion: 1 },
    { version: '1.0.0' }, { version: '0.8.0' }, { permissions: ['review.submit'] },
    { version: '2.5.0' }, { source: '// invalid digest' }, { source: '// not available' },
  ];
  const installed = changes.map((_, i) => ({ ...current, id: 'notes-' + i }));
  const texts = new Map<string, string>();
  const packages = await Promise.all(installed.map(async (plugin, i) => {
    const text = exportPackage({ ...plugin, version: '2.0.0', source: '// updated', ...changes[i] });
    if (i !== 9) texts.set(plugin.id, text);
    return { id: plugin.id, version: '2.0.0', sha256: i === 8 ? '0'.repeat(64) : await sha256Hex(text) };
  }));
  const read = vi.fn(async (_url: string, id?: string) =>
    id ? texts.get(id) : JSON.stringify({ version: 1, packages }));
  const write = vi.fn(async () => true);
  await updateStorePlugins(installed, 'en', read, write);
  expect(read.mock.calls.filter(([, id]) => !id)).toHaveLength(1);
  expect(write).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledWith(installed[0], expect.objectContaining({
    version: '2.0.0', source: '// updated', enabled: false,
  }), LOCAL_CATALOG);
});

it('supports builtin/remote modes and falls back offline for unmodified bundled plugins', async () => {
  const timer = storePackages('en').find(p => p.id === 'review-timer')!;
  const old = { ...timer, version: '2.1.0', source: '// older', enabled: true };
  const read = vi.fn(async () => null as unknown as string);
  const write = vi.fn(async () => ({ ok: true }));
  // mode: 'builtin' skips remote lookups entirely.
  const builtinChanged = await updateStorePlugins([{ ...old, store: LOCAL_CATALOG }], 'en', read, write, { mode: 'builtin' });
  expect(builtinChanged).toBe(false);
  expect(read).not.toHaveBeenCalled();

  // Remote mode falls back to bundled release when catalog is unreachable and copy is unmodified.
  const fallbackChanged = await updateStorePlugins(
    [{ ...old, version: '2.2.0', source: timer.source, store: LOCAL_CATALOG }],
    'en',
    read,
    write,
    { mode: 'remote' },
  );
  expect(fallbackChanged).toBe(false);

  const realOldTimer = storePackages('en').find(p => p.id === 'auto-slow-mo')!;
  // Use a real older recognized copy: daily-goal 1.0.0 is recognized by isOriginalGoal().
  const goal = storePackages('en').find(p => p.id === 'daily-goal')!;
  const oldGoal: StoredPluginDraft = {
    ...goal,
    version: '1.0.0',
    description: 'Set a daily clip target in Statistics, track your streak and get halfway and completion notifications.',
    source: 'await vacnet.settings.define(' + JSON.stringify([{ key: 'target', label: 'Clips per day', type: 'number', default: 10, min: 1, max: 500 }], null, 2) + ');\nawait vacnet.tools.activate("daily-goal");',
    store: LOCAL_CATALOG,
  };
  expect(realOldTimer.id).toBe('auto-slow-mo');
  const upgraded = await updateStorePlugins([oldGoal], 'en', read, write, { mode: 'remote' });
  expect(upgraded).toBe(true);
  expect(write).toHaveBeenCalledWith(oldGoal, { ...goal, enabled: true }, LOCAL_CATALOG);
});
