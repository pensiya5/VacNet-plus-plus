import { chromium, expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { dismissFirstRunWelcome, useLinearFixture, verdictFill } from './extensionHelpers';

const reviewUrl = 'https://www.counter-strike.net/vacnet/clips';

test('distinguishes store URL, download and verification failures and recovers on retry', async () => {
  const context = await openReviewFixture();
  try {
    const url = 'http://127.0.0.1:47815/catalog.json';
    const headers = { 'Access-Control-Allow-Origin': '*' };
    let response = { status: 503, body: '' };
    await context.route('http://127.0.0.1:47815/**', route =>
      route.fulfill({ ...response, headers, contentType: 'application/json' }));
    const page = context.pages()[0]!;
    const panel = page.locator('vacnet-live-panel');
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Plugins', exact: true }).click();
    await panel.getByRole('button', { name: 'Store', exact: true }).click();
    const summary = panel.locator('summary').filter({ hasText: 'Catalog URL' });
    await summary.click();
    const input = panel.locator('input[type=url]');
    await expect(input).toHaveValue('');
    await expect(input).toHaveAttribute('placeholder', 'http://127.0.0.1:47815/catalog.json');
    const load = panel.getByRole('button', { name: 'Load from link' });
    const alert = panel.getByRole('alert');
    await input.fill(url + '?invalid');
    await load.click();
    await expect(alert).toContainText('Unsupported catalog URL');
    await input.fill(url);
    await load.click();
    await expect(alert).toContainText('Could not read the catalog');
    await expect(panel.getByRole('listitem')).toHaveCount(11);
    response = { status: 200, body: '{}' };
    await load.click();
    await expect(alert).toContainText('invalid catalog');
    response.body = JSON.stringify({ version: 1, packages: [
      { id: 'example', name: 'Example', version: '1.0.0', sha256: 'a'.repeat(64) },
    ] });
    await load.click();
    await expect(summary).toContainText('Connected');
    await expect(alert).toHaveCount(0);
    const install = panel.getByRole('button', { name: 'Install', exact: true });
    response = { status: 404, body: '' };
    await install.click();
    await expect(alert).toContainText('Could not download the plugin');
    response = { status: 200, body: '{}' };
    await install.click();
    await expect(alert).toContainText('Plugin verification failed');
    await panel.getByRole('button', { name: 'Built-in catalog', exact: true }).click();
    await expect(alert).toHaveCount(0);
    await expect(panel.getByRole('listitem')).toHaveCount(11);
  } finally {
    await context.close();
  }
});

test('auto-updates from the installed catalog while preserving settings and disabled state', async () => {
  const context = await openReviewFixture();
  let version = '1.0.0';
  await context.route('http://127.0.0.1:47815/**', route => {
    const item = {
      id: 'local-example', name: 'Local Example', version, author: 'Fixture', apiVersion: 2, permissions: [],
      source: 'await vacnet.settings.define([{ key: "size", type: "number", label: "Example size", default: 10 }]);',
    };
    const text = JSON.stringify(item);
    const body = route.request().url().endsWith('/catalog.json') ? JSON.stringify({ version: 1, packages: [
      { id: item.id, name: item.name, version, sha256: createHash('sha256').update(text).digest('hex') },
    ] }) : text;
    return route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body });
  });
  try {
    const page = context.pages()[0]!;
    const plugins = page.locator('vacnet-live-tools').getByRole('button', { name: 'Plugins', exact: true });
    const panel = page.locator('vacnet-live-panel');
    await plugins.click();
    await panel.getByRole('button', { name: 'Store', exact: true }).click();
    await panel.locator('summary').filter({ hasText: 'Catalog URL' }).click();
    await panel.locator('input[type=url]').fill('http://127.0.0.1:47815/catalog.json');
    await panel.getByRole('button', { name: 'Load from link' }).click();
    await expect(panel.getByText('Local Example', { exact: true })).toBeVisible();
    const install = panel.getByRole('button', { name: 'Install', exact: true });
    await install.click();
    await install.click();
    const size = panel.getByLabel('Example size');
    await size.fill('24');
    await size.press('Tab');
    await panel.getByRole('switch').click();
    await expect(panel.getByRole('switch')).not.toBeChecked();
    version = '1.1.0';
    await page.reload();
    await plugins.click();
    await expect(panel.getByText('v1.1.0', { exact: true })).toBeVisible();
    await expect(panel.getByRole('switch')).not.toBeChecked();
    await panel.getByRole('switch').click();
    await expect(size).toHaveValue('24');
    await panel.getByRole('button', { name: 'Edit', exact: true }).click();
    await panel.getByLabel('Plugin code (JavaScript)').fill('// local edits');
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    await expect(size).toHaveCount(0);
    version = '1.2.0';
    await page.reload();
    await plugins.click();
    await expect(panel.getByText('v1.1.0', { exact: true })).toBeVisible();
    await expect(panel.getByText('Running', { exact: true })).toBeVisible();
    await expect(size).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('daily goal switches between statistics and verdict, counts retries once and notifies once', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    const stats = page.locator('vacnet-live-tools').getByRole('button', { name: 'Statistics', exact: true });
    const panel = page.locator('vacnet-live-panel');
    const plugins = page.locator('vacnet-live-tools').getByRole('button', { name: 'Plugins', exact: true });
    const close = panel.getByRole('button', { name: 'Close panel' });
    const target = panel.getByLabel('Clips per day');
    const placement = panel.getByRole('checkbox', { name: 'Show progress below “Your verdict”' });
    const cards = page.locator('.verdict-column + vacnet-live-review-cards');
    const progress = cards.getByRole('progressbar', { name: 'Daily goal' });
    await stats.click();
    await expect(target).toHaveCount(0);
    await close.click();
    await plugins.click();
    await panel.getByRole('button', { name: 'Store', exact: true }).click();
    await panel.getByRole('button', { name: 'Statistics', exact: true }).click();
    await expect(panel.getByRole('listitem')).toHaveCount(3);
    const goalItem = panel.getByRole('listitem').filter({ hasText: 'Daily goal' });
    await expect(goalItem).toBeVisible();
    await goalItem.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(panel.getByRole('searchbox')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(panel.getByText('Running', { exact: true })).toBeVisible();
    await expect(target).toHaveValue('10');
    await expect(placement).toBeChecked();
    await close.click();
    await expect(cards.getByText('0 / 10', { exact: true })).toBeVisible();
    await plugins.click();
    await placement.uncheck();
    await target.fill('3');
    await target.press('Tab');
    await close.click();
    await page.reload();
    await stats.click();
    await expect(panel.getByRole('progressbar', { name: 'Daily goal' })).toHaveAttribute('max', '3');
    await expect(cards).toBeHidden();
    await expect(target).toHaveCount(0);
    await close.click();
    await expect(cards).toBeHidden();
    await plugins.click();
    await expect(placement).not.toBeChecked();
    await expect(target).toHaveValue('3');
    await target.fill('1');
    await target.press('Tab');
    await placement.check();
    await close.click();
    await expect(progress).toBeVisible();
    await expect(progress).toHaveAttribute('max', '1');
    await expect(cards.getByLabel('Clips per day')).toHaveCount(0);
    await page.screenshot({ path: 'artifacts/portal/daily-goal-verdict.png' });
    await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
    await page.locator('input[name=cheating][value=negative]').press('Space');
    await page.locator('#submitVerdictButton').click();
    await expect(page.locator('vacnet-live-overlay').getByText(/Daily goal reached/)).toBeVisible();
    await expect(stats).not.toContainText('🔥');
    await expect(progress).toHaveAttribute('value', '1');
    await expect(cards.getByText('Day streak · 1')).toBeVisible();
    await page.locator('input[name=cheating][value=skip]').press('Space');
    await page.locator('#submitVerdictButton').click();
    await stats.click();
    await expect(cards).toBeHidden();
    await expect(panel.getByText('Current session')).toBeVisible();
    await expect(panel.getByRole('progressbar', { name: 'Daily goal' })).toHaveCount(0);
    await expect(panel.getByText('Day streak · 1')).toHaveCount(0);
    await page.screenshot({ path: 'artifacts/portal/statistics-without-daily-goal.png' });
    await page.reload();
    await expect(cards.getByText('1 / 1', { exact: true })).toBeVisible();
    await stats.click();
    await expect(panel.getByText('Current session')).toBeVisible();
    await expect(panel.getByRole('progressbar', { name: 'Daily goal' })).toHaveCount(0);
    await expect(target).toHaveCount(0);
    await expect(page.locator('vacnet-live-overlay').getByText(/Daily goal reached/)).toHaveCount(0);
    await close.click();
    await plugins.click();
    await expect(target).toHaveValue('1');
    await expect(placement).toBeChecked();
    await panel.getByRole('switch').click();
    await expect(stats).not.toContainText('🔥');
    await close.click();
    await expect(cards).toBeHidden();
    await stats.click();
    await expect(panel.getByRole('progressbar', { name: 'Daily goal' })).toHaveCount(0);
    await close.click();
    await plugins.click();
    await panel.getByRole('switch').click();
    await expect(placement).toBeChecked();
    await expect(stats).not.toContainText('🔥');
    await placement.uncheck();
    await expect(stats).toContainText('🔥');
    await close.click();
    await expect(cards).toBeHidden();
    await stats.click();
    await expect(panel.getByText('1 / 1', { exact: true })).toBeVisible();
    await expect(panel.getByText('Day streak · 1')).toBeVisible();
    await page.screenshot({ path: 'artifacts/portal/daily-goal.png' });
    await expect(page.locator('vacnet-live-overlay').getByText(/Daily goal reached/)).toHaveCount(0);
  } finally { await context.close(); }
});

test('daily goal adds placement to an existing Russian installation without resetting the target', async () => {
  const context = await openReviewFixture('ru-RU');
  try {
    const page = context.pages()[0]!;
    await page.setViewportSize({ width: 1920, height: 1080 });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    await worker.evaluate(async () => {
      const scope = globalThis as unknown as {
        chrome: { storage: { local: { set(values: Record<string, unknown>): Promise<void> } } };
      };
      const fields = [{ key: 'target', label: 'Клипов в день', type: 'number', default: 10, min: 1, max: 500 }];
      await scope.chrome.storage.local.set({
        'vacnet.live.plugin-draft.daily-goal': {
          id: 'daily-goal', name: 'Цель на день', version: '1.0.0', enabled: true, author: 'VacNet++',
          description: 'Задайте цель в статистике, поддерживайте серию дней и получайте уведомления на половине и при выполнении цели.',
          apiVersion: 2, permissions: ['tool.daily-goal'],
          source: 'await vacnet.settings.define(' + JSON.stringify(fields, null, 2) + ');\nawait vacnet.tools.activate("daily-goal");',
        },
        'vacnet.live.plugin-settings.daily-goal': { target: 17 },
      });
    });
    await page.reload();
    const panel = page.locator('vacnet-live-panel');
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Плагины' }).click();
    await expect(panel.getByLabel('Клипов в день')).toHaveValue('17');
    await expect(panel.getByText('v1.0.0', { exact: true })).toBeVisible();
    await expect(panel.getByText(/Задайте цель в статистике/)).toHaveCount(0);
    await expect(panel.getByLabel('Показывать прогресс под панелью «Ваш вердикт»')).toBeChecked();
    await panel.screenshot({ path: 'artifacts/portal/daily-goal-settings-ru.png' });
    await panel.getByRole('button', { name: 'Закрыть панель' }).click();
    const cards = page.locator('.verdict-column + vacnet-live-review-cards');
    await page.reload();
    await expect(cards.getByText('0 / 17', { exact: true })).toBeVisible();
    for (const width of [1920, 800]) {
      await page.setViewportSize({ width, height: 1080 });
      const verdict = (await page.locator('.verdict-column').boundingBox())!;
      const box = (await cards.boundingBox())!;
      expect(box.y).toBeGreaterThan(verdict.y + verdict.height);
      expect(box.x).toBeCloseTo(verdict.x, 0);
      expect(box.width).toBeCloseTo(verdict.width, 0);
      if (width === 1920) await page.screenshot({
        path: 'artifacts/portal/daily-goal-verdict-ru.png',
        clip: { ...verdict, height: box.y + box.height - verdict.y },
      });
    }
  } finally { await context.close(); }
});

test('offers merge first for clip history and asks again before replacing it', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Clip history', exact: true }).click();
    const panel = page.locator('vacnet-live-panel');
    const dialog = panel.getByRole('alertdialog');
    const merge = dialog.getByRole('button', { name: 'Merge history' });
    const upload = (taskId: string) => panel.getByLabel('Upload backup', { exact: true }).setInputFiles({
      name: 'history.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ version: 4, stats: { repeats: 0 }, entries: {
        row: { taskId, videoId: 'abc', clipKey: 'video:abc|start:0|end:8000', range: { start: 0, end: 8 },
          identityVersion: 2, timestamp: 1700000000000, reviewType: 'cheating', cheating: 'negative', badClip: false },
      } })),
    });
    await upload('123');
    await expect(merge).toBeFocused();
    await expect(merge).toHaveCSS('font-weight', '750');
    await merge.click();
    await expect(panel.getByRole('listitem')).toContainText('123');
    await upload('456');
    await merge.click();
    await expect(panel.getByRole('listitem')).toHaveCount(2);
    await upload('456');
    await dialog.getByRole('button', { name: 'Replace…' }).click();
    await expect(dialog).toContainText('Replace only clip history?');
    await expect(panel.getByRole('listitem')).toHaveCount(2);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(merge).toBeFocused();
    await dialog.getByRole('button', { name: 'Replace…' }).click();
    await dialog.getByRole('button', { name: 'Replace', exact: true }).click();
    await expect(panel.getByRole('listitem')).toHaveCount(1);
    await expect(panel.getByRole('listitem')).toContainText('456');
  } finally { await context.close(); }
});

