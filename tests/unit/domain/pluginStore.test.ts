import { expect, it } from 'vitest';
import { dailyProgress, isGoal } from '../../../src/domain/dailyGoal';
import type { HistoryRecord } from '../../../src/domain/history';
import { exportPackage, isPluginDraft, sha256Hex } from '../../../src/portal/plugins/pluginDrafts';
import { parseBuiltinToolScript, storePackages, verifiedCatalog, verifiedPackage } from '../../../src/portal/plugins/storePackages';
import { LOCAL_CATALOG, STORE_CHANNEL, storeRequest } from '../../../src/portal/plugins/storeProtocol';

it('uses local calendar days, excludes reports, counts each task once and handles raising target same day', () => {
  const now = new Date(2026, 0, 1, 0, 10);
  const yesterday = new Date(2025, 11, 31, 23, 55);
  const row = (taskId: string, id = 'negative', date = now): HistoryRecord => ({
    taskId, verdict: { id, label: id }, completedAt: date.toISOString(), recordId: taskId + id,
    taskFormat: 'modern', isRepeat: false, activeWatchSeconds: 2,
  });
  const history = [row('a'), row('a', 'positive'), row('b', 'bad-clip'), row('c', 'negative', yesterday)];
  const streak = { day: '2025-12-31', days: 7 };
  expect(dailyProgress(history, undefined, streak, now)).toMatchObject({ count: 1, target: 10, days: 7, done: false });
  history.push(row('d'));
  expect(dailyProgress(history, 2, streak, now)).toMatchObject({ count: 2, done: true, days: 8 });
  expect(dailyProgress(history, 2, { day: '2026-01-01', days: 8 }, now, streak).days).toBe(8);
  expect(dailyProgress(history, 5, { day: '2026-01-01', days: 8 }, now, streak)).toMatchObject({ count: 2, done: false, days: 7 });
  expect(dailyProgress(history, 1, { day: '2025-12-30', days: 7 }, now).days).toBe(1);
  expect([0, 1, 1.5, 500, 501, '10', NaN].filter(isGoal)).toEqual([1, 500]);
});

it('limits links to catalog paths and constructs package URLs from validated IDs', () => {
  const request = { channel: STORE_CHANNEL, url: LOCAL_CATALOG };
  expect(storeRequest(request)).toBe(LOCAL_CATALOG);
  expect(storeRequest({ ...request, url: LOCAL_CATALOG, id: 'mouse-control' }))
    .toBe(LOCAL_CATALOG.replace('catalog.json', 'packages/mouse-control.vacplugin'));
  for (const id of ['../test', 'foo?token', '/test', 'a'.repeat(37)]) {
    expect(storeRequest({ ...request, id })).toBeUndefined();
  }
  for (const url of [LOCAL_CATALOG.replace('47815', '1000'), LOCAL_CATALOG.replace('47815', '99999'), LOCAL_CATALOG + '?key=secret', 'https://other.invalid/catalog.json',
    LOCAL_CATALOG.replace('127.0.0.1', 'user:pass@127.0.0.1'), 'https://raw.githubusercontent.com/pensiya5/VacNet-plus-plus-plugins/main/catalog.json']) {
    expect(storeRequest({ ...request, url })).toBeUndefined();
  }
});

it('recognizes the original daily goal package exactly and supplies the placement setting', async () => {
  const current = storePackages('en').find(item => item.id === 'daily-goal')!;
  const fields = [{ key: 'target', label: 'Clips per day', type: 'number', default: 10, min: 1, max: 500 }];
  const original = {
    ...current,
    version: '1.0.0',
    description: 'Set a daily clip target in Statistics, track your streak and get halfway and completion notifications.',
    source: 'await vacnet.settings.define(' + JSON.stringify(fields, null, 2) + ');\nawait vacnet.tools.activate("daily-goal");',
  };
  const text = exportPackage(original);
  const upgraded = await verifiedPackage(text, current.id, await sha256Hex(text));
  expect(upgraded).toEqual(current);
  expect(upgraded.source).toContain('"below-verdict"');
  await expect(verifiedPackage(text, current.id, '0'.repeat(64))).rejects.toThrow();
  const modified = exportPackage({ ...original, source: original.source + '//' });
  await expect(verifiedPackage(modified, current.id, await sha256Hex(modified))).rejects.toThrow();
});

