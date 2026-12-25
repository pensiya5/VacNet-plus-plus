import { chromium, expect, test, type BrowserContext, type Locator, type Page, type Worker } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { dismissFirstRunWelcome, useLinearFixture } from './extensionHelpers';

type StorageGate = typeof globalThis & {
  chrome: { storage: { local: { get(key: string): Promise<unknown>; set(values: Record<string, unknown>): Promise<void> } } };
  releaseLiveReads?: () => void;
  liveReadBlocked?: boolean;
};

async function holdLiveReads(worker: Worker) {
  await worker.evaluate(() => {
    const scope = globalThis as StorageGate;
    const storage = scope.chrome.storage.local;
    const read = storage.get.bind(storage);
    scope.liveReadBlocked = false;
    const pending = new Promise<void>((resolve) => {
      scope.releaseLiveReads = () => { storage.get = read; resolve(); };
    });
    storage.get = async (key) => {
      if (key === 'vacnet.live.state.v1') {
        scope.liveReadBlocked = true;
        await pending;
      }
      return read(key);
    };
  });
  return () => worker.evaluate(() => (globalThis as StorageGate).releaseLiveReads?.());
}

async function openNativeContext(locale: string) {
  const extension = resolve('.output/chrome-mv3');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', locale, viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  await dismissFirstRunWelcome(context);
  await useLinearFixture(context);
  return context;
}