test('restoring presets requires manual confirmation and retries replace the local attempt', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    const history = page.locator('vacnet-live-tools').getByRole('button', { name: 'Clip history', exact: true });
    const panel = page.locator('vacnet-live-panel');
    await history.click();
    const backup = {
      schemaVersion: 2, history: [],
      settings: { locale: 'en', presetsEnabled: true, instantSubmit: true, autoCheckUpdates: false },
      presets: [{
        slot: 1, name: 'Restored', format: 'modern', instantSubmit: true,
        answers: [{ groupId: 'verdict', verdictId: 'negative' }],
      }],
    };
    await panel.getByLabel('Upload backup', { exact: true }).setInputFiles({
      name: 'fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
    });
    const dialog = panel.getByRole('alertdialog');
    await dialog.getByRole('button', { name: 'Replace…' }).click();
    await expect(dialog).toContainText('Imported presets will require confirmation');
    await dialog.getByRole('button', { name: 'Replace', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press('Escape');
    const tile = page.getByRole('button', { name: 'Restored', exact: true });
    await expect(tile).toBeVisible();
    await page.evaluate(() => {
      document.dispatchEvent(new Event('fixture:watched'));
      document.body.tabIndex = -1;
      document.body.focus();
    });
    await page.keyboard.press('1');
    await expect(page.locator('input[name=cheating][value=negative]')).toBeChecked();
    await expect(page.locator('body')).not.toHaveAttribute('data-submitted', /.+/);
    await tile.click();
    await expect(page.locator('body')).not.toHaveAttribute('data-submitted', /.+/);
    const confirm = page.locator('#submitVerdictButton');
    await confirm.click();
    await expect(page.locator('body')).toHaveAttribute('data-submitted', 'negative');
    await page.locator('input[name=cheating][value=skip]').press('Space');
    await confirm.click();
    await expect(page.locator('body')).toHaveAttribute('data-submitted', 'skip');
    await history.click();
    await expect(panel.getByText(/Server acceptance is unknown/)).toBeVisible();
    await expect(panel.getByRole('listitem')).toHaveCount(1);
    await expect(panel.getByRole('listitem')).toContainText('Unclear');
  } finally {
    await context.close();
  }
});