it('rejects invalid declared checksums and substitutions for a bundled release', async () => {
  const items = storePackages('en');
  const timer = items.find(item => item.id === 'review-timer')!;
  for (const sha256 of ['', 'x'.repeat(64), 123, null]) {
    const catalog = JSON.stringify({ version: 1, packages: [{ ...timer, sha256 }] });
    expect(() => verifiedCatalog(catalog, items)).toThrow();
  }
  const changed = { ...timer, source: '// different script' };
  const text = exportPackage(changed);
  await expect(verifiedPackage(text, timer.id, await sha256Hex(text))).rejects.toThrow();
  const update = exportPackage({ ...changed, version: '1.1.0' });
  await expect(verifiedPackage(update, timer.id, await sha256Hex(update))).resolves.toMatchObject({
    version: '1.1.0', source: changed.source,
  });
});

it('verifies built-in packages strictly and accepts SHA-256-checked external pure-JS packages', async () => {
  const items = storePackages('en');
  const first = items[0]!;
  const catalog = (packages: unknown[]) => JSON.stringify({ version: 1, packages });
  for (const locale of ['en', 'ru', 'es', 'de', 'pt-BR', 'zh-CN'] as const) {
    const local = storePackages(locale);
    expect(local).toHaveLength(11);
    expect(local.every(item => item.version === '1.0.0')).toBe(true);
    expect(local.every(isPluginDraft)).toBe(true);
    expect(verifiedCatalog(catalog(items), local).map(e => e.id)).toEqual(local.map(p => p.id));
    for (const item of local.slice(0, 7)) expect(item.permissions).toEqual(['tool.' + item.id]);
  }
  for (const item of items) {
    expect(await verifiedPackage(exportPackage(item), item.id)).toMatchObject(item);
  }
  for (const entries of [[first, first], [{ ...first, version: '2' }], [], [{ id: 'other', version: '1.0.0' }]]) {
    expect(() => verifiedCatalog(catalog(entries), items)).toThrow();
  }
  expect(isPluginDraft({ ...first, permissions: ['tool.custom-background'] })).toBe(false);
  for (const bad of [exportPackage({ ...first, source: '// changed' }), exportPackage(first, { zoom: 2 }),
    exportPackage({ ...first, permissions: ['review.submit'] })]) {
    await expect(verifiedPackage(bad, first.id)).rejects.toThrow();
  }

  // Dynamic pure-JS package verified via SHA-256:
  const external = {
    id: 'community-clock',
    name: 'Community Clock',
    author: 'Community',
    description: 'External pure JS plugin',
    version: '1.0.0',
    apiVersion: 2 as const,
    permissions: ['ui.cards' as const],
    source: "vacnet.ui.setCard({ slot: 'review', text: 'ok' });",
  };
  const externalText = exportPackage(external);
  const externalSha = await sha256Hex(externalText);
  const parsedCatalog = verifiedCatalog(catalog([{ ...external, category: 'player', sha256: externalSha }]), items);
  expect(parsedCatalog[0]).toMatchObject({ id: 'community-clock', external: true, sha256: externalSha });
  expect(await verifiedPackage(externalText, 'community-clock', externalSha)).toMatchObject({ id: 'community-clock' });
  await expect(verifiedPackage(externalText + ' ', 'community-clock', externalSha)).rejects.toThrow();
  await expect(verifiedPackage(externalText, 'community-clock')).rejects.toThrow();

  // External package claiming tool.* grant must still be rejected even with matching SHA-256:
  const spoofTool = exportPackage({ ...first, source: '// tampered' });
  const spoofSha = await sha256Hex(spoofTool);
  await expect(verifiedPackage(spoofTool, first.id, spoofSha)).rejects.toThrow();

  // Host fast-path matches canonical tool.* wrappers across all locales and rejects edits:
  for (const locale of ['en', 'ru', 'es', 'de', 'pt-BR', 'zh-CN'] as const) {
    for (const toolPkg of storePackages(locale).slice(0, 7)) {
      expect(parseBuiltinToolScript(toolPkg)?.id).toBe(toolPkg.id);
      expect(parseBuiltinToolScript({ ...toolPkg, source: toolPkg.source + '\n// extra' })).toBeNull();
      expect(parseBuiltinToolScript({ ...toolPkg, permissions: [`tool.${toolPkg.id}`, 'ui.cards'] as typeof toolPkg.permissions })).toBeNull();
    }
  }
});