async function interceptNativeReview(context: BrowserContext) {
  const [html, clip] = await Promise.all([
    readFile('tests/fixtures/portal-native.html', 'utf8'), readFile('tests/fixtures/demo-review.webm'),
  ]);
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === 'chrome-extension:') return route.continue();
    if (process.env.VACNET_STORE_TEST === '1' && url.origin === 'http://127.0.0.1:47815') return route.continue();
    if (url.origin !== 'https://www.counter-strike.net' || route.request().method() !== 'GET') return route.abort();
    if (url.pathname === '/vacnet/clips' || url.pathname === '/vacnet/view') {
      return route.fulfill({ contentType: 'text/html', body: html });
    }
    if (url.pathname === '/vacnet/test-clip.webm') {
      const range = route.request().headers()['range'];
      const match = /^bytes=(\d+)-(\d*)$/.exec(range ?? '');
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Math.min(Number(match[2]), clip.length - 1) : clip.length - 1;
        const slice = clip.subarray(start, end + 1);
        return route.fulfill({
          status: 206,
          contentType: 'video/webm',
          headers: {
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${clip.length}`,
            'Content-Length': String(slice.length),
          },
          body: slice,
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'video/webm',
        headers: { 'Accept-Ranges': 'bytes', 'Content-Length': String(clip.length) },
        body: clip,
      });
    }
    return route.abort();
  });
}

async function unlockFixtureAnswers(page: Page) {
  await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
}

function readStoredPresetSwitch(worker: Worker) {
  return worker.evaluate(async () => {
    const { chrome } = globalThis as StorageGate;
    const snapshot = await chrome.storage.local.get('vacnet.live.state.v1') as Record<string, { settings: { presetsEnabled?: boolean } }>;
    return snapshot['vacnet.live.state.v1']?.settings.presetsEnabled;
  });
}

async function expectBottomPlay(page: Page, play: Locator) {
  await expect(play).toBeEnabled();
  const clip = (await page.locator('.videocontainer').boundingBox())!;
  const button = (await play.boundingBox())!;
  expect(button.x - clip.x).toBeGreaterThanOrEqual(0);
  expect(button.x - clip.x).toBeLessThan(24);
  expect(clip.y + clip.height - (button.y + button.height)).toBeLessThan(24);
}

test('keeps appearance settings across reload and restores focus when closing panels', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const toolbar = page.locator('vacnet-live-toolbar');
    const footer = page.locator('vacnet-live-tools');

    // Nickname is hidden by default in 4.7 alignment.
    await expect(page.getByText('Fixture Reviewer', { exact: true })).toBeHidden();
    await expect(page.getByText('Reviewer', { exact: true })).toBeVisible();

    await expect(footer.getByRole('button', { name: 'Toggle theme' })).toHaveCount(0);
    await footer.getByRole('button', { name: 'Themes', exact: true }).click();
    await page.locator('vacnet-live-panel').getByRole('button', { name: 'Light', exact: true }).click();
    await page.locator('vacnet-live-panel').getByRole('button', { name: 'Close panel' }).click();
    await toolbar.getByRole('button', { name: 'Hide nickname' }).click();
    await expect(page.getByText('Reviewer', { exact: true })).toBeHidden();
    await expect(page.locator('.PageHeader .right')).toContainText('Fixture Reviewer');

    await page.reload();
    await expect(page.locator('body')).toHaveCSS('color-scheme', 'light');
    await expect(page.getByText('Reviewer', { exact: true })).toBeHidden();
    await expect(page.locator('.PageHeader .right')).toContainText('Fixture Reviewer');

    const historyLink = footer.getByRole('button', { name: 'Clip history', exact: true });
    await historyLink.click();
    await page.locator('vacnet-live-panel').getByRole('button', { name: 'Close panel' }).click();
    await expect(historyLink).toBeFocused();
  } finally {
    await context.close();
  }
});

test('installs six review tools and restores playback after temporary controls', async () => {
  test.slow();
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const footer = page.locator('vacnet-live-tools');
    const panel = page.locator('vacnet-live-panel');
    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();
    const tools = ['magnifier', 'hold-slow-motion', 'mouse-control', 'custom-hotkeys',
      'custom-background', 'streamer-mode'];
    for (const [index, id] of tools.entries()) {
      await panel.getByRole('button', { name: 'Store', exact: true }).click();
      if (!index) {
        await page.screenshot({ path: 'artifacts/portal/store.png' });
        await panel.getByRole('button', { name: 'Appearance', exact: true }).click();
        await expect(panel.getByRole('listitem')).toHaveCount(3);
        await panel.getByRole('button', { name: 'All', exact: true }).click();
        if (process.env.VACNET_STORE_TEST === '1') {
          await panel.locator('summary').filter({ hasText: 'Catalog URL' }).click();
          await panel.locator('input[type=url]').fill('http://127.0.0.1:47815/catalog.json');
          await panel.getByRole('button', { name: 'Load from link' }).click();
        }
      }
      if (process.env.VACNET_STORE_TEST === '1') await expect(panel.locator('summary')).toContainText('Connected');
      await panel.getByRole('searchbox').fill(id);
      const install = panel.getByRole('button', { name: 'Install', exact: true });
      await install.click();
      await expect(panel.getByRole('searchbox')).toHaveCount(0);
      await install.click();
      await expect(panel.getByText('Running', { exact: true })).toHaveCount(index + 1);
    }
    await panel.getByRole('searchbox').fill('custom-hotkeys');
    const capture = panel.getByRole('button', { name: 'D', exact: true });
    await capture.click();
    const clip = page.locator('video').first();
    const muted = await clip.evaluate((v: HTMLVideoElement) => v.muted);
    await page.keyboard.press('m');
    await expect(panel.getByLabel('Forward 5 s')).toHaveValue('M');
    await expect(clip).toHaveJSProperty('muted', muted);
    await panel.getByLabel('Forward 5 s').selectOption('V');
    // Duplicate hotkey must be rejected and revert the <select> visually.
    await panel.getByLabel('Forward 5 s').selectOption('P');
    await expect(panel.getByLabel('Forward 5 s')).toHaveValue('V');
    await panel.getByRole('searchbox').fill('custom-background');
    await panel.getByRole('listitem').locator('input[type=file]').setInputFiles('public/icons/48.png');
    await expect(panel.getByRole('button', { name: 'Remove file' })).toBeVisible();
    await expect(page.locator('[data-vacnet-background]')).toBeVisible();
    const preview = panel.getByRole('img', { name: 'Custom Background' });
    await expect(preview).toBeVisible();
    await panel.getByLabel('Image fit').selectOption('contain');
    await expect(preview).toHaveCSS('background-size', /contain/);
    await page.screenshot({ path: 'artifacts/portal/custom-background.png' });
    await panel.getByRole('switch').click();
    await expect(page.locator('[data-vacnet-background]')).toHaveCount(0);
    await expect(page.locator('.vacnet-nickname')).toBeHidden();
    await expect(page.locator('.PageHeader a[href*="/oauth/logout"]')).toBeVisible();
    await panel.getByRole('button', { name: 'Close panel' }).click();
    await expect(page.locator('.vacnet-clip-details')).toBeVisible();
    await expect(page.locator('.vacnet-nickname-mask')).toHaveText('Reviewer');
    await expect(page.locator('.vacnet-nickname-mask')).toBeVisible();
    await expect(page.locator('.vacnet-reviewed-total').first()).toBeVisible();
    await footer.getByRole('button', { name: 'Clip history', exact: true }).click();
    await expect(panel.getByRole('searchbox').first()).toBeVisible();
    await page.keyboard.down('Shift');
    await expect(clip).toHaveJSProperty('playbackRate', 0.25);
    await page.keyboard.up('Shift');
    await expect(clip).toHaveJSProperty('playbackRate', 1);
    await panel.getByRole('searchbox').first().click();
    await page.keyboard.down('Shift');
    await expect(clip).toHaveJSProperty('playbackRate', 1);
    await page.keyboard.up('Shift');
    await panel.getByRole('button', { name: 'Close panel' }).click();
    await footer.getByRole('button', { name: 'Developer metrics', exact: true }).click();
    await expect(panel.getByRole('button', { name: /Copy/ }).first()).toBeVisible();
    await panel.getByRole('button', { name: 'Close panel' }).click();
    await page.screenshot({ path: 'artifacts/portal/streamer-verdict.png' });
    await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
    await page.locator('input[name=cheating][value=negative]').press('Space');
    await expect(page.locator('#submitVerdictButton')).toBeVisible();
    await expect(page.locator('.vacnet-clip-details')).toBeVisible();
    await page.locator('#backbutton').click();
    const video = page.locator('video').first();
    await video.evaluate((v: HTMLVideoElement) => {
      v.pause();
      v.currentTime = 0;
    });
    await page.locator('vacnet-live-player').getByRole('slider', { name: 'Seek' }).press('Home');
    // Standalone Shift slows down; Shift with Alt (layout switch) does not.
    await page.keyboard.down('Alt');
    await page.keyboard.down('Shift');
    await expect(video).toHaveJSProperty('playbackRate', 1);
    await page.keyboard.up('Shift');
    await page.keyboard.up('Alt');
    await page.keyboard.down('Shift');
    await expect(video).toHaveJSProperty('playbackRate', 0.25);
    await page.keyboard.up('Shift');
    await expect(video).toHaveJSProperty('playbackRate', 1);
    await page.keyboard.press('v');
    await expect(video).toHaveJSProperty('currentTime', 5);
    await video.hover({ force: true });
    await page.mouse.wheel(0, 100);
    await expect(video).toHaveJSProperty('currentTime', 3);
    await page.mouse.down({ button: 'right' });
    const lens = page.locator('[data-vacnet-lens]');
    await expect(lens).toBeVisible();
    const box = (await video.boundingBox())!;
    await page.mouse.move(box.x + 4, box.y + 4);
    await expect.poll(async () => Math.abs((await lens.boundingBox())!.x - box.x)).toBeLessThan(3);
    await expect.poll(async () => Math.abs((await lens.boundingBox())!.y - box.y)).toBeLessThan(3);
    await lens.screenshot({ path: 'artifacts/portal/magnifier-edge.png' });
    await page.mouse.wheel(0, -100);
    await expect(video).toHaveJSProperty('currentTime', 3);
    await page.mouse.up({ button: 'right' });
    await expect(page.locator('[data-vacnet-lens]')).toHaveCount(0);
    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();
    await panel.getByRole('searchbox').fill('mouse-control');
    await panel.getByLabel('Reverse wheel direction').check();
    await panel.getByLabel('Middle click').selectOption('play');
    await panel.getByRole('button', { name: 'Close panel' }).click();
    await video.hover({ force: true });
    await page.mouse.wheel(0, 100);
    await expect(video).toHaveJSProperty('currentTime', 5);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'middle' });
    await expect(video).toHaveJSProperty('paused', false);
    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();
    await panel.getByRole('searchbox').fill('streamer-mode');
    await panel.getByRole('switch').click();
    await expect(page.getByRole('button', { name: 'Hide nickname', exact: true })).toBeEnabled();
    await panel.getByRole('button', { name: 'Close panel' }).click();
    await expect(page.locator('.vacnet-clip-details')).toBeVisible();
  } finally { await context.close(); }
});

async function expectPluginsRunning(panel: Locator, count: number) {
  // The host gives a new sandbox 15 seconds to start. Surface terminal errors
  // immediately instead of waiting for a missing "Running" label.
  const settled = panel.locator('li[data-enabled="true"] :is([data-state="running"], [data-state="error"])');
  await expect(settled).toHaveCount(count, { timeout: 16_000 });
  expect(await settled.allTextContents()).toEqual(Array(count).fill('Running'));
}

test('recovers three reloaded plugin sandboxes once and stops repeated navigation', async () => {
  test.slow();
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const panel = page.locator('vacnet-live-panel');
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Plugins', exact: true }).click();
    const running = panel.getByText('Running', { exact: true });
    const ids = ['session-insights', 'review-timer', 'video-filters'];
    for (const [index, id] of ids.entries()) {
      await panel.getByRole('button', { name: 'Store', exact: true }).click();
      await panel.getByRole('searchbox').fill(id);
      const install = panel.getByRole('button', { name: 'Install', exact: true });
      await install.first().click();
      await install.click();
      await expectPluginsRunning(panel, index + 1);
    }
    const frames = () => page.frames().filter(frame => frame.url().endsWith('/plugin-sandbox.html'));
    const original = frames();
    expect(original).toHaveLength(3);
    await Promise.all(original.map(frame => frame.evaluate(() => { location.reload(); })));
    await expect.poll(() => original.every(frame => frame.isDetached())).toBe(true);
    await expectPluginsRunning(panel, 3);
    expect(frames()).toHaveLength(3);
    await frames()[0]!.evaluate(() => { location.reload(); });
    await expect(panel.getByText(/Sandbox navigated/)).toBeVisible();
    await expect(running).toHaveCount(2);
    expect(frames()).toHaveLength(2);
  } finally { await context.close(); }
});

test('installs the timer and video filters and preserves the timer when resetting filters', async () => {
  test.slow();
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const footer = page.locator('vacnet-live-tools');
    const panel = page.locator('vacnet-live-panel');
    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();
    for (let i = 0; i < 2; i++) {
      await panel.getByRole('button', { name: 'Store', exact: true }).click();
      await expect(panel.getByRole('listitem')).toHaveCount(11);
      await panel.getByRole('searchbox').fill(i === 0 ? 'review-timer' : 'video-filters');
      await panel.getByRole('button', { name: 'Install', exact: true }).first().click();
      await expect(panel.getByText('Submit verdicts or report clips')).toHaveCount(0);
      if (i === 1) await page.screenshot({ path: 'artifacts/portal/plugins-install.png' });
      await panel.getByRole('button', { name: 'Install', exact: true }).click();
      await expectPluginsRunning(panel, i + 1);
    }
    const controls = page.locator('[aria-label="Playback controls"]');
    await expect(controls.getByRole('slider', { name: 'Seek' })).toBeVisible();
    expect((await controls.boundingBox())!.height).toBeLessThan(70);
    await page.screenshot({ path: 'artifacts/portal/plugins-51.png' });
    await panel.getByRole('searchbox').fill('video-filters');
    await panel.getByLabel('Brightness %').fill('130');
    await panel.getByLabel('Brightness %').dispatchEvent('change');
    await expect(page.locator('video').first()).toHaveCSS('filter', /brightness\(1\.3\)/);
    await panel.getByRole('button', { name: 'Manage' }).click();
    await panel.getByRole('button', { name: 'Restart', exact: true }).click();
    await expect(panel.getByLabel('Brightness %')).toHaveValue('130');
    await panel.getByRole('button', { name: 'Reset data and settings' }).click();
    await panel.getByRole('button', { name: 'Permanently erase plugin data?' }).click();
    await expect(panel.getByLabel('Brightness %')).toHaveValue('100');
    await panel.getByRole('button', { name: 'Close panel' }).click();
    await footer.getByRole('button', { name: 'Developer metrics', exact: true }).click();
    const timer = panel.getByRole('region', { name: 'Review timer' });
    await expect(timer).toHaveCount(0);
    await footer.getByRole('button', { name: 'Statistics', exact: true }).click();
    await expect(timer.getByRole('term')).toHaveText(['Current clip', 'Clips in the last hour']);
    await expect(timer.locator('dd').last()).toHaveText('0');
    const video = page.locator('video').first();
    await video.evaluate((v: HTMLVideoElement) => v.play());
    await expect(timer.locator('dd').first()).not.toHaveText('0.0 s');
    await video.evaluate((v: HTMLVideoElement) => v.pause());
    await panel.getByRole('button', { name: 'Close panel' }).click();
    await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
    for (const answer of ['negative', 'skip']) {
      await page.locator('input[name=cheating][value=' + answer + ']').press('Space');
      await page.locator('#submitVerdictButton').click();
    }
    await footer.getByRole('button', { name: 'Statistics', exact: true }).click();
    await expect(timer.locator('dd').last()).toHaveText('1');
    await panel.screenshot({ path: 'artifacts/portal/review-timer-statistics.png' });
    await page.reload();
    await footer.getByRole('button', { name: 'Statistics', exact: true }).click();
    await expect(timer.locator('dd').last()).toHaveText('1');
    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();
    await expectPluginsRunning(panel, 2);
    await expect(panel.getByLabel('Brightness %')).toHaveValue('100');
  } finally { await context.close(); }
});

test('preserves the newer plugin draft when another tab submits a stale edit', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const first = context.pages()[0] ?? await context.newPage();
    const second = await context.newPage();
    await Promise.all([first, second].map(async (page) => {
      await page.goto('https://www.counter-strike.net/vacnet/clips');
      await page.locator('vacnet-live-tools').getByRole('button', { name: 'Plugins', exact: true }).click();
    }));
    const a = first.locator('vacnet-live-panel');
    const b = second.locator('vacnet-live-panel');
    await a.getByRole('button', { name: 'New plugin' }).click();
    await a.getByLabel('Identifier', { exact: true }).fill('timer');
    await a.getByLabel('Name', { exact: true }).fill('Timer');
    await a.getByRole('textbox', { name: 'JavaScript' }).fill('// Initial');
    await a.getByRole('button', { name: 'Save and apply' }).click();
    await Promise.all([a, b].map((panel) => panel.getByRole('button', { name: 'Edit' }).click()));

    await a.getByRole('textbox', { name: 'JavaScript' }).fill('// First tab');
    await a.getByRole('button', { name: 'Save and apply' }).click();
    await expect(a.getByRole('button', { name: 'Edit' })).toBeVisible();
    await b.getByRole('textbox', { name: 'JavaScript' }).fill('// Second tab');
    await b.getByRole('button', { name: 'Save and apply' }).click();

    await expect(b.getByRole('alert')).toContainText('changed');
    await expect(b.getByRole('textbox', { name: 'JavaScript' })).toHaveValue('// Second tab');
    await a.getByRole('button', { name: 'Edit' }).click();
    await expect(a.getByRole('textbox', { name: 'JavaScript' })).toHaveValue('// First tab');
  } finally {
    await context.close();
  }
});

test('copies the current VACNet view link from clip details without opening the video', async () => {
  const context = await openNativeContext('ru-RU');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const player = page.locator('vacnet-live-player');
    const share = player.getByRole('button', { name: 'Поделиться', exact: true });
    const link = page.locator('#detailsModalContent a');
    const status = player.getByRole('status');
    const readClipboard = () => page.evaluate(() => navigator.clipboard.readText());
    // A read-only grant denies writes. Clear it to exercise normal user-initiated copying.
    await context.grantPermissions(['clipboard-read'], { origin: 'https://www.counter-strike.net' });
    await share.click();
    await expect(status).toHaveText('Не удалось скопировать ссылку на клип.');
    await context.clearPermissions();
    await share.click();
    await expect(status).toHaveText('Ссылка скопирована');
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://www.counter-strike.net' });
    expect(await readClipboard()).toBe(await link.getAttribute('href'));

    const next = 'https://www.counter-strike.net/vacnet/view?s=' + 'b'.repeat(48);
    await link.evaluate((a, href) => a.setAttribute('href', href), next);
    await share.press('Enter');
    await expect.poll(readClipboard).toBe(next);
    await link.evaluate(a => a.remove());
    await share.click();
    await expect(status).toHaveText('Ссылка на клип недоступна');
    expect(await readClipboard()).toBe(next);
    await expect(page.locator('video')).toHaveJSProperty('paused', true);
    expect(context.pages()).toHaveLength(1);
  } finally {
    await context.close();
  }
});

test('opens shared views with playback, settings and Share but no verdict actions', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    const toolbar = page.locator('vacnet-live-toolbar');
    const player = page.locator('vacnet-live-player');
    const worker = context.serviceWorkers()[0]!;
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    await toolbar.getByRole('button', { name: 'Presets' }).click();
    await expect.poll(() => readStoredPresetSwitch(worker)).toBe(true);

    const code = 'b7'.repeat(24);
    const href = 'https://www.counter-strike.net/vacnet/view?s=' + code;
    await page.goto(href);
    await expect(page.locator('.review-layout')).toHaveAttribute('data-vacnet-theme', 'linear');
    const details = page.locator('.vacnet-clip-details');
    await expect(details).toContainText('12345');
    await expect(details).not.toContainText('9876');
    await expect(details).not.toContainText('Match ID');
    await expect(page.locator('.vacnet-verdict-title, .vacnet-submission-tick, [data-vacnet-presets-on]')).toHaveCount(0);
    await expect(toolbar.getByRole('button', { name: /Presets|Auto-verdict/ })).toHaveCount(0);
    await toolbar.getByRole('button', { name: 'Keyboard shortcuts' }).click();
    await expect(toolbar.getByRole('listitem')).toHaveCount(9);
    await page.keyboard.press('Escape');

    await player.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.locator('.vjs-start-message')).toBeHidden();
    await expect(page.locator('video')).toHaveJSProperty('paused', false);
    await player.getByRole('button', { name: 'Pause', exact: true }).click();
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://www.counter-strike.net' });
    await player.getByRole('button', { name: 'Share', exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(href);
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Developer metrics' }).click();
    const metrics = page.locator('vacnet-live-panel');
    await expect(metrics).toContainText('12345');
    await expect(metrics.getByText('Match ID', { exact: true })).toBeVisible();
    await expect(metrics.getByText('9876', { exact: true })).toBeVisible();
    await expect(metrics).not.toContainText(code);
    const data = await worker.evaluate(() => (globalThis as StorageGate).chrome.storage.local.get('vacnet.live.state.v1'));
    expect(data).toMatchObject({ 'vacnet.live.state.v1': { history: [], settings: { presetsEnabled: true } } });
    expect(JSON.stringify(data)).not.toContain(code);

    await page.evaluate(() => history.pushState({}, '', '/vacnet/view?s=invalid'));
    await expect(player).toHaveCount(0);
    await expect(toolbar).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('enhances the native VACNet layout with shared geometry, toolbar, presets modal, and direct footer panels', async () => {
  test.slow(); // Full review lifecycle, including media, backup, plugins and remounts.
  const context = await openNativeContext('en-US');
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const releaseInitialSettings = await holdLiveReads(worker);
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const video = page.locator('.video-column video');
    await expect(video).toHaveCount(1);

    const toolbar = page.locator('vacnet-live-toolbar');
    const footer = page.locator('vacnet-live-tools');
    const overlay = page.locator('vacnet-live-overlay');
    const right = page.locator('vacnet-live-panel');
    const verdict = page.locator('.verdict-column');
    const player = page.locator('vacnet-live-player');

    await expect(toolbar.getByRole('navigation', { name: 'Extension tools' })).toHaveCSS('display', 'flex');
    await expect(video).toHaveJSProperty('duration', 8);

    const nativeGate = page.locator('.vjs-start-message');
    const play = player.getByRole('button', { name: 'Play', exact: true });
    await nativeGate.evaluate((gate: HTMLElement) => { gate.hidden = false; });
    await expectBottomPlay(page, nativeGate.getByRole('button'));
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toHaveCount(1);

    await releaseInitialSettings();
    await expectBottomPlay(page, play);
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toHaveCount(1);
    await expect(nativeGate.getByRole('button')).toBeHidden();
    await nativeGate.locator('button').evaluate((button: HTMLButtonElement) => { button.disabled = true; });
    await expect(play).toBeDisabled();
    await nativeGate.locator('button').evaluate((button: HTMLButtonElement) => { button.disabled = false; });
    await expect(play).toBeEnabled();
    await expect(player.getByRole('slider', { name: 'Seek' })).toBeEnabled();
    await expect(player.getByText('00:00 / 00:08')).toBeVisible();
    await expect(video).toHaveJSProperty('paused', true);

    // Keep Updates at the leading edge and the rest of the footer centered.
    await expect(toolbar.locator('nav button')).toHaveCount(7);
    const firstToolbarBtn = (await toolbar.locator('nav button').first().boundingBox())!;
    expect(firstToolbarBtn.width).toBeCloseTo(32, 0);
    expect(firstToolbarBtn.height).toBeCloseTo(32, 0);
    const updatesBtn = footer.getByRole('button', { name: 'Updates', exact: true });
    const updatesBox = (await updatesBtn.boundingBox())!;
    const themesBox = (await footer.getByRole('button', { name: 'Themes', exact: true }).boundingBox())!;
    await expect(updatesBtn).toHaveText('');
    await expect(updatesBtn).toHaveAttribute('title', 'Updates');
    expect(updatesBox.width).toBe(44);
    expect(updatesBox.height).toBe(44);
    expect(updatesBox.x).toBeCloseTo((await page.locator('.footer-buttons').boundingBox())!.x, 1);
    expect(updatesBox.y + updatesBox.height / 2).toBeCloseTo(themesBox.y + themesBox.height / 2, 1);

    const videoBoxDefault = (await page.locator('.videocontainer').boundingBox())!;
    const verdictBoxDefault = (await verdict.boundingBox())!;
    expect(verdictBoxDefault.width).toBeGreaterThanOrEqual(390);
    expect(verdictBoxDefault.width).toBeLessThanOrEqual(462);
    expect(videoBoxDefault.width / (videoBoxDefault.width + verdictBoxDefault.width)).toBeGreaterThan(0.64);
    expect(verdictBoxDefault.y).toBeCloseTo(videoBoxDefault.y, 1);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);

    // Updates popover opens, has Check now button, and closes on Escape.
    await updatesBtn.click();
    await expect(footer.getByRole('dialog', { name: 'Updates' })).toBeVisible();
    await expect(footer.getByRole('button', { name: 'Check now', exact: true })).toBeVisible();
    await expect(footer.getByRole('dialog', { name: 'Updates' }).locator('input[type="checkbox"]')).toHaveCount(0);
    const store = footer.getByRole('link', { name: 'Chrome Web Store' });
    await expect(store).toBeVisible();
    await expect(store).toHaveAttribute('href', 'https://chromewebstore.google.com/detail/bkabmibbnklmofdijibjgeilemfmkpgh');
    await expect(store).toHaveAttribute('target', '_blank');
    await expect(store).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(footer.getByRole('link', { name: 'Open releases' })).toHaveAttribute('href', /^https:\/\/github\.com\/pensiya5\/VacNet-plus-plus\/releases(\/|$)/);
    await page.keyboard.press('Escape');
    await expect(footer.getByRole('dialog', { name: 'Updates' })).toBeHidden();

    // Hotkeys popover lists all 12 items (including E and F).
    const hotkeysBtn = toolbar.getByRole('button', { name: 'Keyboard shortcuts', exact: true });
    await hotkeysBtn.click();
    const hotkeysDialog = toolbar.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(hotkeysDialog).toBeVisible();
    await expect(hotkeysDialog.getByRole('listitem')).toHaveCount(12);
    await expect(hotkeysDialog.getByText('E — jump to event')).toBeVisible();
    await expect(hotkeysDialog.getByText('F — fullscreen')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(hotkeysDialog).toBeHidden();

    const speedButton = player.getByRole('button', { name: 'Speed: 1×' });
    const share = player.getByRole('button', { name: 'Share', exact: true });
    await expect(share).toHaveAttribute('title', 'Share');
    await expect(player.getByRole('link')).toHaveCount(0);

    const playerOrder = [
      play, player.getByRole('slider', { name: 'Seek' }), player.getByText('00:00 / 00:08'),
      player.getByRole('button', { name: 'Mute', exact: true }), speedButton,
      share, player.getByRole('button', { name: 'Fullscreen', exact: true }),
    ];
    const positions = await Promise.all(playerOrder.map(async (control) => (await control.boundingBox())!.x));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    await speedButton.click();
    await expect(player.getByRole('button', { name: 'Speed: 2×' })).toHaveAttribute('data-accelerated', 'true');
    await expect(video).toHaveJSProperty('playbackRate', 2);
    await expect(player.getByLabel('More playback controls')).toHaveCount(0);
    await expect(player.locator('details')).toHaveCount(0);

    await expect(page.getByRole('button', { name: 'Old playback controls' })).toBeHidden();
    await expect(nativeGate.getByRole('heading')).toBeHidden();
    await expect(nativeGate).toHaveCSS('backdrop-filter', 'none');
    await expect(page.locator('.verdict-column input[value=positive]')).toBeEnabled();
    await expect(page.getByRole('radio', { name: 'Unclear', exact: true })).toBeEnabled();
    await expect(page.getByRole('radio', { name: 'No cheating observed', exact: true })).toBeEnabled();
    await expect(page.locator('#submitVerdictButton')).toBeHidden();
    await expect(page.locator('#submitVerdictButton')).toBeDisabled();
    await page.screenshot({ path: 'artifacts/portal/compact-01-start.png' });

    await play.click();
    await expect(nativeGate).toBeHidden();
    await expect(video).toHaveJSProperty('paused', false);
    await unlockFixtureAnswers(page);
    await expect(page.locator('input[name=cheating][value=positive]')).toBeEnabled();
    await expect(page.locator('input[name=cheating][value=skip]')).toBeEnabled();
    await expect(page.locator('input[name=cheating][value=negative]')).toBeEnabled();
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeGreaterThan(.2);
    await page.screenshot({ path: 'artifacts/portal/compact-02-playing.png' });

    // Seekbar hover tooltip shows timestamp under cursor once playback started.
    const seekSlider = player.getByRole('slider', { name: 'Seek' });
    const sliderBox = (await seekSlider.boundingBox())!;
    await page.mouse.move(sliderBox.x + sliderBox.width / 2, sliderBox.y + sliderBox.height / 2);
    await expect(player.getByText(/00:0[34]\.\d\d/)).toBeVisible();
    await page.mouse.move(10, 10);

    // Keyboard [ / ] shows floating OSD speed toast when playback is active.
    await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus({ preventScroll: true }); });
    await page.keyboard.press('BracketLeft');
    await expect(video).toHaveJSProperty('playbackRate', 1);
    await expect(player.getByRole('status')).toHaveText('1×');
    await page.keyboard.press('BracketRight');
    await expect(video).toHaveJSProperty('playbackRate', 2);

    // Video surface click toggles play/pause, R restarts and plays.
    const videoBoxSurface = (await video.boundingBox())!;
    await page.mouse.click(videoBoxSurface.x + videoBoxSurface.width / 2, videoBoxSurface.y + 40);
    await expect(video).toHaveJSProperty('paused', true);
    await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus({ preventScroll: true }); });
    await page.keyboard.press('r');
    await expect(video).toHaveJSProperty('paused', false);
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeLessThan(2);
    await page.keyboard.press('k');
    await expect(video).toHaveJSProperty('paused', true);

    await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus({ preventScroll: true }); });
    await page.keyboard.press('k');
    await expect(video).toHaveJSProperty('paused', false);
    await page.keyboard.press('k');
    await expect(video).toHaveJSProperty('paused', true);
    await page.keyboard.press('m');
    await expect(video).toHaveJSProperty('muted', true);
    await page.keyboard.press('m');
    await expect(video).toHaveJSProperty('muted', false);

    await player.getByRole('button', { name: 'Fullscreen', exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.classList.contains('videocontainer'))).toBe(true);
    await expect(player.getByRole('slider', { name: 'Seek' })).toBeInViewport();
    await player.getByRole('button', { name: 'Exit fullscreen', exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);

    // Presets share the sidebar with the verdict without resizing the video.
    const presetsToggle = toolbar.getByRole('button', { name: 'Presets', exact: true });
    await presetsToggle.click();
    const presetsCard = page.getByRole('region', { name: 'Presets', exact: true });
    await expect(presetsCard).toBeVisible();
    const presetsBox = (await presetsCard.boundingBox())!;
    const verdictBoxWithPresets = (await verdict.boundingBox())!;
    const videoWithPresets = (await page.locator('.videocontainer').boundingBox())!;
    expect(videoWithPresets.width).toBeCloseTo(videoBoxDefault.width, 1);
    expect(presetsBox.x).toBeCloseTo(verdictBoxDefault.x, 1);
    expect(verdictBoxWithPresets.width + presetsBox.width + 16).toBeCloseTo(verdictBoxDefault.width, 1);
    expect(presetsBox.x).toBeGreaterThan(videoWithPresets.x + videoWithPresets.width);
    expect(presetsBox.x + presetsBox.width).toBeLessThan(verdictBoxWithPresets.x);
    expect(presetsBox.y).toBeCloseTo(verdictBoxWithPresets.y, 1);
    expect(presetsBox.height).toBeCloseTo(verdictBoxWithPresets.height, 1);

    // Create preset via centered modal with color swatch.
    const createBtn = presetsCard.getByRole('button', { name: 'Create preset' });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await createBtn.click();
    const modal = overlay.getByRole('dialog', { name: 'Create preset' });
    await expect(modal).toBeVisible();
    await expect(modal).not.toHaveCSS('animation-name', 'none');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(modal).toHaveCSS('animation-name', 'none');
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(createBtn).toBeFocused();

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await createBtn.click();
    // Modal inputs/selects and footer buttons share uniform heights.
    const nameInputBox = (await modal.getByRole('textbox', { name: 'Name' }).boundingBox())!;
    const slotSelectBox = (await modal.getByRole('combobox', { name: 'Preset slot' }).boundingBox())!;
    const cancelModalBox = (await modal.getByRole('button', { name: 'Cancel', exact: true }).boundingBox())!;
    const saveModalBox = (await modal.getByRole('button', { name: 'Save', exact: true }).boundingBox())!;
    expect(slotSelectBox.height).toBeCloseTo(nameInputBox.height, 1);
    expect(cancelModalBox.height).toBeCloseTo(saveModalBox.height, 1);

    await modal.getByRole('textbox', { name: 'Name' }).fill('Recheck');
    await modal.getByRole('button', { name: 'Green' }).click();
    await modal.getByRole('radio', { name: 'Not cheating' }).check();
    await expect(modal.getByRole('checkbox', { name: /Submit immediately/ })).not.toBeChecked();
    await modal.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(modal).toBeHidden();
    const recheckTile = presetsCard.getByRole('button', { name: 'Recheck', exact: true });
    await expect(recheckTile).toBeVisible();

    await unlockFixtureAnswers(page);
    await page.locator('input[name=cheating][value=positive]').press('Space');
    const tick = page.locator('.verdict-column output');
    await expect(tick).toContainText('Decision time · ');
    await expect(tick).toContainText('Submission tick · 1842.30');
    // Cancel and Confirm sit aligned side-by-side at equal height.
    const cancelVerdictBox = (await page.getByRole('button', { name: 'Cancel', exact: true }).boundingBox())!;
    const confirmVerdictBox = (await page.getByRole('button', { name: 'Confirm', exact: true }).boundingBox())!;
    expect(cancelVerdictBox.y).toBeCloseTo(confirmVerdictBox.y, 1);
    expect(cancelVerdictBox.height).toBeCloseTo(confirmVerdictBox.height, 1);
    await expect(page.getByText('The site has not enabled these answers yet.')).toBeHidden();
    expect(await page.locator('#submitverdictform').evaluate((form: HTMLFormElement) => new FormData(form).get('verdict_tick'))).toBe('1842.30');
    await page.screenshot({ path: 'artifacts/portal/compact-03-verdict.png' });

    // Playback can resume after verdict selection.
    await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus({ preventScroll: true }); });
    await page.keyboard.press('k');
    await expect(video).toHaveJSProperty('paused', false);
    await page.keyboard.press('k');
    await expect(video).toHaveJSProperty('paused', true);

    // Reset button in Presets card clears selection.
    await presetsCard.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(tick).toBeHidden();

    // Backspace selects Unclear when available.
    await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus({ preventScroll: true }); });
    await page.keyboard.press('Backspace');
    await expect(page.locator('input[name=cheating][value=skip]')).toBeChecked();

    await recheckTile.click();
    await expect(page.locator('input[name=cheating][value=negative]')).toBeChecked();
    await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible();

    // Footer links order & direct switching.
    const footerOrder = ['Developer metrics', 'Clip history', 'Statistics', 'Plugins', 'Themes'];
    const footerLabels = await footer.locator('nav button').allTextContents();
    expect(footerLabels).toEqual(footerOrder);

    const historyBtn = footer.getByRole('button', { name: 'Clip history', exact: true });
    await page.evaluate(() => { document.body.dataset.cancelNativeSubmit = 'true'; });
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await historyBtn.click();
    await expect(right.getByText('Clip history is empty.')).toBeVisible();
    await right.getByRole('button', { name: 'Close panel' }).click();

    await page.evaluate(() => { delete document.body.dataset.cancelNativeSubmit; });
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-submitted', 'negative');

    await page.evaluate(() => scrollTo(0, 0));
    const frameBefore = await video.boundingBox();
    await play.click();
    await historyBtn.click();
    await expect(right.getByRole('heading', { name: 'Clip history' })).toBeVisible();
    const query = right.getByRole('searchbox');
    await query.pressSequentially('jkl m');
    await expect(query).toHaveValue('jkl m');
    await expect(page.locator('body')).not.toHaveAttribute('data-portal-shortcut', /.+/);
    await expect(right.getByText('No matching reviews')).toBeVisible();
    await right.getByRole('button', { name: 'Reset filters' }).click();
    const historyEntry = right.getByRole('listitem');
    await historyEntry.locator('summary').getByText('Not cheating', { exact: true }).click();
    await expect(historyEntry.getByText('Match link unavailable')).toBeVisible();
    await expect(historyEntry.getByRole('link')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeHidden();

    for (const panelName of ['Statistics', 'Plugins', 'Developer metrics']) {
      await footer.getByRole('button', { name: panelName, exact: true }).click();
      await expect(right.getByRole('heading', { name: panelName, exact: true })).toBeVisible();
      expect((await verdict.boundingBox())!.width).toBeCloseTo(verdictBoxWithPresets.width, 1);
      await expect(page.locator('vacnet-live-presets section')).toHaveAttribute('inert');
      expect(await video.boundingBox()).toEqual(frameBefore);
      await expect(video).toHaveJSProperty('playbackRate', 2);
    }
    await expect(video).toHaveJSProperty('paused', false);
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeGreaterThan(0);

    await page.keyboard.press('Escape');
    await expect(footer.getByRole('button', { name: 'Developer metrics', exact: true })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible();
    await expect(page.locator('input[name=cheating][value=negative]')).toBeChecked();

    await player.getByRole('button', { name: 'Pause', exact: true }).click();
    await historyBtn.click();
    await expect(right.getByRole('button', { name: 'Clear history' })).toBeEnabled();
    // In-panel clear confirmation: Cancel leaves history intact.
    await right.getByRole('button', { name: 'Clear history' }).click();
    const clearDialog = right.getByRole('alertdialog', { name: 'Clear history' });
    await expect(clearDialog).toBeVisible();
    await clearDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(clearDialog).toBeHidden();
    await expect(right.getByRole('listitem')).toHaveCount(1);

    const exporting = page.waitForEvent('download');
    await right.getByRole('button', { name: 'Download backup' }).click();
    const backup = await exporting;
    const exported = await readFile(await backup.path() ?? '', 'utf8');
    expect(JSON.parse(exported).history).toHaveLength(1);
    expect(exported).not.toContain('synthetic-task-marker');
    expect(exported).not.toContain('/vacnet/view');
    expect(exported).not.toContain('/vacnet/test-clip.webm');

    // The timer example runs in the sandbox and appears only in Statistics.
    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();
    await right.getByRole('button', { name: 'Store', exact: true }).click();
    await right.getByRole('searchbox').fill('review-timer');
    await right.getByRole('button', { name: 'Install', exact: true }).click();
    await right.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(right.getByText('Review timer')).toBeVisible();
    await expect(right.getByText('Running', { exact: true })).toBeVisible();
    await expect(page.locator('body')).not.toHaveAttribute('data-executed', /.+/);

    await footer.getByRole('button', { name: 'Statistics', exact: true }).click();
    await expect(right.getByRole('region', { name: 'Review timer' })).toContainText('Current clip');
    await footer.getByRole('button', { name: 'Developer metrics', exact: true }).click();
    await expect(right.getByText('10.10.0', { exact: true })).toBeVisible();
    await expect(right.getByText('Composite clip key', { exact: true })).toBeVisible();
    await expect(right.getByText('Identification status', { exact: true })).toBeVisible();
    await expect(right.getByRole('region', { name: 'Review timer' })).toHaveCount(0);
    await page.screenshot({ path: 'artifacts/portal/compact-04-metrics.png' });
    await right.getByRole('button', { name: 'Close panel' }).click();

    // Viewport widths: 1280, 2560, 390.
    for (const width of [1280, 2560, 390]) {
      await page.setViewportSize({ width, height: width === 2560 ? 1440 : 900 });
      await historyBtn.click();
      const clipBox = (await video.boundingBox())!;
      const panelBox = (await verdict.boundingBox())!;
      if (width === 390) expect(panelBox.y).toBeGreaterThan(clipBox.y + clipBox.height);
      else {
        expect(panelBox.x).toBeGreaterThan(clipBox.x + clipBox.width);
        expect(panelBox.y).toBeCloseTo(clipBox.y, 0);
      }
      await player.getByRole('slider', { name: 'Seek' }).scrollIntoViewIfNeeded();
      await expect(player.getByRole('slider', { name: 'Seek' })).toBeInViewport();
      await right.getByRole('button', { name: 'Close panel' }).click();
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Rebinding after layout and video replacement and SPA navigation.
    await page.locator('.review-layout').evaluate((layout) => {
      const replacement = layout.cloneNode(false) as HTMLElement;
      replacement.removeAttribute('data-vacnet-review');
      const verdictColumn = layout.querySelector('.verdict-column')!;
      verdictColumn.append(verdictColumn.querySelector('vacnet-live-verdict-glass')!.cloneNode(true));
      replacement.append(layout.querySelector('.video-column')!, verdictColumn);
      layout.replaceWith(replacement);
    });
    await expect(page.locator('.verdict-column > vacnet-live-panel')).toHaveCount(1);
    await expect(page.locator('.verdict-column > vacnet-live-verdict-glass')).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Your verdict' })).toBeVisible();

    await page.evaluate(() => {
      const original = document.querySelector('.video-column video')!;
      original.replaceWith(original.cloneNode(true));
    });
    await expect(page.locator('vacnet-live-player')).toHaveCount(1);
    await expect(page.locator('vacnet-live-tools')).toHaveCount(1);
    await expect(video).toHaveJSProperty('playbackRate', 2);

    await page.evaluate(() => history.pushState({}, '', '/vacnet/outside-review'));
    await expect(page.locator('vacnet-live-player')).toHaveCount(0);
    await expect(page.locator('vacnet-live-tools')).toHaveCount(0);
    await expect(page.locator('vacnet-live-overlay')).toHaveCount(0);
    await page.evaluate(() => history.back());
    await expect(page.locator('vacnet-live-player')).toHaveCount(1);
    await expect(page.locator('vacnet-live-tools')).toHaveCount(1);
    await expect(page.locator('vacnet-live-overlay')).toHaveCount(1);
    await expect(presetsToggle).toBeEnabled();

    // Preset shortcut race & pending preset switch checks.
    const nativeAnswer = page.locator('input[name=cheating][value=negative]');
    const resetNativeAnswer = () => nativeAnswer.evaluate((input: HTMLInputElement) => {
      input.checked = false;
      document.body.tabIndex = -1;
      document.body.focus();
    });
    await resetNativeAnswer();
    await page.keyboard.press('Digit1');
    await expect(nativeAnswer).toBeChecked();

    await resetNativeAnswer();
    const releasePanelPreset = await holdLiveReads(worker);
    await page.keyboard.press('Digit1');
    await expect.poll(() => worker.evaluate(() => (globalThis as StorageGate).liveReadBlocked)).toBe(true);
    await toolbar.getByRole('button', { name: 'Review instructions', exact: true }).click();
    await releasePanelPreset();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(toolbar.getByRole('dialog', { name: 'Review instructions' })).toBeVisible();
    await expect(nativeAnswer).not.toBeChecked();
    await page.keyboard.press('Escape');

    // Storage failure shows alert in footer when presets toggle fails.
    await worker.evaluate(() => {
      const { chrome } = globalThis as StorageGate;
      const storage = chrome.storage.local;
      const write = storage.set.bind(storage);
      storage.set = async () => {
        storage.set = write;
        throw new Error('Synthetic storage write failure');
      };
    });
    await presetsToggle.click();
    await expect(footer.getByRole('alert')).toHaveText('Could not read or save local data.');
    await expect(presetsToggle).toHaveAttribute('aria-pressed', 'true');

    await resetNativeAnswer();
    const releaseDisabledPreset = await holdLiveReads(worker);
    await page.keyboard.press('Digit1');
    await expect.poll(() => worker.evaluate(() => (globalThis as StorageGate).liveReadBlocked)).toBe(true);
    await presetsToggle.click();
    await expect(presetsToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('region', { name: 'Presets', exact: true })).toBeHidden();
    expect((await page.locator('.videocontainer').boundingBox())!.width).toBeCloseTo(videoBoxDefault.width, 1);
    await releaseDisabledPreset();
    await expect.poll(() => readStoredPresetSwitch(worker)).toBe(false);
    await expect(nativeAnswer).not.toBeChecked();
    await resetNativeAnswer();
    await page.keyboard.press('Digit1');
    await expect(nativeAnswer).not.toBeChecked();

    await page.reload();
    await expect(presetsToggle).toBeEnabled();
    await expect(presetsToggle).toHaveAttribute('aria-pressed', 'false');

    await presetsToggle.click();
    await expect.poll(() => readStoredPresetSwitch(worker)).toBe(true);
    await expect(presetsCard.getByRole('button', { name: 'Recheck', exact: true })).toBeVisible();
    await unlockFixtureAnswers(page);
    await resetNativeAnswer();
    const releasePendingPreset = await holdLiveReads(worker);
    await page.keyboard.press('Digit1');
    await expect.poll(() => worker.evaluate(() => (globalThis as StorageGate).liveReadBlocked)).toBe(true);
    const previousToolbar = await toolbar.elementHandle();
    await page.locator('input[name=verdict_task]').evaluate((input: HTMLInputElement) => { input.value = 'synthetic-next-task'; });
    await expect.poll(() => previousToolbar.evaluate((element) => element.isConnected)).toBe(false);
    await expect(toolbar).toHaveCount(1);
    await expect(presetsToggle).toBeDisabled();
    await releasePendingPreset();
    await expect(presetsToggle).toBeEnabled();
    await expect(nativeAnswer).not.toBeChecked();

    await page.getByRole('link', { name: 'Report a problem with the clip' }).click();
    await expect(page.locator('body')).toHaveAttribute('data-reported', 'true');
    await historyBtn.click();
    await expect(right.getByRole('listitem').getByText(/^Bad clip/)).toBeVisible();
  } finally {
    await context.close();
  }
});

test('keeps compact verdict, rich clip details, 7-button toolbar and 5 footer links accessible in Russian across widths', async () => {
  const context = await openNativeContext('ru-RU');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const toolbar = page.locator('.PageHeader vacnet-live-toolbar');
    const footer = page.locator('.footer-container vacnet-live-tools');
    const presetsToggle = toolbar.getByRole('button', { name: 'Пресеты', exact: true });
    const verdict = page.locator('.verdict-column');
    await expect(toolbar).toBeVisible();
    await expect(toolbar.locator('nav button')).toHaveCount(7);
    await expect(page.locator('.PageHeader').getByRole('link', { name: 'Репозиторий VacNet++' })).toBeVisible();
    const sourceSvg = page.locator('.PageHeader .vacnet-source-link svg');
    await expect(sourceSvg).toHaveCSS('width', '28px');
    await expect(sourceSvg).toHaveCSS('height', '28px');
    await expect(sourceSvg).toHaveAttribute('fill', 'currentColor');
    await expect(sourceSvg).toHaveAttribute('stroke', 'none');
    await expect(page.getByText('Проверяющий', { exact: true })).toBeVisible();

    await expect(verdict.getByRole('heading', { name: 'Ваш вердикт' })).toBeVisible();
    for (const [value, name] of [['positive', 'Читер'], ['skip', 'Неясно'], ['negative', 'Не читер']] as const) {
      const radio = verdict.getByRole('radio', { name, exact: true });
      await expect(radio).toHaveValue(value);
      await expect(radio).toBeEnabled();
    }
    await expect(verdict.locator('.verdict-lock-hint')).toBeHidden();
    await expect(verdict.locator('.task-title')).toBeVisible();
    await expect(verdict.locator('.task-guidelines')).toBeHidden();
    await expect(verdict.locator('.verdict-desc')).toBeHidden();
    for (const [width, height] of [[2560, 1260], [390, 844], [1440, 900]] as const) {
      await page.setViewportSize({ width, height });
      const instruction = (await verdict.locator('.task-title').boundingBox())!;
      const answers = (await verdict.locator('.verdictbuttons').boundingBox())!;
      const gap = answers.y - instruction.y - instruction.height;
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(24);
    }

    // Rich Clip Details in Verdict card (published + derived rows).
    const details = verdict.getByRole('region', { name: 'Детали клипа' });
    await expect(details.getByText('Видео', { exact: true })).toBeVisible();
    await expect(details.getByText('Клип', { exact: true })).toBeVisible();
    await expect(details.locator('[data-field="videoStatus"]')).toHaveText('Новый');
    await expect(details.locator('[data-field="clipStatus"]')).toHaveText('Новый');
    await expect(details.getByText('12345', { exact: true })).toBeVisible();
    await expect(details.getByText('Новый', { exact: true })).toHaveCount(2);
    await expect(details.getByText('0.000 → 8.000', { exact: true })).toBeVisible();
    await expect(details.getByText('ID клипа', { exact: true })).toBeVisible();
    await expect(details.getByText('ID задания', { exact: true })).toHaveCount(0);
    await expect(details.getByText('ID видео', { exact: true })).toBeVisible();
    await expect(details.getByText(/Один вопрос|video\/webm/)).toHaveCount(0);
    await expect(verdict.locator('.panel-clipcount b')).toHaveText('12');

    const confirm = verdict.locator('#submitVerdictButton');
    await expect(confirm).toBeDisabled();
    await expect(confirm).toBeHidden();
    expect((await details.boundingBox())!.y).toBeGreaterThan((await verdict.locator('.verdictbuttons').boundingBox())!.y);

    await page.locator('#detailsModalContent').evaluate((old) => {
      const next = old.cloneNode(true) as HTMLElement;
      next.querySelectorAll('tr')[3]!.cells[1]!.textContent = '12346';
      next.querySelectorAll('tr')[4]!.remove();
      next.querySelector('table')!.insertAdjacentHTML('beforeend',
        '<tr><td>Application</td><td>730</td></tr><tr><td>Тип проверки</td><td>Modern</td></tr>' +
        '<tr><td>Clip format</td><td>video/webm</td></tr><tr><td>Match ID</td><td>none</td></tr>');
      old.replaceWith(next);
    });
    await expect(details.getByText('12346', { exact: true })).toBeVisible();
    await expect(details.getByText('none', { exact: true })).toHaveCount(0);
    await expect(details.locator('dt').filter({ hasText: /^Видео$/ })).toHaveCount(1);
    await expect(details.locator('dt').filter({ hasText: /^(Приложение|Тип проверки|Формат клипа|ID матча|Application|Review type|Clip format|Match ID)$/ })).toHaveCount(0);
    await footer.getByRole('button', { name: 'Метрики разработчика', exact: true }).click();
    const ruMetrics = page.locator('vacnet-live-panel');
    await expect(ruMetrics.getByText('ID матча', { exact: true })).toBeVisible();
    await expect(ruMetrics.getByText('none', { exact: true })).toBeVisible();
    await ruMetrics.getByRole('button', { name: 'Закрыть панель' }).click();
    await page.locator('.panel-clipcount b').evaluate((count) => {
      const replacement = count.ownerDocument.createElement('b');
      replacement.textContent = '13';
      count.replaceWith(replacement);
    });
    await expect(verdict.locator('.panel-clipcount')).toHaveText('13 роликов промаркировано');
    await expect(details.getByText('0.000 → 8.000', { exact: true })).toBeVisible();

    const choices = await verdict.locator('.verdictbuttons > label').all();
    const answerRows = await Promise.all(choices.map((choice) => choice.boundingBox()));
    expect(new Set(answerRows.map((row) => row!.x)).size).toBe(3);
    expect(new Set(answerRows.map((row) => row!.y)).size).toBe(1);

    // Instructions popover shows full guidelines for the current task.
    const rulesBtn = toolbar.getByRole('button', { name: 'Инструкции к проверке', exact: true });
    await rulesBtn.click();
    const rulesDialog = toolbar.getByRole('dialog', { name: 'Инструкции к проверке' });
    await expect(rulesDialog.getByText('Ваш вердикт не повлияет на игрока.')).toBeVisible();
    await expect(rulesDialog.getByText(/без обоснованных сомнений/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(rulesBtn).toBeFocused();

    // Footer shows 5 direct links in canonical order beside Updates.
    await expect(footer.locator('nav button')).toHaveCount(5);
    const ruFooterOrder = ['Метрики разработчика', 'Журнал клипов', 'Статистика', 'Плагины', 'Темы'];
    expect(await footer.locator('nav button').allTextContents()).toEqual(ruFooterOrder);

    await page.setViewportSize({ width: 1440, height: 780 });
    await page.screenshot({ path: 'artifacts/portal/reference-layout.png' });

    // The two cards fit into the original sidebar.
    const verdictWidthBefore = (await verdict.boundingBox())!.width;
    await presetsToggle.click();
    const presets = page.getByRole('region', { name: 'Пресеты', exact: true });
    await expect(presets).toBeVisible();
    const presetBox = (await presets.boundingBox())!;
    const verdictBox = (await verdict.boundingBox())!;
    expect(presetBox.x + presetBox.width).toBeLessThan(verdictBox.x);
    expect(verdictBox.width + presetBox.width + 16).toBeCloseTo(verdictWidthBefore, 1);
    expect(presetBox.y).toBeCloseTo(verdictBox.y, 1);

    await page.goto('https://www.counter-strike.net/vacnet/clips?format=legacy');
    await expect(verdict.getByRole('heading', { name: 'Ваш вердикт' })).toBeVisible();
    await expect(verdict.getByText('Пожалуйста, смотрите матч с начала.')).toBeHidden();
    await expect(verdict.locator('.verdictbutton > label').first()).toHaveCSS('border-top-width', '0px');
    await expect(verdict.locator('.verdictbuttons')).toHaveCount(4);
    await expect(verdict.getByRole('radio')).toHaveCount(12);
    await expect(verdict.getByRole('radio', { name: 'Помощь с прицелом', exact: true })).toBeEnabled();
    await expect(page.locator('#submitVerdictButton')).toBeHidden();
    await expect(page.locator('#submitVerdictButton')).toBeDisabled();
    await unlockFixtureAnswers(page);
    await verdict.getByRole('heading', { name: 'Ваш вердикт' }).evaluate((heading: HTMLElement) => {
      heading.tabIndex = -1;
      heading.focus();
    });
    for (const group of await verdict.locator('.verdictbuttons').all()) {
      const answer = group.locator('input[value=positive]');
      await page.keyboard.press('Tab');
      await expect(answer).toBeFocused();
      await expect(group.locator('.verdictbutton').first()).toHaveCSS('outline-style', 'solid');
      await page.keyboard.press('Space');
      await expect(answer).toBeChecked();
    }

    for (const { width, height } of [
      { width: 1280, height: 720 },
      { width: 1280, height: 800 },
      { width: 1920, height: 1080 },
      { width: 2560, height: 1440 },
      { width: 1160, height: 520 },
      { width: 961, height: 800 },
      { width: 960, height: 800 },
      { width: 800, height: 900 },
      { width: 390, height: 844 },
      { width: 320, height: 680 },
    ]) {
      await page.setViewportSize({ width, height });
      const headerBox = (await page.locator('.PageHeader').boundingBox())!;
      const nav = (await toolbar.boundingBox())!;
      const navPill = (await toolbar.locator('nav').boundingBox())!;
      const video = (await page.locator('.videocontainer').boundingBox())!;
      const verdictCard = (await verdict.boundingBox())!;
      expect(Math.abs((navPill.x + navPill.width / 2) - (headerBox.x + headerBox.width / 2))).toBeLessThanOrEqual(2);
      expect(nav.y + nav.height).toBeLessThan(video.y);
      const presetCard = (await presets.boundingBox())!;
      expect(await page.locator('.videocontainer').evaluate((frame) => frame.scrollWidth - frame.clientWidth)).toBe(0);
      if (width > 960) {
        expect(presetCard.x).toBeGreaterThan(video.x + video.width);
        expect(verdictCard.x).toBeGreaterThan(presetCard.x + presetCard.width);
        expect(presetCard.y).toBeCloseTo(verdictCard.y, 1);
      } else {
        expect(presetCard.y).toBeGreaterThan(video.y + video.height);
        expect(verdictCard.y).toBeGreaterThan(presetCard.y + presetCard.height);
        expect(presetCard.width).toBeCloseTo(verdictCard.width, 1);
      }
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (width > 960 && height > 540) {
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height);
      }
      await page.getByRole('button', { name: 'Подтвердить', exact: true }).scrollIntoViewIfNeeded();
      await expect(page.getByRole('button', { name: 'Подтвердить', exact: true })).toBeInViewport();
      if (width === 390) {
        await page.evaluate(() => scrollTo(0, 0));
        await page.screenshot({ path: 'artifacts/portal/mobile-390.png' });
      }
    }

    await page.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(verdict.locator('input:checked')).toHaveCount(0);
    await expect(page.locator('#submitVerdictButton')).toBeHidden();
    await expect(page.locator('#submitVerdictButton')).toBeDisabled();

    await page.setViewportSize({ width: 800, height: 360 });
    await rulesBtn.click();
    await expect(rulesDialog).toBeInViewport();
    await expect(rulesDialog.getByText('Ваш вердикт не повлияет на игрока.')).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(rulesBtn).toBeFocused();
    await expect(rulesBtn).toBeInViewport();

    await page.setViewportSize({ width: 390, height: 720 });
    const gate = page.locator('.vjs-start-message');
    await gate.evaluate((element: HTMLElement) => {
      element.hidden = false;
      const list = element.querySelector('ul')!;
      const example = list.lastElementChild!;
      for (let index = 0; index < 5; index++) list.append(example.cloneNode(true));
    });
    const bottomPlay = page.locator('vacnet-live-player').getByRole('button', { name: 'Воспроизвести', exact: true });
    await bottomPlay.scrollIntoViewIfNeeded();
    await expectBottomPlay(page, bottomPlay);
    await expect(gate.getByRole('button')).toBeHidden();
    await expect(gate.getByRole('list')).toBeHidden();

    // Panel transition respects reduced-motion.
    const statsBtn = footer.getByRole('button', { name: 'Статистика', exact: true });
    await statsBtn.click();
    const panelBody = page.locator('vacnet-live-panel section[role=dialog] > div');
    await expect(panelBody).toHaveCSS('transition-duration', '0.15s, 0.15s');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(panelBody).toHaveCSS('transition-duration', '0s');
    await page.keyboard.press('Escape');
    await bottomPlay.scrollIntoViewIfNeeded();
    await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus({ preventScroll: true }); });
    await page.keyboard.press('Space');
    await expect(gate).toBeHidden();
    await expect(page.locator('vacnet-live-player').getByRole('slider', { name: 'Шкала времени' })).toBeInViewport();
  } finally {
    await context.close();
  }
});

test('keeps liquid glass behind the controls and off the video', async () => {
  const context = await openNativeContext('ru-RU');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.setViewportSize({ width: 1440, height: 780 });
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const toolbar = page.locator('vacnet-live-toolbar');
    const footer = page.locator('vacnet-live-tools');
    const right = page.locator('vacnet-live-panel');
    const player = page.locator('vacnet-live-player');
    const verdict = page.locator('.verdict-column');
    const video = page.locator('.video-column video');
    const sound = player.getByRole('button', { name: 'Выключить звук', exact: true });
    await expect(footer.getByRole('button', { name: 'Переключить тему' })).toHaveCount(0);

    // Linear theme must be matte with zero LiveGlass optics.
    await expect(player.locator('[data-vacnet-glass]')).toHaveCount(0);
    await expect(toolbar.locator('[data-vacnet-glass]')).toHaveCount(0);

    // Switch to LiveGlass in Theme Manager to verify liquid glass optics.
    await footer.getByRole('button', { name: 'Темы', exact: true }).click();
    await right.getByRole('button', { name: /LiveGlass/ }).click();
    await right.getByRole('button', { name: 'Закрыть панель' }).click();

    const optic = player.locator('[data-vacnet-glass]').first();

    await expect(optic).toBeVisible();
    await expect(optic).toHaveAttribute('aria-hidden', 'true');
    await expect(optic).toHaveCSS('pointer-events', 'none');
    await expect(optic.locator('.glass__warp')).toHaveCSS('filter', /^url/);
    await expect(optic.locator(':scope > span')).toHaveCSS('backdrop-filter', /url\(.*vacnet-lens/);
    await expect(video).toHaveCSS('filter', 'none');
    await expect(video).toHaveCSS('backdrop-filter', 'none');
    const frameRadius = await verdict.evaluate(element => getComputedStyle(element).borderRadius);
    await expect(page.locator('.videocontainer')).toHaveCSS('border-radius', frameRadius);
    const videoBox = (await video.boundingBox())!;
    const frameSample = { x: videoBox.x + 30, y: videoBox.y + 20, width: 250, height: 150 };
    const originalFrame = await page.screenshot({ clip: frameSample });
    const dark = await verdict.evaluate(element => getComputedStyle(element).backgroundColor);
    const darkRail = await optic.locator(':scope > span').evaluate(element => getComputedStyle(element).backgroundColor);
    await page.screenshot({ path: 'artifacts/portal/liquid-glass-dark.png', animations: 'disabled' });

    await footer.getByRole('button', { name: 'Темы', exact: true }).click();
    await right.getByRole('button', { name: 'Светлая', exact: true }).click();
    await right.getByRole('button', { name: 'Закрыть панель' }).click();
    await page.evaluate(() => scrollTo(0, 0));
    await expect.poll(() => verdict.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe(dark);
    // Light-mode popovers must stay absolutely positioned below the toolbar without pushing it off-screen.
    const lightRules = toolbar.getByRole('button', { name: 'Инструкции к проверке', exact: true });
    await lightRules.click();
    const lightToolbarBox = (await toolbar.locator('nav').boundingBox())!;
    const lightPopoverBox = (await toolbar.getByRole('dialog', { name: 'Инструкции к проверке' }).boundingBox())!;
    expect(lightToolbarBox.y).toBeGreaterThanOrEqual(0);
    expect(lightPopoverBox.y).toBeGreaterThan(lightToolbarBox.y + lightToolbarBox.height);
    await page.keyboard.press('Escape');
    const verdictLens = verdict.locator('vacnet-live-verdict-glass [data-vacnet-glass]');
    await expect(verdictLens.locator(':scope > span')).toHaveCSS('backdrop-filter', /url\(.*vacnet-lens/);
    await expect(verdictLens).toHaveCSS('pointer-events', 'none');
    await expect(optic.locator(':scope > span')).not.toHaveCSS('background-color', darkRail);
    expect(await video.boundingBox()).toEqual(videoBox);
    expect(await page.screenshot({ clip: frameSample })).toEqual(originalFrame);
    await page.screenshot({ path: 'artifacts/portal/liquid-glass-light.png', animations: 'disabled' });

    await sound.hover();
    const volume = player.getByRole('slider', { name: 'Громкость' });
    await volume.hover();
    await expect(player.locator('[data-vacnet-glass]')).toHaveCount(2);
    await page.screenshot({ path: 'artifacts/portal/liquid-glass-player.png', animations: 'disabled' });
    await volume.focus();
    await page.keyboard.press('Escape');
    await expect(sound).toBeFocused();
    await expect(sound).toHaveCSS('outline-style', 'solid');
    await expect(volume).toBeHidden();
    await expect(player.locator('[data-vacnet-glass]')).toHaveCount(1);

    const stripes = await page.addStyleTag({ content: `
      .page-container {
        background: repeating-linear-gradient(120deg, #8da5bc 0 12px, #e6edf4 12px 24px);
      }
      .videocontainer::after {
        content: "";
        position: absolute;
        z-index: 2;
        inset: auto 0 0;
        height: 60px;
        background: repeating-linear-gradient(65deg, #26343b 0 12px, #b8c9cb 12px 24px);
        pointer-events: none;
      }
    ` });
    const railSample = { x: videoBox.x + 55, y: videoBox.y + videoBox.height - 58, width: 310, height: 58 };
    const refracted = await page.screenshot({ clip: railSample, path: 'artifacts/portal/liquid-glass-refraction.png' });
    const displacement = optic.locator('filter[id^="vacnet-lens-"] feDisplacementMap');
    await displacement.evaluate(node => node.setAttribute('scale', '0'));
    expect(await page.screenshot({ clip: railSample })).not.toEqual(refracted);
    const verdictBox = (await verdict.boundingBox())!;
    const cardSample = { x: verdictBox.x + 8, y: verdictBox.y + 5, width: 160, height: 68 };
    const glassCard = await page.screenshot({ clip: cardSample });
    await verdictLens.locator('filter[id^="vacnet-lens-"] feDisplacementMap').evaluate(node => node.setAttribute('scale', '0'));
    expect(await page.screenshot({ clip: cardSample })).not.toEqual(glassCard);
    await stripes.evaluate(node => node.parentNode?.removeChild(node));
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
    await expect(optic).toBeHidden();
    await expect(verdictLens).toBeHidden();
    await expect(sound).toHaveCSS('transition-duration', '0s');
  } finally {
    await context.close();
  }
});

test('opens volume above the speaker without shifting the timeline and remembers changes', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0]!;
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const player = page.locator('vacnet-live-player');
    const sound = player.getByRole('button', { name: 'Mute', exact: true });
    const slider = player.getByRole('slider', { name: 'Volume' });
    const seek = player.getByRole('slider', { name: 'Seek' });
    const video = page.locator('video');
    await expect(sound).toBeVisible();
    await expect(slider).toBeHidden();
    const initial = await seek.boundingBox();
    await sound.hover();
    await expect(slider).toHaveAttribute('aria-orientation', 'vertical');
    await slider.hover();
    const button = (await sound.boundingBox())!;
    const bar = (await slider.boundingBox())!;
    expect(bar.height).toBeGreaterThan(bar.width);
    expect(bar.y + bar.height).toBeLessThan(button.y);
    expect(bar.x + bar.width / 2).toBeCloseTo(button.x + button.width / 2, 0);
    expect(await seek.boundingBox()).toEqual(initial);
    await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
    await page.mouse.down();
    await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height - 1, { steps: 8 });
    await page.mouse.up();
    await expect(video).toHaveJSProperty('muted', true);
    await player.getByRole('button', { name: 'Unmute', exact: true }).click();
    await expect(video).toHaveJSProperty('volume', 0.5);
    await sound.click();
    await expect(video).toHaveJSProperty('muted', true);
    await slider.click({ position: { x: bar.width / 2, y: 1 } });
    await expect(video).toHaveJSProperty('muted', false);
    await expect(video).toHaveJSProperty('volume', 1);
    await slider.press('ArrowDown');
    await expect(video).toHaveJSProperty('volume', 0.95);
    await expect(slider).toHaveAttribute('aria-valuetext', '95%');
    await slider.press('Escape');
    await expect(sound).toBeFocused();
    await expect(slider).toBeHidden();
    await page.reload();
    await expect(video).toHaveJSProperty('volume', 0.95);
    await seek.press('Tab');
    await expect(sound).toBeFocused();
    await expect(slider).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(slider).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(slider).toBeHidden();
  } finally {
    await context.close();
  }
});

test('chooses a speed above the current rate by hover or keyboard without moving the seek bar', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0]!;
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const player = page.locator('vacnet-live-player');
    const video = page.locator('video');
    const speed = player.getByRole('button', { name: /^Speed:/ });
    const menu = player.getByRole('menu', { name: 'Speed' });
    const seek = player.getByRole('slider', { name: 'Seek' });
    await expect(speed).toHaveText('1×');
    await expect(menu).toBeHidden();
    const before = await seek.boundingBox();
    await speed.hover();
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitemradio')).toHaveText([
      '0.1×', '0.5×', '1×', '2×', '4×',
    ]);
    await expect(menu.getByRole('menuitemradio', { checked: true })).toHaveText('1×');
    expect(await seek.boundingBox()).toEqual(before);
    const button = (await speed.boundingBox())!;
    const list = (await menu.boundingBox())!;
    expect(list.y + list.height).toBeLessThan(button.y);
    await page.mouse.move(button.x + button.width / 2, list.y + list.height / 2, { steps: 15 });
    await expect(menu).toBeVisible();
    await menu.getByRole('menuitemradio', { name: '0.1×' }).click();
    await expect(video).toHaveJSProperty('playbackRate', 0.1);
    await expect(speed).toHaveText('0.1×');
    await expect(menu).toBeHidden();
    await player.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeGreaterThan(0.03);
    await expect(video).toHaveJSProperty('playbackRate', 0.1);
    await page.reload();
    await expect(speed).toHaveText('0.1×');
    await speed.press('Enter');
    await expect(menu.getByRole('menuitemradio', { checked: true })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(video).toHaveJSProperty('playbackRate', 0.5);
    await expect(menu).toBeHidden();
    await expect(speed).toBeFocused();
    await speed.press('ArrowUp');
    await expect(menu.getByRole('menuitemradio', { checked: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(speed).toBeFocused();
    await expect(menu).toBeHidden();
  } finally {
    await context.close();
  }
});

test('keeps native playback controls usable while settings are pending', async () => {
  const context = await openNativeContext('en-US');
  try {
    await useLinearFixture(context, true);
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const release = await holdLiveReads(worker);
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    await expect.poll(() => worker.evaluate(() => (globalThis as StorageGate).liveReadBlocked)).toBe(true);
    const layout = page.locator('.review-layout');
    await expect(layout).toHaveAttribute('data-vacnet-review');
    await expect(layout).toHaveAttribute('data-vacnet-theme', 'linear');
    await expect(layout).toHaveAttribute('data-vacnet-light');
    await expect(page.locator('body')).toHaveCSS('color-scheme', 'light');
    await expect(page.locator('vacnet-live-player button')).toHaveCount(0);
    const gate = page.locator('.vjs-start-message');
    await gate.evaluate((element: HTMLElement) => { element.hidden = false; });
    const play = gate.getByRole('button', { name: 'Play' });
    await page.emulateMedia({ forcedColors: 'active' });
    const colors = await play.evaluate((element) => ({
      text: getComputedStyle(element).color,
      icon: getComputedStyle(element, '::after').backgroundColor,
    }));
    expect(colors.icon).toBe(colors.text);
    await play.click();
    await expect(page.locator('video')).toHaveJSProperty('paused', false);
    await page.getByRole('button', { name: 'Old playback controls' }).click({ timeout: 2500 });
    await expect(page.locator('body')).toHaveAttribute('data-native-controls-clicked', 'true');
    await release();
    await expect(layout).toHaveAttribute('data-vacnet-theme', 'linear');
    await expect(page.locator('vacnet-live-player').getByRole('button', { name: 'Pause' })).toBeEnabled();
  } finally {
    await context.close();
  }
});

test('tracks class and child changes to the native playback lock', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const play = page.locator('vacnet-live-player').getByRole('button', { name: 'Play', exact: true });
    const nativeControls = page.locator('.vjs-control-bar');
    const nativeButton = nativeControls.locator('button');
    await expect(play).toBeEnabled();

    await nativeButton.evaluate((button) => button.classList.add('vjs-play-locked'));
    await expect(play).toBeDisabled();
    await nativeButton.evaluate((button) => button.removeAttribute('class'));
    await expect(play).toBeEnabled();

    await nativeControls.evaluate((controls) => {
      controls.insertAdjacentHTML('beforeend', '<div data-fixture-lock><span class="vjs-play-locked"></span></div>');
    });
    await expect(play).toBeDisabled();
    await nativeControls.locator('[data-fixture-lock]').evaluate((lock) => lock.remove());
    await expect(play).toBeEnabled();
  } finally {
    await context.close();
  }
});

test('timeline can drag custom thumb with mouse', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const seek = page.locator('vacnet-live-player').getByRole('slider', { name: 'Seek' });
    const video = page.locator('video');
    await expect(video).toHaveJSProperty('duration', 8);
    await expect(seek).toBeEnabled();
    await seek.scrollIntoViewIfNeeded();
    await seek.press('Home');
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeLessThan(.1);
    const bounds = (await seek.boundingBox())!;
    const thumb = (await page.locator('vacnet-live-player').locator('[class*="thumb"]').boundingBox())!;

    await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * .75, bounds.y + bounds.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeGreaterThan(4);
  } finally {
    await context.close();
  }
});

test('timeline can scrub forward and backward with mouse', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const seek = page.locator('vacnet-live-player').getByRole('slider', { name: 'Seek' });
    const video = page.locator('video');
    await expect(video).toHaveJSProperty('duration', 8);
    await expect(seek).toBeEnabled();
    await seek.scrollIntoViewIfNeeded();
    const bounds = (await seek.boundingBox())!;

    await page.mouse.click(bounds.x + bounds.width * .75, bounds.y + bounds.height / 2);
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeGreaterThan(4);
    await page.mouse.click(bounds.x + bounds.width * .25, bounds.y + bounds.height / 2);
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeLessThan(4);
  } finally {
    await context.close();
  }
});

test('player shortcuts survive clicks on verdicts, speed and side panels but leave text entry alone', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0]!;
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const player = page.locator('vacnet-live-player');
    const video = page.locator('video');
    await expect(player.getByRole('slider', { name: 'Seek' })).toBeEnabled();
    await unlockFixtureAnswers(page);
    await page.locator('.verdictbuttons label:has(input[value=negative])').click();
    await page.keyboard.press('BracketRight');
    await expect(video).toHaveJSProperty('playbackRate', 2);
    await page.keyboard.press('BracketLeft');
    await expect(video).toHaveJSProperty('playbackRate', 1);
    await page.keyboard.press('m');
    await expect(video).toHaveJSProperty('muted', true);
    await page.keyboard.press('z');
    await expect(video).toHaveCSS('scale', '2');
    await page.keyboard.press('z');
    await expect(page.locator('input[value=negative]')).toBeChecked();
    await player.getByRole('button', { name: /^Speed:/ }).click();
    await expect(video).toHaveJSProperty('playbackRate', 2);
    await page.keyboard.press('k');
    await expect(video).toHaveJSProperty('paused', false);
    await page.keyboard.press('k');
    await expect(video).toHaveJSProperty('paused', true);
    await page.keyboard.press('f');
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await page.keyboard.press('f');
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);

    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Clip history', exact: true }).click();
    const panel = page.locator('vacnet-live-panel');
    const search = panel.getByRole('searchbox');
    await expect(search).toBeVisible();
    await page.keyboard.press('m');
    await expect(video).toHaveJSProperty('muted', false);
    await page.keyboard.press('r');
    await expect(video).toHaveJSProperty('paused', false);
    await page.keyboard.press('k');
    await expect(video).toHaveJSProperty('paused', true);
    await search.click();
    await page.keyboard.type('kjlmzref[');
    await expect(search).toHaveValue('kjlmzref[');
    await expect(video).toHaveJSProperty('paused', true);
    await expect(video).toHaveJSProperty('muted', false);
    await expect(video).toHaveJSProperty('playbackRate', 2);
  } finally { await context.close(); }
});

test('Space controls playback after clicking a verdict or speed without reactivating either', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0]!;
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const player = page.locator('vacnet-live-player');
    const video = page.locator('video');
    await expect(player.getByRole('slider', { name: 'Seek' })).toBeEnabled();
    await unlockFixtureAnswers(page);
    const answer = page.locator('input[name=cheating][value=positive]');
    await page.locator('.verdictbuttons label:has(input[value=positive])').click();
    await expect(answer).toBeChecked();
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', false);
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', true);
    await expect(answer).toBeChecked();
    await expect(page.locator('body')).not.toHaveAttribute('data-submitted');

    const speed = player.getByRole('button', { name: /^Speed:/ });
    await speed.click();
    await expect(video).toHaveJSProperty('playbackRate', 2);
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    await expect(video).toHaveJSProperty('paused', false);
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', true);
    await expect(video).toHaveJSProperty('playbackRate', 2);
    await expect(speed).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(speed).toBeFocused();
    await page.keyboard.press('Space');
    await expect(player.getByRole('menuitemradio', { checked: true })).toBeFocused();
    await expect(video).toHaveJSProperty('paused', true);
  } finally { await context.close(); }
});

test('Space pauses and resumes after seeking with the mouse without moving focus', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0]!;
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const player = page.locator('vacnet-live-player');
    const video = page.locator('video');
    const seek = player.getByRole('slider', { name: 'Seek' });
    await expect(seek).toBeEnabled();
    await player.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(video).toHaveJSProperty('paused', false);
    await seek.click();
    await expect(seek).toBeFocused();
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', true, { timeout: 1500 });
    await expect(seek).toBeFocused();
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', false);
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Clip history', exact: true }).click();
    // Moving to the panel hides the playing video's controls until the pointer returns.
    await video.hover();
    await seek.click();
    await expect(seek).toBeFocused();
    await expect(video).toHaveJSProperty('paused', false);
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', true, { timeout: 1500 });
    const search = page.locator('vacnet-live-panel').getByRole('searchbox');
    await search.fill('123');
    await search.press('Space');
    await expect(search).toHaveValue('123 ');
    await expect(video).toHaveJSProperty('paused', true);
  } finally { await context.close(); }
});

test('horizontal arrows seek by playback state after clicking player, verdict and panel controls', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0]!;
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const player = page.locator('vacnet-live-player');
    const video = page.locator('video');
    const time = () => video.evaluate((clip: HTMLVideoElement) => clip.currentTime);
    const seek = player.getByRole('slider', { name: 'Seek' });
    await expect(seek).toBeEnabled();
    await player.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(video).toHaveJSProperty('paused', false);
    await page.keyboard.press('ArrowRight');
    await expect.poll(time).toBeGreaterThanOrEqual(5);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(time).toBeLessThan(2);
    await player.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(video).toHaveJSProperty('paused', true);
    const pausedAt = await time();
    await page.keyboard.press('ArrowRight');
    await expect.poll(time).toBeCloseTo(pausedAt + 1 / 60, 4);
    await seek.press('ArrowLeft');
    await expect.poll(time).toBeCloseTo(pausedAt, 4);
    await unlockFixtureAnswers(page);
    const answer = page.locator('input[name=cheating][value=positive]');
    await answer.press('Space');
    await page.keyboard.press('ArrowRight');
    await expect.poll(time).toBeCloseTo(pausedAt + 1 / 60, 4);
    await expect(answer).toBeChecked();
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Clip history', exact: true }).click();
    const search = page.locator('vacnet-live-panel').getByRole('searchbox');
    await expect(search).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect.poll(time).toBeCloseTo(pausedAt, 4);
    await search.fill('123');
    await search.press('ArrowLeft');
    await expect(search).toHaveJSProperty('selectionStart', 2);
    expect(await time()).toBeCloseTo(pausedAt, 4);
    await expect(video).toHaveJSProperty('paused', true);
  } finally { await context.close(); }
});

test('manual seeks stay outside the portal loop in both directions', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips?loop');
    const video = page.locator('video');
    const time = () => video.evaluate((clip: HTMLVideoElement) => clip.currentTime);
    const seek = page.locator('vacnet-live-player').getByRole('slider', { name: 'Seek' });
    await expect(seek).toBeEnabled();
    await expect.poll(time).toBeCloseTo(3);
    // The first timer seek can precede the player's timeupdate. Home on a slider still at zero emits no input.
    await expect(seek).toHaveValue('3');
    const waitForLoop = (ticks = 3) => page.evaluate(async count => {
      for (let i = 0; i < count; i++) {
        await new Promise(resolve => document.addEventListener('fixture:tick', resolve, { once: true }));
      }
    }, ticks);
    await seek.press('Home');
    await waitForLoop(7); // Also outlast the delayed 500 ms startup seek.
    expect(await time()).toBeCloseTo(0);
    const bounds = (await seek.boundingBox())!;
    await page.mouse.click(bounds.x + bounds.width * .8, bounds.y + bounds.height / 2);
    await waitForLoop();
    expect(await time()).toBeGreaterThan(6);
    await expect(video).toHaveJSProperty('paused', true);
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('j');
    await waitForLoop();
    expect(await time()).toBeLessThan(2);
    await page.keyboard.press('l');
    await waitForLoop();
    expect(await time()).toBeGreaterThan(6);
    await page.keyboard.press('k');
    await expect.poll(time).toBeGreaterThan(6.7);
    await page.keyboard.press('j');
    await waitForLoop();
    expect(await time()).toBeLessThan(3);
    await expect(video).toHaveJSProperty('paused', false);
  } finally {
    await context.close();
  }
});

test('overrides Valve furthest-watched seeking clamp', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const seek = page.locator('vacnet-live-player').getByRole('slider', { name: 'Seek' });
    const video = page.locator('video');
    await expect(video).toHaveJSProperty('duration', 8);
    await seek.scrollIntoViewIfNeeded();
    await video.evaluate((clip: HTMLVideoElement) => {
      const furthestWatched = 0;
      clip.addEventListener('seeking', () => {
        if (clip.currentTime > furthestWatched) clip.currentTime = furthestWatched;
      });
    });

    await seek.press('End');
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeGreaterThanOrEqual(7.8);
  } finally {
    await context.close();
  }
});

test('overrides Valve progress-frozen seek guard', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const seek = page.locator('vacnet-live-player').getByRole('slider', { name: 'Seek' });
    const video = page.locator('video');
    await expect(video).toHaveJSProperty('duration', 8);
    await seek.scrollIntoViewIfNeeded();
    await video.evaluate((clip: HTMLVideoElement) => {
      const furthestWatched = 4;
      const progressFrozen = true;
      clip.addEventListener('timeupdate', () => {
        if (clip.seeking) return;
        if (progressFrozen && clip.currentTime > furthestWatched) {
          clip.pause();
          clip.currentTime = furthestWatched;
        }
      });
    });

    await seek.press('End');
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeGreaterThanOrEqual(7.8);
    await page.waitForTimeout(300);
    expect(await video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeGreaterThanOrEqual(7.8);
  } finally {
    await context.close();
  }
});

test('slides the selected verdict button in both directions without moving the answers', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    for (const format of ['modern', 'legacy']) {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.goto('https://www.counter-strike.net/vacnet/clips?format=' + format);
      const row = page.locator('[data-vacnet-review] .verdictbuttons').first();
      await expect(row).toBeVisible();
      await unlockFixtureAnswers(page);
      const answers = row.locator(':scope > :is(label, .verdictbutton)');
      await expect(answers).toHaveCount(3);
      for (const index of [0, 2, 1]) {
        await answers.nth(index).click();
        await expect.poll(() => row.evaluate((node, target) => {
          const style = getComputedStyle(node, '::before');
          const origin = node.firstElementChild!.getBoundingClientRect();
          const rect = node.children[target]!.getBoundingClientRect();
          return Math.max(
            Math.abs(parseFloat(style.left) - (rect.left - origin.left)),
            Math.abs(parseFloat(style.width) - rect.width),
            Math.abs(parseFloat(style.height) - rect.height),
          );
        }, index)).toBeLessThan(0.5);
      }
      expect(await row.evaluate(node => getComputedStyle(node, '::after').content)).toBe('none');
      expect(await row.evaluate(node => getComputedStyle(node, '::before').transitionProperty)).toContain('left');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      expect(await row.evaluate(node => getComputedStyle(node, '::before').transitionDuration)).toBe('0s');
    }
  } finally {
    await context.close();
  }
});

test('Valve confirming locks do not block verdict choice changes', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const verdict = page.locator('.verdict-column');
    const positive = page.locator('input[name=cheating][value=positive]');
    const negative = page.locator('input[name=cheating][value=negative]');
    await unlockFixtureAnswers(page);
    await expect(positive).toBeEnabled();

    await positive.locator('xpath=..').click({ timeout: 5_000 });
    await expect(positive).toBeChecked();
    await verdict.evaluate((element) => element.classList.add('confirming'));
    await negative.locator('xpath=..').click({ timeout: 5_000 });
    await expect(negative).toBeChecked();
    await expect(positive).not.toBeChecked();
  } finally {
    await context.close();
  }
});

test('Valve startup, verdict and watch locks do not block seeking', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const seek = page.locator('vacnet-live-player').getByRole('slider', { name: 'Seek' });
    const video = page.locator('video');
    await expect(video).toHaveJSProperty('duration', 8);
    await seek.scrollIntoViewIfNeeded();

    await page.locator('.vjs-start-message').evaluate((element: HTMLElement) => { element.hidden = false; });
    await page.locator('.vjs-control-bar').evaluate((controls) => {
      controls.classList.add('vjs-play-locked');
      const watched = document.createElement('span');
      watched.className = 'vjs-watched-progress';
      watched.style.width = '0%';
      controls.append(watched);
    });
    await page.locator('body').evaluate(() => {
      const overlay = document.createElement('div');
      overlay.className = 'modaloverlay';
      overlay.style.cssText = 'position:fixed;inset:0;opacity:1;visibility:visible;background:#000';
      document.body.append(overlay);
    });
    await expect(seek).toBeEnabled();
    await seek.press('End');
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeGreaterThanOrEqual(7.8);
    await seek.press('Home');
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeLessThanOrEqual(.2);
  } finally {
    await context.close();
  }
});

test('allows forward seeking and speed cycling while native verdict locks remain in effect', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const player = page.locator('vacnet-live-player');
    const seek = player.getByRole('slider', { name: 'Seek' });
    const video = page.locator('video');
    await expect(video).toHaveJSProperty('duration', 8);
    await expect(seek).toBeEnabled();
    await page.locator('.vjs-control-bar').evaluate((controls) => {
      controls.insertAdjacentHTML('beforeend', '<span class="vjs-watched-progress" style="width: 0%"></span>');
    });

    await expect(seek).toHaveValue('0');

    // Forward seeking via keyboard shortcut L (+5s) and seekbar End works even when watched progress is 0%.
    await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus({ preventScroll: true }); });
    await page.keyboard.press('l');
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeGreaterThanOrEqual(4.8);
    await seek.press('End');
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeGreaterThanOrEqual(7.8);
    await page.evaluate(() => { document.body.focus({ preventScroll: true }); });
    await page.keyboard.press('j');
    await expect.poll(() => video.evaluate((clip: HTMLVideoElement) => clip.currentTime)).toBeLessThanOrEqual(3.5);

    // All answers stay available from load, so a reviewer can seek back and change the verdict.
    await expect(page.locator('input[name=cheating][value=skip]')).toBeEnabled();
    await expect(page.locator('input[name=cheating][value=negative]')).toBeEnabled();

    // Quick speed button cycles through preset rates cleanly.
    for (const [current, next] of [[1, 2], [2, 4], [4, 0.1], [0.1, 0.5], [0.5, 1]] as const) {
      await player.getByRole('button', { name: `Speed: ${current}×` }).click();
      await expect(video).toHaveJSProperty('playbackRate', next);
    }
  } finally {
    await context.close();
  }
});

test('supports Enter direct confirm, instantSubmit opt-in, and sandboxed review-slot plugins with settings', async () => {
  const context = await openNativeContext('en-US');
  try {
    await interceptNativeReview(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    await expect(page.locator('video')).toHaveJSProperty('duration', 8);

    // The local video can finish loading before the extension mounts its shortcuts.
    await expect(page.locator('vacnet-live-toolbar').getByRole('button', { name: 'Presets' })).toBeEnabled();
    // Unlock answers, choose Unclear, confirm directly with a single Enter press.
    await unlockFixtureAnswers(page);
    await page.locator('input[name=cheating][value=skip]').press('Space');
    await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus({ preventScroll: true }); });
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveAttribute('data-submitted', 'skip');

    // Preset with opt-in instantSubmit confirms immediately on click when unlocked.
    await page.evaluate(() => { delete document.body.dataset.submitted; });
    await page.locator('vacnet-live-toolbar').getByRole('button', { name: 'Presets', exact: true }).click();
    const presetsCard = page.getByRole('region', { name: 'Presets', exact: true });
    await presetsCard.getByRole('button', { name: 'Create preset' }).click();
    const modal = page.locator('vacnet-live-overlay').getByRole('dialog', { name: 'Create preset' });
    await modal.getByRole('textbox', { name: 'Name' }).fill('Instant Clean');
    await modal.getByRole('radio', { name: 'Not cheating' }).check();
    await modal.getByRole('checkbox', { name: /Submit immediately/ }).check();
    await modal.getByRole('button', { name: 'Save', exact: true }).click();
    await presetsCard.getByRole('button', { name: 'Instant Clean', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-submitted', 'negative');

    // Sandbox plugin isolation, async initialization, current clip replay and card actions.
    const footer = page.locator('vacnet-live-tools');
    const right = page.locator('vacnet-live-panel');
    await footer.getByRole('button', { name: 'Plugins', exact: true }).click();
    await right.getByRole('button', { name: 'New plugin' }).click();
    await right.getByRole('textbox', { name: 'Identifier' }).fill('review-assistant');
    await right.getByRole('textbox', { name: 'Name' }).fill('Review Assistant');
    await right.getByRole('textbox', { name: 'Plugin code (JavaScript)' }).fill(`
      document.body.dataset.executed = 'sandbox-only';
      // A data URL exercises the sandbox's network policy entirely offline.
      const blocked = new Promise(resolve => document.addEventListener('securitypolicyviolation', event => {
        if (event.effectiveDirective === 'connect-src') resolve(true);
      }));
      await fetch('data:text/plain,fixture').then(() => { throw Error('Missing connect-src policy'); }, () => blocked);
      await vacnet.settings.define([
        { key: 'threshold', type: 'number', label: 'Threshold', default: 75, min: 0, max: 100 },
      ]);
      function render(note) {
        vacnet.ui.setCard({
          slot: 'review',
          title: 'Assistant Card',
          text: note,
          bars: [{ label: 'Confidence', value: 0.8 }],
          actions: [{ key: 'ping', label: 'Run check' }],
        });
      }
      render('Waiting for current clip');
      vacnet.on('clip-loaded', ({ clip }) => render('Ready for clip ' + clip.taskId));
      vacnet.on('card-action', (ev) => {
        if (ev.key === 'ping') render('Checked');
      });
    `);
    await right.getByRole('button', { name: 'Save and apply' }).click();
    await expect(right.getByText('Review Assistant')).toBeVisible();
    await expect(right.getByText('Running', { exact: true })).toBeVisible();
    await expect(right.getByText('Plugin settings')).toBeVisible();
    await expect(right.getByRole('spinbutton', { name: 'Threshold' })).toHaveValue('75');
    await expect(page.locator('body')).not.toHaveAttribute('data-executed', /.+/);

    await right.getByRole('button', { name: 'Close panel' }).click();
    const reviewCards = page.locator('vacnet-live-review-cards');
    await expect(reviewCards.getByRole('region', { name: 'Assistant Card' })).toBeVisible();
    await expect(reviewCards.getByText('Ready for clip 12345')).toBeVisible();
    await reviewCards.getByRole('button', { name: 'Run check' }).click();
    await expect(reviewCards.getByText('Checked')).toBeVisible();
    for (const width of [2553, 800]) {
      await page.setViewportSize({ width, height: 1268 });
      const verdict = (await page.locator('.verdict-column').boundingBox())!;
      const cards = (await page.locator('.verdict-column + vacnet-live-review-cards').boundingBox())!;
      expect(cards.y).toBeGreaterThan(verdict.y + verdict.height);
      expect(cards.x).toBeCloseTo(verdict.x, 0);
      expect(cards.width).toBeCloseTo(verdict.width, 0);
    }
  } finally {
    await context.close();
  }
});

test('localizes live review interface into Spanish, German, Brazilian Portuguese, and Simplified Chinese', async () => {
  test.slow(); // Four independent browser launches.
  const cases = [
    { locale: 'es-ES', heading: 'Tu veredicto', footerFirst: 'Métricas de desarrollador' },
    { locale: 'de-DE', heading: 'Dein Urteil', footerFirst: 'Entwicklermetriken' },
    { locale: 'pt-BR', heading: 'Seu veredito', footerFirst: 'Métricas de desenvolvedor' },
    { locale: 'zh-CN', heading: '您的裁决', footerFirst: '开发者指标' },
  ] as const;
  for (const entry of cases) {
    const context = await openNativeContext(entry.locale);
    try {
      await interceptNativeReview(context);
      const page = context.pages()[0] ?? await context.newPage();
      await page.goto('https://www.counter-strike.net/vacnet/clips');
      await expect(page.getByRole('heading', { name: entry.heading })).toBeVisible();
      await expect(page.locator('vacnet-live-tools').getByRole('button', { name: entry.footerFirst })).toBeVisible();
    } finally {
      await context.close();
    }
  }
});