test('preserves both preset drafts when two tabs choose the same slot', async () => {
  const context = await openReviewFixture();
  try {
    const first = context.pages()[0]!;
    const second = await context.newPage();
    await second.goto(reviewUrl);
    await first.locator('vacnet-live-toolbar').getByRole('button', { name: 'Presets', exact: true }).click();

    const openEditor = async (page: typeof first, name: string) => {
      await page.getByRole('region', { name: 'Presets' }).getByRole('button', { name: 'Create preset' }).click();
      const dialog = page.getByRole('dialog', { name: 'Create preset' });
      await dialog.getByRole('textbox', { name: 'Name' }).fill(name);
      await expect(dialog.getByRole('combobox', { name: 'Preset slot' })).toHaveValue('1');
      return dialog;
    };
    const firstEditor = await openEditor(first, 'First draft');
    const secondEditor = await openEditor(second, 'Second draft');
    await firstEditor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(firstEditor).toBeHidden();

    await expect(secondEditor.getByRole('alert')).toHaveText('This slot is occupied. Choose a free slot.');
    await expect(secondEditor.getByRole('textbox', { name: 'Name' })).toHaveValue('Second draft');
    await expect(secondEditor.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await secondEditor.getByRole('combobox', { name: 'Preset slot' }).selectOption('2');
    await secondEditor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(secondEditor).toBeHidden();
    await expect(first.getByRole('button', { name: 'First draft', exact: true })).toBeVisible();
    await expect(first.getByRole('button', { name: 'Second draft', exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('keeps presets between video and verdict on a two-column portal grid', async () => {
  const context = await openReviewFixture('ru-RU');
  try {
    const page = context.pages()[0]!;
    await page.setViewportSize({ width: 2560, height: 1265 });
    await page.goto(`${reviewUrl}?format=legacy`);
    await page.addStyleTag({ content: `
      .page-container .review-layout {
        display: grid;
        grid-template-columns: minmax(0, 1fr) clamp(390px, 26vw, 580px);
        grid-template-rows: minmax(0, 1fr);
        height: calc(100dvh - 174px);
      }
      .video-column { min-height: 0; }
    ` });
    const toggle = page.locator('vacnet-live-toolbar').getByRole('button', { name: 'Пресеты', exact: true });
    const presets = page.getByRole('region', { name: 'Пресеты', exact: true });
    const frame = page.locator('.videocontainer');
    const verdict = page.locator('.verdict-column');
    await expect(toggle).toBeEnabled();
    for (const width of [2560, 1920, 1280, 390]) {
      await page.setViewportSize({ width, height: width === 2560 ? 1265 : 900 });
      const initialWidth = (await frame.boundingBox())!.width;
      const sidebar = (await verdict.boundingBox())!;
      await toggle.click();
      await expect(presets).toBeVisible();
      const video = (await frame.boundingBox())!;
      const middle = (await presets.boundingBox())!;
      const right = (await verdict.boundingBox())!;
      if (width > 960) {
        expect(video.width).toBeCloseTo(initialWidth, 1);
        expect(middle.x).toBeCloseTo(sidebar.x, 1);
        expect(middle.width + 16 + right.width).toBeCloseTo(sidebar.width, 1);
        if (width === 2560) {
          expect(middle.width).toBe(120);
          expect(right.width).toBe(444);
        }
        expect(middle.x).toBeGreaterThan(video.x + video.width);
        expect(right.x).toBeGreaterThan(middle.x + middle.width);
        expect(middle.y).toBeCloseTo(video.y, 1);
        expect(right.y).toBeCloseTo(video.y, 1);
        expect(right.x + right.width).toBeLessThanOrEqual(width);
      } else {
        expect(middle.y).toBeGreaterThan(video.y + video.height);
        expect(right.y).toBeGreaterThan(middle.y + middle.height);
      }
      await toggle.click();
      await expect(presets).toBeHidden();
      expect((await frame.boundingBox())!.width).toBeCloseTo(initialWidth, 1);
    }
  } finally {
    await context.close();
  }
});

test('keeps the video visible when the site wraps the review grid in a flex container', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    await page.getByRole('heading', { name: 'Your verdict' }).waitFor();
    await page.addStyleTag({ content: `
      .page-container, .video-column { display: flex; flex-direction: column; }
      .video-js { position: relative; }
      .video-js > video { position: absolute; inset: 0; }
    ` });

    const frame = page.locator('.videocontainer');
    await expect.poll(async () => (await frame.boundingBox())?.width ?? 0).toBeGreaterThan(400);
    const bounds = (await frame.boundingBox())!;
    expect(bounds.width / bounds.height).toBeCloseTo(16 / 9, 1);
    const verdict = (await page.locator('.verdict-column').boundingBox())!;
    expect(verdict.x).toBeGreaterThan(bounds.x + bounds.width);

    const play = page.locator('vacnet-live-player').getByRole('button', { name: 'Play', exact: true });
    await expect(play).toBeInViewport();
    const button = (await play.boundingBox())!;
    expect(button.y).toBeGreaterThan(bounds.y);
    expect(button.y + button.height).toBeLessThanOrEqual(bounds.y + bounds.height);
  } finally {
    await context.close();
  }
});

test('reset invalidates a shortcut whose preset is still loading', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const toolbar = page.locator('vacnet-live-toolbar');
    const overlay = page.locator('vacnet-live-overlay');
    await toolbar.getByRole('button', { name: 'Presets', exact: true }).click();
    await page.getByRole('button', { name: 'Create preset' }).click();
    const modal = overlay.getByRole('dialog', { name: 'Create preset' });
    await modal.getByRole('textbox', { name: 'Name' }).fill('Recheck');
    await modal.getByRole('radio', { name: 'Not cheating', exact: true }).check();
    await modal.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Recheck', exact: true })).toBeVisible();

    await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
    const positive = page.locator('input[name=cheating][value=positive]');
    await positive.press('Space');
    await expect(positive).toBeChecked();
    await positive.blur();
    await worker.evaluate(() => {
      const scope = globalThis as typeof globalThis & {
        chrome: { storage: { local: { get(key: string): Promise<unknown> } } };
        releasePendingRead?: () => void;
        presetReadPending?: boolean;
      };
      const storage = scope.chrome.storage.local;
      const get = storage.get.bind(storage);
      const pending = new Promise<void>((release) => {
        scope.releasePendingRead = () => { storage.get = get; release(); };
      });
      storage.get = async (key) => {
        if (key === 'vacnet.live.state.v1') {
          scope.presetReadPending = true;
          await pending;
        }
        return get(key);
      };
    });

    await page.keyboard.press('1');
    await expect.poll(() => worker.evaluate(() =>
      (globalThis as typeof globalThis & { presetReadPending?: boolean }).presetReadPending,
    )).toBe(true);
    const reset = page.getByRole('button', { name: 'Cancel', exact: true });
    await reset.click();
    await expect(reset).toBeHidden();
    await worker.evaluate(() =>
      (globalThis as typeof globalThis & { releasePendingRead?: () => void }).releasePendingRead?.(),
    );
    await expect(page.locator('input[name=cheating]:checked').waitFor({ state: 'attached', timeout: 750 }))
      .rejects.toThrow(/Timeout/);
  } finally {
    await context.close();
  }
});

test('finds a saved review by the published ID and restores a backup after a schema error', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    await expect(page.locator('.vacnet-clip-details').getByText('12345', { exact: true })).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
    await page.locator('input[name=cheating][value=positive]').press('Space');
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();

    const history = page.locator('vacnet-live-tools').getByRole('button', { name: 'Clip history', exact: true });
    const panel = page.locator('vacnet-live-panel');
    await history.click();
    await panel.getByRole('searchbox').fill('12345');
    await expect(panel.getByRole('listitem')).toContainText('12345');

    const journal = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Download clip history' }).click();
    const file = await journal;
    expect(file.suggestedFilename()).toMatch(/^vacnet-history-\d{4}-\d{2}-\d{2}\.json$/);
    const data = JSON.parse(await readFile(await file.path(), 'utf8'));
    expect(data).toMatchObject({ version: 4, stats: { repeats: 0 } });
    expect(Object.values(data.entries)).toMatchObject([{
      taskId: '12345', reviewType: 'cheating', cheating: 'positive', aimassist: 'skip',
      range: { start: 0, end: 8 }, identityVersion: 2,
    }]);

    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Download backup', exact: true }).click();
    const backup = await readFile(await (await download).path());
    await worker.evaluate(async () => {
      const scope = globalThis as typeof globalThis & { chrome: {
        storage: { local: { set(items: Record<string, unknown>): Promise<void> } };
      } };
      await scope.chrome.storage.local.set({ 'vacnet.live.state.v1': { schemaVersion: 999 } });
    });
    await page.reload();
    await history.click();
    await expect(panel.getByRole('alert')).toHaveText('Could not read or save local data.');
    await panel.getByLabel('Upload backup', { exact: true }).setInputFiles({
      name: 'vacnet-backup.json', mimeType: 'application/json', buffer: backup,
    });
    const importDialog = panel.getByRole('alertdialog', { name: 'Upload backup' });
    await expect(importDialog).toBeVisible();
    await importDialog.getByRole('button', { name: 'Replace', exact: true }).click();
    await expect(panel.getByRole('listitem')).toContainText('12345');
    await expect(panel.getByRole('alert')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('keeps light-theme modal controls readable, validates backup before confirm, and supports zoom pan and outside-click menu close', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    const toolbar = page.locator('vacnet-live-toolbar');
    const footer = page.locator('vacnet-live-tools');
    const overlay = page.locator('vacnet-live-overlay');

    await footer.getByRole('button', { name: 'Themes', exact: true }).click();
    await page.locator('vacnet-live-panel').getByRole('button', { name: 'Light', exact: true }).click();
    await page.locator('vacnet-live-panel').getByRole('button', { name: 'Close panel' }).click();
    await toolbar.getByRole('button', { name: 'Presets', exact: true }).click();

    // Light theme styles must apply to portal-module controls inside Shadow DOM modal.
    await page.getByRole('button', { name: 'Create preset' }).click();
    const modal = overlay.getByRole('dialog', { name: 'Create preset' });
    const input = modal.getByRole('textbox', { name: 'Name' });
    const choice = modal.locator('label').filter({ hasText: /^Cheating$/ });
    const save = modal.getByRole('button', { name: 'Save', exact: true });
    await expect(input).toHaveCSS('background-color', 'rgb(243, 243, 245)');
    await expect(choice).toHaveCSS('background-color', 'rgb(243, 243, 245)');
    await expect(save).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(save).toHaveCSS('color', 'rgb(255, 255, 255)');
    await page.keyboard.press('Escape');

    // Invalid JSON backup must reject before confirm and not poison storageError in footer.
    await footer.getByRole('button', { name: 'Clip history', exact: true }).click();
    const panel = page.locator('vacnet-live-panel');
    let dialogOpened = false;
    page.on('dialog', (dialog) => { dialogOpened = true; void dialog.dismiss(); });
    await panel.getByLabel('Upload backup', { exact: true }).setInputFiles({
      name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{bad'),
    });
    expect(dialogOpened).toBe(false);
    await expect(panel.getByRole('alert')).toHaveText('The JSON backup is invalid or exceeds the restore limits.');
    await expect(panel.getByRole('alert')).toHaveCSS('color', 'rgb(179, 29, 58)');
    await page.keyboard.press('Escape');
    await expect(footer.getByRole('alert')).toHaveCount(0);

    // Dismiss the volume popover and verify keyboard zoom still allows dragging.
    const player = page.locator('vacnet-live-player');
    const volume = player.getByRole('slider', { name: 'Volume' });
    await player.getByRole('button', { name: 'Mute', exact: true }).hover();
    await expect(volume).toBeVisible();
    await page.locator('.verdict-column').click({ position: { x: 10, y: 10 } });
    await expect(volume).toBeHidden();
    await page.keyboard.press('z');

    const video = page.locator('.video-column video');
    const box = (await video.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 20);
    await page.mouse.up();
    await expect(video).toHaveJSProperty('paused', true);
    const translate = await video.evaluate((node: HTMLVideoElement) => node.style.translate);
    expect(translate).not.toBe('');
    expect(translate).not.toBe('0% 0%');
  } finally {
    await context.close();
  }
});

test('activates live overlay after SPA navigation into /vacnet/clips', async () => {
  const extension = resolve('.output/chrome-mv3');
  const [fixture, media] = await Promise.all([
    readFile('tests/fixtures/portal-native.html', 'utf8'), readFile('tests/fixtures/demo-review.webm'),
  ]);
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', locale: 'en-US',
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  try {
    const otherUrl = 'https://www.counter-strike.net/vacnet/clips-other';
    await context.route('**/*', (route) => {
      const requested = route.request().url();
      if (requested.startsWith('chrome-extension://')) return route.continue();
      if (requested === otherUrl) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' });
      if (requested === reviewUrl || requested.startsWith(reviewUrl + '?')) {
        return route.fulfill({ contentType: 'text/html', body: fixture });
      }
      if (requested === new URL('/vacnet/test-clip.webm', reviewUrl).href) {
        return route.fulfill({ contentType: 'video/webm', body: media });
      }
      return route.abort();
    });
    await dismissFirstRunWelcome(context);
    await useLinearFixture(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(otherUrl);
    await expect(page.locator('vacnet-live-player')).toHaveCount(0);
    await page.evaluate((html) => {
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      history.pushState({}, '', '/vacnet/clips');
      document.body.replaceChildren(...Array.from(parsed.body.childNodes, (node) => document.importNode(node, true)));
    }, fixture);
    await expect(page.locator('vacnet-live-player')).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Your verdict' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('resumes playback after verdict selection when .vjs-play-locked is active', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    const player = page.locator('vacnet-live-player');
    const video = page.locator('video');
    await expect(video).toHaveJSProperty('duration', 8);

    const play = player.getByRole('button', { name: 'Play', exact: true });
    await expect(play).toBeVisible({ timeout: 15_000 });
    await page.locator('.vjs-control-bar').evaluate((controls) => controls.classList.add('vjs-play-locked'));
    await expect(play).toBeDisabled();

    await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
    await page.locator('input[name=cheating][value=negative]').press('Space');
    await expect(play).toBeEnabled();
    await play.click();
    await expect(video).toHaveJSProperty('paused', false);

    await player.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(video).toHaveJSProperty('paused', true);

    await page.locator('#backbutton').click();
    await expect(play).toBeDisabled();
  } finally {
    await context.close();
  }
});

test('moves an existing preset to a new slot during edit', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    const toolbar = page.locator('vacnet-live-toolbar');
    const overlay = page.locator('vacnet-live-overlay');

    await toolbar.getByRole('button', { name: 'Presets', exact: true }).click();
    await page.getByRole('button', { name: 'Create preset' }).click();
    const modal = overlay.getByRole('dialog', { name: 'Create preset' });
    await modal.getByRole('textbox', { name: 'Name' }).fill('First Slot');
    await modal.getByRole('radio', { name: 'Not cheating', exact: true }).check();
    await modal.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'First Slot', exact: true })).toHaveAttribute('title', '1: First Slot');

    await page.getByRole('button', { name: 'Edit preset First Slot', exact: true }).click();
    const editModal = overlay.getByRole('dialog', { name: 'Edit preset' });
    await editModal.getByRole('combobox', { name: 'Preset slot' }).selectOption('4');
    await editModal.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editModal).toBeHidden();
    await expect(page.getByRole('button', { name: 'First Slot', exact: true })).toHaveAttribute('title', '4: First Slot');

    const negative = page.locator('input[name=cheating][value=negative]');
    await page.evaluate(() => {
      document.dispatchEvent(new Event('fixture:watched'));
      document.body.tabIndex = -1;
      document.body.focus();
    });
    await page.keyboard.press('Digit1');
    await expect(negative).not.toBeChecked();
    await page.keyboard.press('Digit4');
    await expect(negative).toBeChecked();
  } finally {
    await context.close();
  }
});

test('auto-verdict fills untouched four-category defaults and keeps manual changes', async () => {
  const context = await openReviewFixture('ru-RU');
  try {
    const page = context.pages()[0]!;
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(reviewUrl + '?format=legacy');
    const auto = page.getByRole('button', { name: 'Автовердикт', exact: true });
    await expect(auto).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('video')).toHaveJSProperty('duration', 8);
    const answers = ['aim-negative', 'wall-positive', 'bhop-skip', 'bot-negative'];
    for (const id of answers) await page.locator('#' + id).press('Space');
    await page.locator('#submitVerdictButton').click();
    await expect(page.locator('.vacnet-clip-details [data-field="clipStatus"]')).toHaveText('Повтор');

    // A new task for the same segment starts with all four native "Unclear" options checked.
    const repeatTask = (id: string) => page.evaluate((taskId) => {
      delete document.body.dataset.submitted;
      document.querySelector('#detailsModalContent a')!.textContent = taskId;
      for (const input of document.querySelectorAll<HTMLInputElement>('.verdictbuttons input[value=skip]')) {
        input.checked = true;
      }
      document.querySelector<HTMLInputElement>('input[name=verdict_task]')!.value = 'synthetic-repeat-' + taskId;
    }, id);
    await repeatTask('12346');
    const card = page.locator('vacnet-live-repeat');
    const apply = card.getByRole('button', { name: 'Выбрать предыдущий ответ' });
    const applied = card.getByRole('button', { name: 'Подставлено' });
    await expect(apply).toBeVisible();
    await expect(page.locator('.verdictbuttons input[value=skip]:checked')).toHaveCount(4);
    await auto.click();
    await expect(applied).toBeDisabled();
    for (const id of answers) await expect(page.locator('#' + id)).toBeChecked();
    await expect(page.locator('body')).not.toHaveAttribute('data-submitted');
    await page.locator('.verdict-column').screenshot({ path: 'artifacts/portal/auto-verdict-ru.png', animations: 'disabled' });

    for (const id of ['aim-skip', 'wall-skip', 'bot-skip']) await page.locator('#' + id).press('Space');
    await expect(apply).toBeEnabled();
    await expect(page.locator('.verdictbuttons input[value=skip]:checked')).toHaveCount(4);
    await repeatTask('12347');
    await expect(applied).toBeDisabled();
    for (const id of answers) await expect(page.locator('#' + id)).toBeChecked();
    await expect(page.locator('body')).not.toHaveAttribute('data-submitted');
  } finally { await context.close(); }
});

test('keeps match details in a single sortable history list, and derives clip novelty when omitted', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    await expect(page.locator('video')).toHaveJSProperty('duration', 8);

    // Replace website Video/Clip status rows with Match ID so novelty is derived locally.
    await page.evaluate(() => {
      const table = document.querySelector('#detailsModalContent .detailstable')!;
      for (const row of Array.from(table.querySelectorAll('tr'))) {
        const key = row.cells[0]?.textContent?.trim().toLowerCase();
        if (key === 'video' || key === 'clip') row.remove();
        if (key === 'task id' || key === 'clip id') row.cells[1]!.textContent = 'task-101';
      }
      const matchRow = document.createElement('tr');
      matchRow.innerHTML = '<td>Match ID</td><td><a href="/matches/MATCH-777">MATCH-777</a></td>';
      table.append(matchRow);
      table.insertAdjacentHTML('beforeend', '<tr><td>Video ID</td><td>video-432</td></tr>');
    });

    const details = page.locator('.vacnet-clip-details');
    await expect(details.locator('[data-field="videoStatus"]')).toHaveText('New');
    await expect(details.locator('[data-field="videoStatus"]')).toHaveAttribute('data-fresh', '');
    await expect(details.locator('[data-field="clipStatus"]')).toHaveText('New');
    await expect(details.locator('[data-field="clipStatus"]')).toHaveAttribute('data-fresh', '');
    await expect(details.locator('dd[data-fresh]')).toHaveCount(2);
    await expect(details.locator('dd[data-repeat]')).toHaveCount(0);

    await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
    await page.locator('input[name=cheating][value=negative]').press('Space');
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-submitted', 'negative');
    // Submitting a non-repeat clip must not flash its own verdict as a "Previous verdict" card.
    await expect(page.locator('vacnet-live-repeat')).toBeHidden();

    const historyBtn = page.locator('vacnet-live-tools').getByRole('button', { name: 'Clip history', exact: true });
    const panel = page.locator('vacnet-live-panel');
    await historyBtn.click();
    await panel.getByRole('searchbox').fill('VIDEO-432');
    const first = panel.getByRole('listitem');
    await expect(first).toContainText('task-101');
    await first.locator('summary').click();
    await expect(first.getByText('MATCH-777', { exact: true })).toBeVisible();
    await expect(first.locator('dd').filter({ hasText: 'Not cheating' })).toBeVisible();
    await expect(first.getByRole('link')).toHaveAttribute('href', 'https://www.counter-strike.net/matches/MATCH-777');
    await expect(first.getByRole('link')).toHaveAttribute('rel', 'noopener noreferrer');
    await first.locator('summary').press('Enter');
    await expect(first.getByRole('link')).toBeHidden();
    await panel.getByRole('button', { name: 'Close panel' }).click();

    // Load a second clip in the same match.
    await page.evaluate(() => {
      delete document.body.dataset.submitted;
      const taskInput = document.querySelector<HTMLInputElement>('input[name=verdict_task]')!;
      taskInput.value = 'synthetic-task-2';
      for (const row of document.querySelectorAll<HTMLTableRowElement>('#detailsModalContent .detailstable tr')) {
        const key = row.cells[0]?.textContent?.trim().toLowerCase();
        if (key === 'task id' || key === 'clip id') {
          row.cells[1]!.textContent = 'task-102';
        }
      }
      for (const input of document.querySelectorAll<HTMLInputElement>('.verdictbuttons input:checked')) {
        input.checked = false;
      }
      document.querySelector('.verdicts-container')?.dispatchEvent(new Event('change', { bubbles: true }));
      const video = document.querySelector('video')!;
      video.src = '/vacnet/test-clip-2.webm';
    });

    await expect(page.locator('video')).toHaveJSProperty('duration', 8);
    await expect(details.getByText('task-102', { exact: true })).toBeVisible();
    await expect(details.locator('[data-field="videoStatus"]')).toHaveText('Repeat');
    await expect(details.locator('[data-field="videoStatus"]')).toHaveAttribute('data-repeat', '');
    await expect(details.locator('[data-field="clipStatus"]')).toHaveText('New');
    await expect(details.locator('[data-field="clipStatus"]')).toHaveAttribute('data-fresh', '');
    await expect(details.locator('dd[data-repeat]')).toHaveCount(1);
    await expect(details.locator('dd[data-fresh]')).toHaveCount(1);

    await page.locator('input[name=cheating][value=negative]').press('Space');
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-submitted', 'negative');
    // Submitting a non-repeat clip must not flash its own verdict as a "Previous verdict" card.
    await expect(page.locator('vacnet-live-repeat')).toBeHidden();
    await expect(details.locator('[data-field="videoStatus"]')).toHaveText('Repeat');
    await expect(details.locator('[data-field="clipStatus"]')).toHaveText('Repeat');
    await expect(details.locator('dd[data-repeat]')).toHaveCount(2);
    await expect(details.locator('dd[data-fresh]')).toHaveCount(0);

    await historyBtn.click();
    await expect(panel.getByRole('checkbox', { name: 'Group by match' })).toHaveCount(0);
    const items = panel.getByRole('listitem');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText('task-102');
    await expect(items.nth(1)).toContainText('task-101');

    await panel.getByRole('combobox', { name: 'Sort order' }).selectOption('oldest');
    await expect(items.nth(0)).toContainText('task-101');
    await expect(items.nth(1)).toContainText('task-102');
    await expect(panel.getByRole('list')).toHaveCount(1);
    await expect(panel.getByRole('heading', { name: 'MATCH-777' })).toHaveCount(0);
    await expect(items).toHaveCount(2);
    await panel.getByRole('button', { name: 'Close panel' }).click();

    // Load the exact same video again: previous verdict card appears right below Clip details.
    await page.evaluate(() => {
      delete document.body.dataset.submitted;
      const taskInput = document.querySelector<HTMLInputElement>('input[name=verdict_task]')!;
      taskInput.value = 'synthetic-task-3';
      for (const row of document.querySelectorAll<HTMLTableRowElement>('#detailsModalContent .detailstable tr')) {
        const key = row.cells[0]?.textContent?.trim().toLowerCase();
        if (key === 'task id' || key === 'clip id') {
          row.cells[1]!.textContent = 'task-103';
        }
      }
      for (const input of document.querySelectorAll<HTMLInputElement>('.verdictbuttons input:checked')) {
        input.checked = false;
      }
      document.querySelector('.verdicts-container')?.dispatchEvent(new Event('change', { bubbles: true }));
    });

    await expect(details.locator('[data-field="videoStatus"]')).toHaveText('Repeat');
    await expect(details.locator('[data-field="clipStatus"]')).toHaveText('New');

    const repeatCard = page.locator('vacnet-live-repeat');
    await expect(repeatCard.getByRole('region', { name: 'Previous verdict' })).toBeVisible();
    await expect(repeatCard.getByText('Not cheating', { exact: true })).toBeVisible();
    const detailsBox = (await details.boundingBox())!;
    const repeatBox = (await repeatCard.boundingBox())!;
    expect(repeatBox.x).toBeGreaterThanOrEqual(detailsBox.x + detailsBox.width - 1);
    expect(Math.abs(repeatBox.y - detailsBox.y)).toBeLessThanOrEqual(2);
    const total = (await page.locator('.vacnet-reviewed-total').boundingBox())!;
    const column = (await page.locator('.verdict-column').boundingBox())!;
    expect(total.x + total.width / 2).toBeCloseTo(column.x + column.width / 2, 0);
    expect(total.y).toBeGreaterThanOrEqual(Math.max(detailsBox.y + detailsBox.height, repeatBox.y + repeatBox.height));
    await repeatCard.getByRole('button', { name: 'Use previous answers' }).click();
    await expect(page.locator('input[name=cheating][value=negative]')).toBeChecked();
    await expect(repeatCard.getByRole('button', { name: 'Applied' })).toBeDisabled();
    await page.screenshot({ path: 'artifacts/portal/repeat-card-under-details.png', animations: 'disabled' });
  } finally {
    await context.close();
  }
});

test('provides deduplication and matchTimestamp to plugins and supports submit badClip: true', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    await expect(page.locator('video')).toHaveJSProperty('duration', 8);
    await page.evaluate(() => {
      const table = document.querySelector('#detailsModalContent .detailstable')!;
      const matchRow = document.createElement('tr');
      matchRow.innerHTML = '<td>Match ID</td><td>MATCH-999</td>';
      table.append(matchRow);
    });

    const footer = page.locator('vacnet-live-tools');
    const panel = page.locator('vacnet-live-panel');
    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();
    await panel.getByRole('button', { name: 'New plugin' }).click();
    await panel.getByRole('textbox', { name: 'Identifier' }).fill('badclip-assistant');
    await panel.getByRole('textbox', { name: 'Name' }).fill('BadClip Assistant');
    await panel.getByLabel('Read history totals and repeats').check();
    await panel.getByLabel('Submit verdicts or report clips').check();
    await panel.getByRole('textbox', { name: 'Plugin code (JavaScript)' }).fill(`
      let lastEvent = null;
      function renderCard() {
        vacnet.ui.setCard({
          slot: 'review',
          title: 'Plugin Probe',
          text: lastEvent
            ? 'dedup=' + lastEvent.deduplication + ';ts=' + lastEvent.clip.matchTimestamp + ';match=' + lastEvent.clip.matchId
            : 'waiting',
          actions: [{ key: 'flag-bad', label: 'Flag bad clip' }],
        });
      }
      vacnet.on('clip-loaded', (ev) => { lastEvent = ev; renderCard(); });
      vacnet.on('card-action', (ev) => {
        if (ev.key === 'flag-bad') void vacnet.emitReviewCommand({ type: 'submit', badClip: true });
      });
      renderCard();
    `);
    await expect(panel.getByRole('button', { name: 'Save and apply' })).toBeDisabled();
    await panel.getByLabel('I allow this code').check();
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    await expect(panel.getByText('Running', { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: 'Close panel' }).click();

    const expectedTs = Date.UTC(2026, 10, 19, 20, 0, 0) / 1000;
    const reviewCards = page.locator('vacnet-live-review-cards');
    await expect(reviewCards.getByText(`dedup=new-match;ts=${expectedTs};match=MATCH-999`)).toBeVisible();
    await reviewCards.getByRole('button', { name: 'Flag bad clip' }).click();
    await expect(page.locator('body')).toHaveAttribute('data-reported', 'true');

    await footer.getByRole('button', { name: 'Clip history', exact: true }).click();
    await expect(panel.getByRole('listitem').getByText(/^Bad clip/)).toBeVisible();
  } finally {
    await context.close();
  }
});

test('extracts clip date from cross-origin replay-video.valve.net WebM metadata across details, metrics, plugins, and history', async () => {
  const extension = resolve('.output/chrome-mv3');
  const [rawHtml, rawWebm] = await Promise.all([
    readFile('tests/fixtures/portal-native.html', 'utf8'),
    readFile('tests/fixtures/demo-review.webm'),
  ]);

  const clipTs = Math.floor(Date.UTC(2026, 10, 30, 9, 5, 2) / 1000);
  const clipTs2 = Math.floor(Date.UTC(2026, 11, 1, 14, 22, 33) / 1000);
  const replayUrl = `https://replay-video.valve.net/cs_overwatch/cl_${'a1'.repeat(32)}.webm?token=secret_query_token`;
  const replayUrlSeconds = `https://replay-video.valve.net/cs_overwatch/cl_${'b2'.repeat(32)}.webm?token=second_secret_token`;
  const html = rawHtml
    .replace('<tr><td>Clip date</td><td>19.11.2026 20:00</td></tr>', '')
    .replace('/vacnet/test-clip.webm', replayUrl);

  const patchWebmDateAndEvent = (rawInt64: bigint, eventSeconds?: number) => {
    const copy = Buffer.from(rawWebm);
    const dateUtc = Buffer.alloc(11);
    dateUtc[0] = 0x44;
    dateUtc[1] = 0x61;
    dateUtc[2] = 0x88;
    dateUtc.writeBigInt64BE(rawInt64, 3);
    copy[66] = 0x96;
    copy[119] = eventSeconds !== undefined ? 0x3a : 0x4e;
    const info = copy.subarray(209, 264);
    info.copy(copy, 198);
    copy[202] = 0x80 | (50 + 11);
    dateUtc.copy(copy, 253);
    if (eventSeconds !== undefined) {
      const ns = BigInt(Math.round(eventSeconds * 1_000_000_000));
      const chapters = Buffer.alloc(20);
      chapters.set([0x10, 0x43, 0xa7, 0x70, 0x8f, 0x45, 0xb9, 0x8c, 0xb6, 0x8a, 0x91, 0x88], 0);
      chapters.writeBigUInt64BE(ns, 12);
      chapters.copy(copy, 178);
    }
    return copy;
  };
  const webm = patchWebmDateAndEvent((BigInt(clipTs) * 1000n - BigInt(Date.UTC(2001, 0, 1, 0, 0, 0, 0))) * 1_000_000n, 4.32);
  const webmSeconds = patchWebmDateAndEvent(BigInt(clipTs2));

  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    locale: 'en-US',
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  try {
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith('chrome-extension://')) return route.continue();
      if (url === reviewUrl) return route.fulfill({ contentType: 'text/html', body: html });
      if (url === replayUrl || url === replayUrlSeconds) {
        const bodyBuf = url === replayUrlSeconds ? webmSeconds : webm;
        const range = route.request().headers()['range'];
        const match = /^bytes=(\d+)-(\d*)$/.exec(range ?? '');
        if (match) {
          const start = Number(match[1]);
          const end = match[2] ? Math.min(Number(match[2]), bodyBuf.length - 1) : bodyBuf.length - 1;
          const slice = bodyBuf.subarray(start, end + 1);
          return route.fulfill({
            status: 206,
            contentType: 'video/webm',
            headers: {
              'Accept-Ranges': 'bytes',
              'Content-Range': `bytes ${start}-${end}/${bodyBuf.length}`,
              'Content-Length': String(slice.length),
            },
            body: slice,
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'video/webm',
          headers: { 'Accept-Ranges': 'bytes', 'Content-Length': String(bodyBuf.length) },
          body: bodyBuf,
        });
      }
      return route.abort();
    });

    await dismissFirstRunWelcome(context);
    await useLinearFixture(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(reviewUrl);
    await expect(page.locator('video')).toHaveJSProperty('duration', 8);

    const expectedFormatted = await page.evaluate((ts) => {
      const d = new Date(ts * 1000);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${pad(d.getFullYear() % 100)} | ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }, clipTs);

    const detailsDate = page.locator('.vacnet-clip-details [data-field="clipDate"]');
    const detailsEvent = page.locator('.vacnet-clip-details [data-field="eventTime"]');
    await expect(detailsDate).toHaveText(expectedFormatted);
    await expect(detailsEvent).toHaveText('4.320 s');

    const timelineMarker = page.locator('vacnet-live-player [class*="marker"]');
    await expect(timelineMarker).toBeVisible();
    await expect(timelineMarker).toHaveCSS('background-color', 'rgb(239, 68, 68)');
    await expect(page.locator('vacnet-live-trigger [data-active="true"]')).toHaveCount(0);

    await page.locator('vacnet-live-player').getByRole('slider', { name: 'Seek' }).click();
    await page.keyboard.press('e');
    await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(4.32, 1);
    const activeTrigger = page.locator('vacnet-live-trigger [data-active="true"]');
    await expect(activeTrigger).toBeVisible();
    await expect(activeTrigger).toHaveText('VacNet trigger');

    const footer = page.locator('vacnet-live-tools');
    const panel = page.locator('vacnet-live-panel');
    await footer.getByRole('button', { name: 'Developer metrics', exact: true }).click();
    await expect(panel.getByText(expectedFormatted, { exact: true })).toBeVisible();
    await expect(panel.getByText('4.320 s', { exact: true })).toBeVisible();
    await expect(panel).not.toContainText('secret_query_token');

    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();
    await panel.getByRole('button', { name: 'New plugin' }).click();
    await panel.getByRole('textbox', { name: 'Identifier' }).fill('webm-date-probe');
    await panel.getByRole('textbox', { name: 'Name' }).fill('WebM Date Probe');
    await panel.getByRole('textbox', { name: 'Plugin code (JavaScript)' }).fill(`
      vacnet.on('clip-loaded', (ev) => {
        vacnet.ui.setCard({
          slot: 'review',
          title: 'Date Probe',
          text: 'ts=' + ev.clip.matchTimestamp + ';date=' + ev.clip.clipDate + ';ev=' + ev.clip.eventTime,
        });
      });
    `);
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    await expect(panel.getByText('Running', { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: 'Close panel' }).click();

    await expect(page.locator('vacnet-live-review-cards').getByText(`ts=${clipTs};date=${expectedFormatted};ev=4.32`)).toBeVisible();

    await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
    await page.locator('input[name=cheating][value=negative]').press('Space');
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-submitted', 'negative');

    await footer.getByRole('button', { name: 'Clip history', exact: true }).click();
    const item = panel.getByRole('listitem');
    await item.locator('summary').click();
    await expect(item.getByText(expectedFormatted, { exact: true })).toBeVisible();
    await expect(item.getByText('4.320 s', { exact: true })).toBeVisible();

    const journalDownload = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Download clip history', exact: true }).click();
    const exportedText = await readFile(await (await journalDownload).path(), 'utf8');
    expect(exportedText).not.toContain('secret_query_token');
    const exported = JSON.parse(exportedText);
    expect(Object.values(exported.entries)).toMatchObject([{ matchTimestamp: clipTs, eventTime: 4.32 }]);

    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const rawStorage = await worker.evaluate(async () => {
      const scope = globalThis as typeof globalThis & {
        chrome: { storage: { local: { get(key: null): Promise<Record<string, unknown>> } } };
      };
      return JSON.stringify(await scope.chrome.storage.local.get(null));
    });
    expect(rawStorage).not.toContain('secret_query_token');

    await panel.getByRole('button', { name: 'Close panel' }).click();
    const expectedFormatted2 = await page.evaluate((ts) => {
      const d = new Date(ts * 1000);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${pad(d.getFullYear() % 100)} | ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }, clipTs2);
    await page.evaluate((nextUrl) => {
      const video = document.querySelector('video')!;
      video.src = nextUrl;
    }, replayUrlSeconds);
    await expect(detailsDate).toHaveText(expectedFormatted2);
  } finally {
    await context.close();
  }
});

test('isolates plugin events, clears removed plugin artifacts on edit/delete, and clamps numeric settings', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    const footer = page.locator('vacnet-live-tools');
    const panel = page.locator('vacnet-live-panel');
    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();

    // Create plugin Alpha with CSS, review card, and bounded numeric setting.
    await panel.getByRole('button', { name: 'New plugin' }).click();
    await panel.getByLabel('Change page styles').check();
    await panel.getByRole('textbox', { name: 'Identifier' }).fill('plugin-alpha');
    await panel.getByRole('textbox', { name: 'Name' }).fill('Plugin Alpha');
    await panel.getByRole('textbox', { name: 'Plugin code (JavaScript)' }).fill(`
      await vacnet.settings.define([
        { key: 'limit', type: 'number', label: 'Alpha limit', default: 25, min: 10, max: 50 },
      ]);
      vacnet.dom.addCss('.review-layout { --alpha-marker: 1; }');
      let clicks = 0;
      function render(limitVal) {
        vacnet.ui.setCard({
          slot: 'review',
          title: 'Alpha Card',
          text: 'alpha-clicks=' + clicks + ';limit=' + limitVal,
          bars: [{ label: 'Score', value: 0.4 }, { label: 'Score', value: 0.7 }],
          actions: [{ key: 'ping', label: 'Ping Alpha' }],
        });
      }
      const initial = await vacnet.settings.get();
      render(initial.limit);
      vacnet.on('settings-changed', (ev) => render(ev.values.limit));
      vacnet.on('card-action', (ev) => {
        if (ev.key === 'ping') {
          clicks += 1;
          void vacnet.settings.get().then((s) => render(s.limit));
        }
      });
    `);
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    await expect(panel.getByText('Running', { exact: true })).toBeVisible();

    // Create plugin Beta listening to card-action and settings-changed without checking pluginId.
    await panel.getByRole('button', { name: 'New plugin' }).click();
    await panel.getByRole('textbox', { name: 'Identifier' }).fill('plugin-beta');
    await panel.getByRole('textbox', { name: 'Name' }).fill('Plugin Beta');
    await panel.getByRole('textbox', { name: 'Plugin code (JavaScript)' }).fill(`
      let leakedSettings = 0;
      let leakedActions = 0;
      function render() {
        vacnet.ui.setCard({
          slot: 'review',
          title: 'Beta Card',
          text: 'beta-leaked-settings=' + leakedSettings + ';beta-leaked-actions=' + leakedActions,
          actions: [{ key: 'ping', label: 'Ping Beta' }],
        });
      }
      vacnet.on('settings-changed', () => { leakedSettings += 1; render(); });
      vacnet.on('card-action', () => { leakedActions += 1; render(); });
      render();
    `);
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    await expect(panel.locator('li')).toHaveCount(2);

    // Numeric input ignores blank clear and clamps out-of-range manual values to [10, 50].
    const limitInput = panel.getByRole('spinbutton', { name: 'Alpha limit' });
    await expect(limitInput).toHaveValue('25');
    await limitInput.fill('');
    await limitInput.dispatchEvent('change');
    await limitInput.fill('999');
    await limitInput.dispatchEvent('change');
    await expect(limitInput).toHaveValue('50');

    await panel.getByRole('button', { name: 'Close panel' }).click();
    const reviewCards = page.locator('vacnet-live-review-cards');
    await expect(reviewCards.getByText('alpha-clicks=0;limit=50')).toBeVisible();
    await expect(reviewCards.getByText('beta-leaked-settings=0;beta-leaked-actions=0')).toBeVisible();
    await expect(page.locator('style[data-vacnet-plugin-css="plugin-alpha"]')).toHaveCount(1);

    // Clicking Alpha's action must NOT fire Beta's card-action listener.
    await reviewCards.getByRole('button', { name: 'Ping Alpha' }).click();
    await expect(reviewCards.getByText('alpha-clicks=1;limit=50')).toBeVisible();
    await expect(reviewCards.getByText('beta-leaked-settings=0;beta-leaked-actions=0')).toBeVisible();

    // Editing Alpha to remove cards, CSS, and settings must immediately purge stale artifacts.
    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();
    const alphaRow = panel.locator('li').filter({ hasText: 'plugin-alpha' });
    await alphaRow.getByRole('button', { name: 'Edit' }).click();
    await panel.getByRole('textbox', { name: 'Plugin code (JavaScript)' }).fill('// stripped plugin');
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    await expect(alphaRow.getByText('Running', { exact: true })).toBeVisible();
    await expect(panel.getByRole('spinbutton', { name: 'Alpha limit' })).toHaveCount(0);
    await expect(page.locator('style[data-vacnet-plugin-css="plugin-alpha"]')).toHaveCount(0);

    // Deleting Alpha and recreating it must not resurrect cached settingValues from memory.
    await alphaRow.getByRole('button', { name: 'Manage' }).click();
    await alphaRow.getByRole('button', { name: 'Delete' }).click();
    await alphaRow.getByRole('button', { name: 'Confirm' }).click();
    await expect(panel.locator('li')).toHaveCount(1);

    await panel.getByRole('button', { name: 'New plugin' }).click();
    await panel.getByRole('textbox', { name: 'Identifier' }).fill('plugin-alpha');
    await panel.getByRole('textbox', { name: 'Name' }).fill('Plugin Alpha');
    await panel.getByRole('textbox', { name: 'Plugin code (JavaScript)' }).fill(`
      const values = await vacnet.settings.get();
      vacnet.ui.setCard({ slot: 'review', title: 'Alpha Fresh', text: 'keys=' + Object.keys(values).length });
    `);
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    await panel.getByRole('button', { name: 'Close panel' }).click();
    await expect(reviewCards.getByRole('region', { name: 'Alpha Card' })).toHaveCount(0);
    await expect(reviewCards.getByText('keys=0')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('keeps light-mode tokens, narrow-sidebar plugin editor, OSD toast, and recovery file input clean', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    const toolbar = page.locator('vacnet-live-toolbar');
    const footer = page.locator('vacnet-live-tools');
    const panel = page.locator('vacnet-live-panel');
    const player = page.locator('vacnet-live-player');

    // Light mode on Carbon, Ultraviolet, and Cobalt must resolve light glass-chrome and subtle light shadow.
    await footer.getByRole('button', { name: 'Themes', exact: true }).click();
    await panel.getByRole('button', { name: 'Light', exact: true }).click();
    for (const themeName of [/^Carbon Matte dark/, /Ultraviolet/, /Cobalt/]) {
      await panel.getByRole('button', { name: themeName }).click();
      const tokens = await page.locator('.verdict-column').evaluate((verdict) => {
        const bodyStyle = getComputedStyle(document.body);
        return {
          chrome: bodyStyle.getPropertyValue('--vacnet-glass-chrome').trim().toLowerCase(),
          boxShadow: getComputedStyle(verdict).boxShadow,
        };
      });
      expect(tokens.chrome).toMatch(/^#fff(?:fff)?$/);
      expect(tokens.boxShadow).toContain('rgba(17, 24, 39, 0.08)');
    }

    // In VACNet original dark mode and narrow player (<= 480px), OSD toast keeps dark border and sits above 2-row media bar.
    await panel.getByRole('button', { name: 'Dark', exact: true }).click();
    await panel.getByRole('button', { name: /VACNet original/ }).click();
    await panel.getByRole('button', { name: 'Close panel' }).click();

    await page.setViewportSize({ width: 420, height: 760 });
    await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus({ preventScroll: true }); });
    await page.keyboard.press('BracketRight');
    const osd = player.getByRole('status');
    await expect(osd).toBeVisible();
    await expect(osd).toHaveCSS('border-top-color', 'rgb(58, 66, 74)');
    const osdBox = (await osd.boundingBox())!;
    const mediaBox = (await player.locator('[aria-label="Playback controls"]').boundingBox())!;
    expect(osdBox.y + osdBox.height).toBeLessThanOrEqual(mediaBox.y);

    // At <= 960px mobile layout, open panel does not trap content in a fixed max-height scrollbox.
    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();
    await expect(panel.getByRole('dialog', { name: 'Plugins' })).toHaveCSS('max-height', 'none');

    // On 1280px desktop with Presets ON (~282px sidebar), plugin editor fields stack cleanly without outer double padding.
    await page.setViewportSize({ width: 1280, height: 900 });
    await toolbar.getByRole('button', { name: 'Presets', exact: true }).click();
    await expect(page.locator('.verdict-column')).toHaveCSS('padding-left', '0px');
    await panel.getByRole('button', { name: 'New plugin' }).click();
    const idBox = (await panel.getByRole('textbox', { name: 'Identifier' }).boundingBox())!;
    const versionBox = (await panel.getByRole('textbox', { name: 'Version' }).boundingBox())!;
    expect(versionBox.width).toBeGreaterThan(200);
    expect(versionBox.y).toBeGreaterThan(idBox.y + idBox.height);

    // In !state recovery mode, the file input stays visually hidden (1x1 srOnly) inside the Upload backup button.
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    await worker.evaluate(async () => {
      const scope = globalThis as typeof globalThis & {
        chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } };
      };
      await scope.chrome.storage.local.set({ 'vacnet.live.state.v1': { schemaVersion: 999 } });
    });
    await page.reload();
    await footer.getByRole('button', { name: 'Clip history', exact: true }).click();
    const uploadInputBox = (await panel.getByLabel('Upload backup', { exact: true }).boundingBox())!;
    expect(uploadInputBox.width).toBeLessThanOrEqual(2);
    expect(uploadInputBox.height).toBeLessThanOrEqual(2);
  } finally {
    await context.close();
  }
});

test('renders compact color-coded 4-category segments without skip clip button and aligns submit at the right edge', async () => {
  const context = await openReviewFixture('ru-RU');
  try {
    const page = context.pages()[0]!;
    await page.goto(`${reviewUrl}?format=legacy`);
    const verdict = page.locator('.verdict-column');

    await expect(verdict).toHaveAttribute('data-vacnet-format', 'legacy');
    await expect(verdict.getByRole('group', { name: 'Помощь в прицеливании' })).toBeVisible();
    await expect(verdict.locator('.verdict-block > .verdict-desc').first()).toBeHidden();
    await expect(verdict.getByRole('button', { name: /Пропустить/i })).toHaveCount(0);

    await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
    // Selecting all 4 categories reveals confirm/cancel; whitespace-only #submithint stays hidden beside the submit action.
    const groups = verdict.locator('.verdictbuttons');
    await groups.nth(0).locator('input[value=positive]').locator('..').click();
    await groups.nth(1).locator('input[value=skip]').locator('..').click();
    await groups.nth(2).locator('input[value=negative]').locator('..').click();
    await groups.nth(3).locator('input[value=negative]').locator('..').click();

    await expect.poll(() => verdictFill(groups.nth(0).locator('.verdictbutton').nth(0))).toBe('rgb(140, 47, 57)');
    await expect.poll(() => verdictFill(groups.nth(1).locator('.verdictbutton').nth(1))).toBe('rgb(54, 63, 75)');
    await expect.poll(() => verdictFill(groups.nth(2).locator('.verdictbutton').nth(2))).toBe('rgb(39, 103, 73)');

    await page.evaluate(() => {
      const back = document.getElementById('backbutton');
      if (back) back.hidden = true;
      const hint = document.createElement('span');
      hint.id = 'submithint';
      hint.textContent = '\n   ';
      document.getElementById('submitbuttons')!.prepend(hint);
    });
    const submitRow = (await page.locator('#submitbuttons').boundingBox())!;
    const submitBtn = (await page.locator('#submitVerdictButton').boundingBox())!;
    await expect(page.locator('#submithint')).toHaveCSS('display', 'none');
    expect(submitBtn.x + submitBtn.width).toBeCloseTo(submitRow.x + submitRow.width, 0);
    expect(submitBtn.width).toBeLessThan(submitRow.width);

    // Plyr-style player controls: hidden volume slider, expanding seek rail, and hover-revealed thumb.
    const player = page.locator('vacnet-live-player');
    const rail = player.locator('[class*="rail"]');
    const thumb = player.locator('[class*="thumb"]');
    const seek = player.getByRole('slider', { name: 'Шкала времени' });
    await page.locator('.videocontainer').hover({ position: { x: 40, y: 40 } });
    await expect(player.getByRole('slider', { name: 'Громкость' })).toBeHidden();
    await expect(rail).toHaveCSS('height', '5px');
    await expect(thumb).toHaveCSS('opacity', '0');
    await seek.hover();
    await expect(rail).toHaveCSS('height', '7px');
    await expect(thumb).toHaveCSS('opacity', '1');
    await page.screenshot({ path: 'artifacts/portal/ui-polish-linear-ru.png', animations: 'disabled' });
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Темы', exact: true }).click();
    await page.locator('vacnet-live-panel').getByRole('button', { name: /Cobalt/ }).click();
    await page.keyboard.press('Escape');
    await seek.hover();
    await page.screenshot({ path: 'artifacts/portal/ui-polish-cobalt-ru.png', animations: 'disabled' });
    await page.locator('#submitVerdictButton').click();
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Журнал клипов' }).click();
    const entry = page.locator('vacnet-live-panel').getByRole('listitem');
    await entry.locator('summary').click();
    await expect(entry.locator('dd').filter({ hasText: /^(Да|Нет|Неясно)$/ })).toHaveText(['Да', 'Неясно', 'Нет', 'Нет']);
    await entry.screenshot({ path: 'artifacts/portal/history-ru.png' });
  } finally {
    await context.close();
  }
});

test('rejects unauthorized plugin actions and accepts explicit package permissions only', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    const panel = page.locator('vacnet-live-panel');
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Plugins', exact: true }).click();
    const pkg = {
      id: 'readonly', name: 'Read only', author: 'Fixture', version: '1', apiVersion: 2,
      permissions: ['ui.cards'], settings: { limit: 6 },
      source: `
        await vacnet.settings.define([{ key: 'limit', label: 'Imported limit', type: 'number', default: 1 }]);
        vacnet.on('clip-loaded', () => { throw Error('Clip should be private'); });
        for (const run of [() => vacnet.emitReviewCommand({ type: 'submit', badClip: true }),
          () => vacnet.net.fetch('http://localhost/'), () => vacnet.player.seek(3),
          () => vacnet.player.getState()]) {
          try { await run(); throw Error('Permission not checked'); }
          catch (err) { if (!err.message.includes('Permission denied')) throw err; }
        }
        vacnet.dom.addCss('body { --forbidden: 1 }');
        vacnet.log('done');
      `,
    };
    await panel.locator('input[type=file]').setInputFiles({
      name: 'test.vacplugin', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(pkg)),
    });
    await panel.getByLabel('Include settings').check();
    await panel.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(panel.getByText('Running', { exact: true })).toBeVisible();
    await expect(panel.getByLabel('Imported limit')).toHaveValue('6');
    await expect(page.locator('style[data-vacnet-plugin-css="readonly"]')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Logs' }).click();
    await expect(panel.getByText(/Permission denied/)).toHaveCount(5);
    await panel.getByLabel('Errors only').check();
    await expect(panel.getByText('done')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Clear' }).click();
    await expect(panel.getByRole('listitem')).toHaveCount(0);
  } finally { await context.close(); }
});

test('migrates a disabled-by-default 5.0 draft, isolates reloads and disables repeated failures', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    await worker.evaluate(async () => {
      const scope = globalThis as unknown as {
        chrome: { storage: { local: { set(values: Record<string, unknown>): Promise<void> } } };
      };
      await scope.chrome.storage.local.set({
        'vacnet.live.plugin-draft.old': { id: 'old', name: 'Old', version: '1', enabled: true,
          source: "const data = await vacnet.storage.get(); vacnet.log('started ' + data.saved);" },
        'vacnet.live.plugin-data.old': { saved: 17 },
      });
    });
    const panel = page.locator('vacnet-live-panel');
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Plugins', exact: true }).click();
    await expect(panel.getByText('Review permissions to run')).toBeVisible();
    await expect(panel.getByRole('switch')).not.toBeChecked();
    await panel.getByRole('switch').click();
    await expect(panel.getByLabel('Submit verdicts or report clips')).not.toBeChecked();
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    await expect(panel.getByText('Running')).toBeVisible();
    await panel.getByRole('button', { name: 'Manage' }).click();
    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Export' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('old.vacplugin');
    const json = JSON.parse(await readFile(await file.path(), 'utf8'));
    expect(json).toMatchObject({ id: 'old', apiVersion: 1, permissions: [] });
    expect(json).not.toHaveProperty('settings');
    expect(json).not.toHaveProperty('enabled');
    await panel.getByRole('button', { name: 'New plugin' }).click();
    await panel.getByLabel('Identifier', { exact: true }).fill('broken');
    await panel.getByLabel('Name', { exact: true }).fill('Broken');
    await panel.getByLabel('Plugin code (JavaScript)').fill("throw Error('fixture error')");
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    const broken = panel.getByRole('listitem').filter({ hasText: 'Broken' });
    await expect(broken.getByText(/fixture error/)).toBeVisible();
    await broken.getByRole('button', { name: 'Manage' }).click();
    for (let i = 0; i < 2; i++) {
      await broken.getByRole('button', { name: 'Restart' }).click();
      if (i === 0) await expect(broken.getByText(/fixture error/)).toBeVisible();
    }
    await expect(broken.getByRole('switch')).not.toBeChecked();
    await expect(broken.getByText(/fixture error/)).toBeVisible();
    await panel.getByRole('button', { name: 'Logs' }).click();
    await expect(panel.getByText('started 17')).toHaveCount(1);
    await expect(panel.getByText('fixture error')).toHaveCount(3);
  } finally { await context.close(); }
});

test('shows localized plugin permissions and search in the Russian store on narrow screens', async () => {
  const context = await openReviewFixture('ru-RU');
  try {
    const page = context.pages()[0]!;
    await page.setViewportSize({ width: 1440, height: 900 });
    const panel = page.locator('vacnet-live-panel');
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Плагины', exact: true }).click();
    await panel.getByRole('button', { name: 'Магазин' }).click();
    await expect(panel.getByRole('listitem')).toHaveCount(11);
    await page.screenshot({ path: 'artifacts/portal/plugins-ru-library.png' });
    await panel.getByRole('searchbox').fill('таймер');
    await expect(panel.getByRole('listitem')).toHaveCount(1);
    await panel.getByRole('button', { name: 'Установить' }).click();
    await expect(panel.getByText('Читать сведения о клипе')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    const dialog = panel.getByRole('dialog', { name: 'Плагины' });
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await panel.getByRole('button', { name: 'Установить' }).click();
    await expect(panel.getByText('Работает', { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: 'Закрыть панель' }).click();
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Статистика', exact: true }).click();
    const timer = panel.getByRole('region', { name: 'Таймер проверки' });
    await expect(timer.getByRole('term')).toHaveText(['Текущий клип', 'Клипов за последний час']);
    await timer.screenshot({ path: 'artifacts/portal/review-timer-ru.png' });
  } finally { await context.close(); }
});

test('Streamer Mode replaces only the nickname with Проверяющий and restores the previous preference', async () => {
  const context = await openReviewFixture('ru-RU');
  try {
    const page = context.pages()[0]!;
    const panel = page.locator('vacnet-live-panel');
    const toggle = page.getByRole('button', { name: 'Скрыть никнейм' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await toggle.click();
    await expect(page.locator('.PageHeader .right p')).toContainText('Fixture Reviewer');
    const plugins = page.locator('vacnet-live-tools').getByRole('button', { name: 'Плагины', exact: true });
    await plugins.click();
    await panel.getByRole('button', { name: 'Магазин' }).click();
    await panel.getByRole('searchbox').fill('стример');
    const install = panel.getByRole('button', { name: 'Установить', exact: true });
    await install.click();
    await install.click();
    await expect(toggle).toBeDisabled();
    await panel.getByRole('button', { name: 'Закрыть панель' }).click();
    await expect(page.locator('.vacnet-nickname-mask')).toBeVisible();
    await expect(page.locator('.vacnet-nickname-mask')).toHaveText('Проверяющий');
    await expect(page.locator('.vacnet-nickname')).toBeHidden();
    await expect(page.locator('.vacnet-clip-details')).toBeVisible();
    await expect(page.locator('.vacnet-reviewed-total')).toBeVisible();
    await page.screenshot({ path: 'artifacts/portal/streamer-ru.png' });
    await plugins.click();
    await panel.getByRole('switch').click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.vacnet-nickname-mask')).toHaveCount(0);
    await expect(page.locator('.PageHeader .right p')).toContainText('Fixture Reviewer');
  } finally { await context.close(); }
});

test('session breakdown updates a retried verdict, moves between panels and resets', async () => {
  const context = await openReviewFixture();
  try {
    const page = context.pages()[0]!;
    const panel = page.locator('vacnet-live-panel');
    const tools = page.locator('vacnet-live-tools');
    const open = (name: string) => tools.getByRole('button', { name, exact: true }).click();
    const close = () => panel.getByRole('button', { name: 'Close panel' }).click();
    await open('Plugins');
    await panel.getByRole('button', { name: 'Store', exact: true }).click();
    await panel.getByRole('searchbox').fill('session-insights');
    const install = panel.getByRole('button', { name: 'Install', exact: true });
    await install.click();
    await install.click();
    await expect(panel.getByText('Running', { exact: true })).toBeVisible();
    await close();
    await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
    const card = panel.getByRole('region', { name: 'Session Insights' });
    for (const [answer, label] of [['negative', 'Clean'], ['positive', 'Cheating']]) {
      await page.locator('input[name=cheating][value=' + answer + ']').press('Space');
      await page.locator('#submitVerdictButton').click();
      await open('Developer metrics');
      await expect(card.locator('dd').first()).toHaveText('1');
      await expect(card.getByRole('listitem').filter({ hasText: label + ' · 1' })).toContainText('100%');
      await close();
    }
    await open('Plugins');
    await expect(panel.getByLabel('Notify on break')).toBeChecked();
    await expect(panel.getByRole('slider', { name: /Break reminder/ })).toHaveValue('25');
    await panel.getByLabel('Card location').selectOption('statistics');
    await close();
    await open('Statistics');
    await expect(card.getByText('Clean · 0')).toBeVisible();
    await card.screenshot({ path: 'artifacts/portal/session-insights.png' });
    await card.getByRole('button', { name: 'Reset session' }).click();
    await expect(card.locator('dd').first()).toHaveText('0');
    await expect(card.locator('dd').last()).toHaveText('00:00:00');
  } finally { await context.close(); }
});

test('Auto Slow-Mo loops around the marker and respects manual speed changes', async () => {
  const context = await openReviewFixture('en-US', 3);
  try {
    const page = context.pages()[0]!;
    const panel = page.locator('vacnet-live-panel');
    const video = page.locator('video').first();
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Plugins', exact: true }).click();
    await panel.getByRole('button', { name: 'Store', exact: true }).click();
    await panel.getByRole('searchbox').fill('auto-slow-mo');
    const install = panel.getByRole('button', { name: 'Install', exact: true });
    await install.click();
    await install.click();
    await expect(panel.getByLabel('Slow-mo speed')).toHaveValue('0.5');
    await panel.getByRole('button', { name: 'Close panel' }).click();
    const loop = page.locator('vacnet-live-player').getByRole('button', { name: 'Loop ±' });
    await loop.click();
    await expect(loop).toHaveAttribute('aria-pressed', 'true');
    await expect(video).toHaveJSProperty('currentTime', 1.5);
    await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 6; });
    await expect(video).toHaveJSProperty('currentTime', 1.5);
    await video.evaluate((v: HTMLVideoElement) => v.play());
    await expect(video).toHaveJSProperty('playbackRate', 0.5);
    await video.evaluate((v: HTMLVideoElement) => {
      v.defaultPlaybackRate = v.playbackRate = 2;
      v.pause();
    });
    await loop.click();
    await expect(loop).toHaveAttribute('aria-pressed', 'false');
    await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 6; });
    await expect(video).toHaveJSProperty('currentTime', 6);
    await expect(video).toHaveJSProperty('playbackRate', 2);
  } finally { await context.close(); }
});

test('Auto Slow-Mo leaves the preferred speed intact when disabled mid-event', async () => {
  const context = await openReviewFixture('en-US', 3);
  try {
    const page = context.pages()[0]!;
    const panel = page.locator('vacnet-live-panel');
    const video = page.locator('video').first();
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Plugins', exact: true }).click();
    await panel.getByRole('button', { name: 'Store', exact: true }).click();
    await panel.getByRole('searchbox').fill('auto-slow-mo');
    const install = panel.getByRole('button', { name: 'Install', exact: true });
    await install.click();
    await install.click();
    await expect(panel.getByText('Running', { exact: true })).toBeVisible();
    await video.evaluate(async (element: HTMLVideoElement) => { element.currentTime = 3; await element.play(); });
    await expect(video).toHaveJSProperty('playbackRate', 0.5);
    await video.evaluate((element: HTMLVideoElement) => element.pause());
    await expect(video).toHaveJSProperty('defaultPlaybackRate', 1);
    await panel.getByRole('switch', { name: /Enable plugin:/ }).click();
    await expect(video).toHaveJSProperty('playbackRate', 1);
  } finally {
    await context.close();
  }
});

test('keeps card input focus across text updates, reports duplicate IDs, and installs Auto Slow-Mo and Session Insights', async () => {
  const context = await openReviewFixture('en-US');
  try {
    const page = context.pages()[0]!;
    const footer = page.locator('vacnet-live-tools');
    const panel = page.locator('vacnet-live-panel');
    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();

    // Install Auto Slow-Mo and Session Insights from Store.
    for (const id of ['auto-slow-mo', 'session-insights']) {
      await panel.getByRole('button', { name: 'Store', exact: true }).click();
      await panel.getByRole('searchbox').fill(id);
      await panel.getByRole('button', { name: 'Install', exact: true }).click();
      await panel.getByRole('button', { name: 'Install', exact: true }).click();
    }
    await expect(panel.getByText('Running', { exact: true })).toHaveCount(2);

    // Duplicate ID error message must be explicit, not "Invalid plugin".
    await panel.getByRole('button', { name: 'New plugin' }).click();
    await panel.getByLabel('Identifier', { exact: true }).fill('auto-slow-mo');
    await panel.getByLabel('Name', { exact: true }).fill('Duplicate');
    await panel.getByLabel('Plugin code (JavaScript)').fill('// dup');
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    await expect(panel.getByText('A plugin with this ID is already installed')).toBeVisible();
    await panel.getByRole('button', { name: 'Cancel' }).click();

    // Auto Slow-Mo button is stateful in the player bar.
    await expect(page.locator('vacnet-live-player').getByRole('button', { name: 'Slow-Mo' })).toHaveAttribute('aria-pressed', 'true');

    // Card input preserves typed value and focus even when card.text updates repeatedly.
    await panel.getByRole('button', { name: 'New plugin' }).click();
    await panel.getByLabel('Identifier', { exact: true }).fill('notes-focus');
    await panel.getByLabel('Name', { exact: true }).fill('Notes Focus');
    await panel.getByLabel('Plugin code (JavaScript)').fill(`
      let tick = 0;
      const draw = () => vacnet.ui.setCard({
        slot: 'review',
        tone: 'info',
        title: 'Live Note',
        text: 'Tick ' + (++tick),
        input: { id: 'note', label: 'Note', value: '', multiline: true },
        actions: [{ key: 'save', label: 'Save' }],
      });
      draw();
      const id = setInterval(draw, 250);
      return () => clearInterval(id);
    `);
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    await panel.getByRole('button', { name: 'Close panel' }).click();
    const reviewCard = page.locator('vacnet-live-review-cards').getByRole('region', { name: 'Live Note' });
    const noteBox = reviewCard.getByLabel('Note');
    await noteBox.fill('Keep me focused');
    await expect(reviewCard.getByText(/Tick [2-9]/)).toBeVisible();
    await expect(noteBox).toHaveValue('Keep me focused');
    await expect(noteBox).toBeFocused();
  } finally { await context.close(); }
});

test('separates different script-defined segments of the same video in clip details and previous verdict matching', async () => {
  const context = await openReviewFixture('en-US');
  try {
    const page = context.pages()[0]!;
    await expect(page.locator('video')).toHaveJSProperty('duration', 8);

    const setTaskSegment = (taskId: string, marker: string, start: number, length: number) => page.evaluate(
      ({ taskId, marker, start, length }) => {
        delete document.body.dataset.submitted;
        for (const row of Array.from(document.querySelectorAll<HTMLTableRowElement>('#detailsModalContent .detailstable tr'))) {
          const key = row.cells[0]?.textContent?.trim().toLowerCase();
          if (key === 'segment' || key === 'video' || key === 'clip') row.remove();
          if (key === 'task id' || key === 'clip id') row.cells[1]!.textContent = taskId;
        }
        document.getElementById('fixture-segment-script')?.remove();
        const script = document.createElement('script');
        script.id = 'fixture-segment-script';
        script.textContent = `const startTime = ${start}; const endTime = startTime + ${length}; if (typeof videojs === 'function') videojs('video');`;
        document.body.append(script);
        for (const input of document.querySelectorAll<HTMLInputElement>('.verdictbuttons input:checked')) {
          input.checked = false;
        }
        document.querySelector('.verdicts-container')?.dispatchEvent(new Event('change', { bubbles: true }));
        document.querySelector<HTMLInputElement>('input[name=verdict_task]')!.value = marker;
      },
      { taskId, marker, start, length },
    );

    const details = page.locator('.vacnet-clip-details');
    const repeatCard = page.locator('vacnet-live-repeat');

    await setTaskSegment('seg-task-1', 'synthetic-seg-task-1', 1, 2);
    await expect(details.locator('[data-field="clipRange"]')).toHaveText('1.000 → 3.000');
    await page.locator('input[name=cheating][value=positive]').press('Space');
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-submitted', 'positive');

    // Second clip uses the same video file but a different script-defined segment.
    await setTaskSegment('seg-task-2', 'synthetic-seg-task-2', 4, 2);
    await expect(details.locator('[data-field="clipRange"]')).toHaveText('4.000 → 6.000');
    await expect(repeatCard).toBeHidden();
    await page.locator('input[name=cheating][value=negative]').press('Space');
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-submitted', 'negative');

    // Returning to segment 1 must match Task 1 ("Cheating"), not the more recent Task 2 ("Not cheating").
    await setTaskSegment('seg-task-3', 'synthetic-seg-task-3', 1, 2);
    await expect(details.locator('[data-field="clipRange"]')).toHaveText('1.000 → 3.000');
    await expect(repeatCard.getByRole('region', { name: 'Previous verdict' })).toBeVisible();
    await expect(repeatCard.getByText('Cheating', { exact: true })).toBeVisible();
    await expect(repeatCard.getByText('Not cheating', { exact: true })).toHaveCount(0);
  } finally { await context.close(); }
});

test('handles API 2 JS import, buffered number edits, live range previews, reviewPermissions flag and persistent auto-disable errors', async () => {
  const context = await openReviewFixture('en-US');
  try {
    const page = context.pages()[0]!;
    const footer = page.locator('vacnet-live-tools');
    const panel = page.locator('vacnet-live-panel');
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');

    // Seed a plugin whose sensitive permissions were stripped during backup restore.
    await worker.evaluate(async () => {
      const scope = globalThis as unknown as {
        chrome: { storage: { local: { set(values: Record<string, unknown>): Promise<void> } } };
      };
      await scope.chrome.storage.local.set({
        'vacnet.live.plugin-draft.restored-flagged': {
          id: 'restored-flagged', name: 'Restored Flagged', version: '1.0.0',
          apiVersion: 2, permissions: ['clip.read'], enabled: false, reviewPermissions: true,
          source: '// restored',
        },
      });
    });

    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();
    const flaggedRow = panel.getByRole('listitem').filter({ hasText: 'Restored Flagged' });
    await expect(flaggedRow.getByText('Review permissions to run')).toBeVisible();
    await expect(flaggedRow.getByRole('switch')).not.toBeChecked();
    await flaggedRow.getByRole('switch').click();
    await expect(panel.getByRole('button', { name: 'Save and apply' })).toBeVisible();
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    await expect(flaggedRow.getByText('Running', { exact: true })).toBeVisible();

    // Importing a raw .js file defaults to API 2.
    await panel.locator('input[type=file]').setInputFiles({
      name: 'fresh-script.js', mimeType: 'application/javascript', buffer: Buffer.from('// api2 default'),
    });
    await expect(panel.getByLabel('API version')).toHaveValue('2');
    await panel.getByRole('button', { name: 'Cancel' }).click();

    // Buffered number input with min: 10 lets the user type "25" without clamping "2" to "10".
    await panel.getByRole('button', { name: 'New plugin' }).click();
    await panel.getByLabel('Identifier', { exact: true }).fill('num-buffer');
    await panel.getByLabel('Name', { exact: true }).fill('Num Buffer');
    await panel.getByLabel('Plugin code (JavaScript)').fill(
      "await vacnet.settings.define([{ key: 'n', type: 'number', label: 'Min Ten', default: 15, min: 10, max: 100 }]);",
    );
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    const numInput = panel.getByLabel('Min Ten');
    await numInput.click();
    await numInput.selectText();
    await page.keyboard.type('25');
    await expect(numInput).toHaveValue('25');
    await numInput.press('Enter');
    await expect(numInput).toHaveValue('25');

    // Live range preview updates video filter on input before firing change.
    await panel.getByRole('button', { name: 'Store', exact: true }).click();
    await panel.getByRole('searchbox').fill('video-filters');
    await panel.getByRole('button', { name: 'Install', exact: true }).click();
    await panel.getByRole('button', { name: 'Install', exact: true }).click();
    const brightness = panel.getByLabel('Brightness %');
    await brightness.evaluate((el: HTMLInputElement) => {
      el.value = '150';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(page.locator('video').first()).toHaveCSS('filter', /brightness\(1\.5\)/);

    // Auto-disable error persists across reload and clears when editing the disabled plugin.
    await panel.getByRole('button', { name: 'New plugin' }).click();
    await panel.getByLabel('Identifier', { exact: true }).fill('auto-fail');
    await panel.getByLabel('Name', { exact: true }).fill('Auto Fail');
    await panel.getByLabel('Plugin code (JavaScript)').fill("throw Error('boom-repeat')");
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    const failRow = panel.getByRole('listitem').filter({ hasText: 'Auto Fail' });
    await expect(failRow.getByText(/boom-repeat/)).toBeVisible();
    await failRow.getByRole('button', { name: 'Manage' }).click();
    await failRow.getByRole('button', { name: 'Restart' }).click();
    await expect(failRow.getByText(/boom-repeat/)).toBeVisible();
    await failRow.getByRole('button', { name: 'Restart' }).click();
    await expect(failRow.getByRole('switch')).not.toBeChecked();
    await expect(failRow.getByText(/boom-repeat/)).toBeVisible();

    await page.reload();
    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();
    const failRowAfterReload = panel.getByRole('listitem').filter({ hasText: 'Auto Fail' });
    await expect(failRowAfterReload.getByText(/boom-repeat/)).toBeVisible();
    await failRowAfterReload.getByRole('button', { name: 'Edit' }).click();
    await panel.getByLabel('Plugin code (JavaScript)').fill('// fixed code');
    await panel.getByRole('button', { name: 'Save and apply' }).click();
    await expect(failRowAfterReload.getByText(/boom-repeat/)).toHaveCount(0);
    await expect(failRowAfterReload.getByText('Disabled', { exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});

async function openReviewFixture(locale = 'en-US', eventTime?: number) {
  const extension = resolve('.output/chrome-mv3');
  const [fixture, media] = await Promise.all([
    readFile('tests/fixtures/portal-native.html', 'utf8'), readFile('tests/fixtures/demo-review.webm'),
  ]);
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', locale,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  try {
    await context.route('**/*', (route) => {
      const requested = route.request().url();
      if (requested.startsWith('chrome-extension://')) return route.continue();
      if (requested === reviewUrl || requested.startsWith(reviewUrl + '?')) {
        const body = eventTime === undefined ? fixture : fixture.replace('</table>',
          `<tr><td>Event time</td><td>${eventTime}</td></tr></table>`);
        return route.fulfill({ contentType: 'text/html', body });
      }
      if (/^https:\/\/www\.counter-strike\.net\/vacnet\/test-clip(?:-[^/]+)?\.webm$/.test(requested)) {
        const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '');
        if (range) {
          const start = Number(range[1]);
          const end = range[2] ? Math.min(Number(range[2]), media.length - 1) : media.length - 1;
          return route.fulfill({ status: 206, contentType: 'video/webm', body: media.subarray(start, end + 1),
            headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${media.length}` } });
        }
        return route.fulfill({ contentType: 'video/webm', body: media, headers: { 'Accept-Ranges': 'bytes' } });
      }
      return route.abort();
    });
    await dismissFirstRunWelcome(context);
    await useLinearFixture(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(reviewUrl);
    return context;
  } catch (error) {
    await context.close();
    throw error;
  }
}
