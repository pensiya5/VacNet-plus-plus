import { chromium, expect, test, type BrowserContext } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { dismissFirstRunWelcome, useLinearFixture, verdictFill } from './extensionHelpers';

type StorageWorker = typeof globalThis & {
  chrome: { storage: { local: { get(key: string): Promise<Record<string, unknown>>; set(values: Record<string, unknown>): Promise<void> } } };
};

async function openFreshContext(locale = 'en-US', hasTouch = false) {
  const extension = resolve('.output/chrome-mv3');
  return chromium.launchPersistentContext('', {
    channel: 'chromium',
    locale,
    hasTouch,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
}

async function interceptPortal(context: BrowserContext) {
  const [welcomeHtml, inviteHtml, reviewHtml, clip] = await Promise.all([
    readFile('tests/fixtures/portal-welcome.html', 'utf8'),
    readFile('tests/fixtures/portal-invite.html', 'utf8'),
    readFile('tests/fixtures/portal-native.html', 'utf8'),
    readFile('tests/fixtures/demo-review.webm'),
  ]);
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === 'chrome-extension:') return route.continue();
    if (url.origin !== 'https://www.counter-strike.net' || route.request().method() !== 'GET') return route.abort();
    if (url.pathname === '/vacnet' || url.pathname === '/vacnet/') {
      return route.fulfill({ contentType: 'text/html', body: welcomeHtml });
    }
    if (url.pathname === '/vacnet/createinvite') {
      return route.fulfill({ contentType: 'text/html', body: inviteHtml });
    }
    if (url.pathname === '/vacnet/clips') {
      return route.fulfill({ contentType: 'text/html', body: reviewHtml });
    }
    if (url.pathname === '/vacnet/test-clip.webm') {
      return route.fulfill({ status: 200, contentType: 'video/webm', body: clip });
    }
    return route.abort();
  });
}

test('fits the review tools into the original header and footer and uses one Video.js player bar', async () => {
  const context = await openFreshContext('ru-RU');
  try {
    await dismissFirstRunWelcome(context);
    await interceptPortal(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.setViewportSize({ width: 2560, height: 1260 });
    await page.goto('https://www.counter-strike.net/vacnet/clips');

    const review = page.locator('.review-layout');
    const verdict = review.locator('.verdict-column');
    const positive = page.locator('input[name=cheating][value=positive]');
    const unclear = page.locator('input[name=cheating][value=skip]');
    const footer = page.locator('vacnet-live-tools');
    const openThemes = footer.getByRole('button', { name: 'Темы', exact: true });
    const player = page.locator('vacnet-live-player');
    const toolbar = page.locator('.PageHeader > vacnet-live-toolbar');
    const video = page.locator('video');
    const nativeBar = page.locator('.vjs-control-bar');
    const right = page.locator('vacnet-live-panel');
    await page.locator('.video-js').evaluate((element) => {
      const progress = document.createElement('input');
      progress.type = 'range';
      progress.className = 'vjs-progress-control';
      const bigPlay = document.createElement('button');
      bigPlay.className = 'vjs-big-play-button';
      bigPlay.textContent = 'Portal play';
      element.append(progress, bigPlay);
    });
    const nativeProgress = page.locator('.vjs-progress-control');
    await expect(review).toHaveCSS('display', 'flex');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(17, 20, 26)');
    await expect(verdict).toHaveCSS('background-color', 'rgb(25, 30, 38)');
    await expect(page.locator('.verdict-desc')).toContainText('игрок использует читы без обоснованных сомнений');
    await expect(page.locator('#detailsModalContent')).toContainText('ID клипа');
    await expect(verdict.locator('.verdictbuttons label')).toHaveText(['Читер', 'Неясно', 'Не читер']);
    await expect(page.locator('.verdict-lock-hint')).toBeHidden();
    await expect(positive).toBeEnabled();
    await expect(unclear).toBeEnabled();
    await expect(video).toHaveJSProperty('controls', false);
    await expect(nativeBar).toBeHidden();
    await expect(nativeProgress).toBeHidden();
    await expect(page.locator('.vjs-big-play-button')).toBeHidden();
    await expect(page.locator('.videocontainer > vacnet-live-player')).toHaveCount(1);
    await expect(player.getByRole('slider', { name: 'Шкала времени' })).toBeVisible();
    await expect(player.getByRole('button', { name: 'Воспроизвести', exact: true })).toBeVisible();
    await expect(toolbar.locator('nav button')).toHaveCount(7);
    await expect(page.locator('.PageHeader')).toHaveAttribute('data-vacnet-toolbar-centered', '');
    const github = page.locator('.PageHeader .vacnet-source-link svg');
    await expect(github).toHaveCSS('color', 'rgb(184, 194, 203)');
    await github.hover();
    await expect(github).toHaveCSS('color', 'rgb(238, 242, 246)');
    const headerBox = (await page.locator('.PageHeader').boundingBox())!;
    const navBox = (await toolbar.locator('nav').boundingBox())!;
    expect(navBox.y - headerBox.y).toBeGreaterThanOrEqual(4);
    expect(headerBox.y + headerBox.height - navBox.y - navBox.height).toBeGreaterThanOrEqual(4);
    expect(Math.abs(navBox.x + navBox.width / 2 - (headerBox.x + headerBox.width / 2))).toBeLessThan(2);
    expect(Math.abs(navBox.y + navBox.height / 2 - (headerBox.y + headerBox.height / 2))).toBeLessThan(2);
    await expect(page.locator('.footer-buttons > vacnet-live-tools')).toHaveCount(1);
    await expect(footer.locator('nav button')).toHaveCount(5);
    const updates = footer.getByRole('button', { name: 'Обновления', exact: true });
    const nativeLink = (await page.getByRole('link', { name: 'Отправить отзыв' }).boundingBox())!;
    const updatesBox = (await updates.boundingBox())!;
    expect(Math.abs(nativeLink.y + nativeLink.height / 2 - (updatesBox.y + updatesBox.height / 2))).toBeLessThan(2);
    await updates.click();
    await expect(footer.getByRole('dialog', { name: 'Обновления', exact: true })).toBeVisible();
    await expect(page.locator('vacnet-live-updates button')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(updates).toBeFocused();
    const startMessage = page.locator('.vjs-start-message');
    await startMessage.evaluate((message: HTMLElement) => { message.hidden = false; });
    await expect(startMessage.locator('button')).toBeHidden();
    await player.getByRole('button', { name: 'Воспроизвести', exact: true }).click();
    await expect(startMessage).toBeHidden();
    await expect(video).toHaveJSProperty('paused', false);
    await expect(positive).toBeEnabled();
    await video.click({ position: { x: 50, y: 50 } });
    await expect(video).toHaveJSProperty('paused', true);

    await player.getByRole('button', { name: 'На весь экран', exact: true }).click();
    await expect(page.locator(':fullscreen > vacnet-live-player')).toBeVisible();
    await expect(page.locator('[data-vacnet-snow]')).toBeHidden();
    await player.getByRole('button', { name: 'Выйти из полноэкранного режима', exact: true }).click();
    await expect(page.locator(':fullscreen')).toHaveCount(0);
    await expect(page.locator('[data-vacnet-snow]')).toBeVisible();

    await video.evaluate((element: HTMLVideoElement) => { element.src = '/vacnet/missing-clip.webm'; });
    await expect(player.getByRole('slider', { name: 'Шкала времени' })).toHaveCount(0);
    await expect(video).toHaveJSProperty('controls', true);
    await expect(nativeBar).toBeVisible();
    await expect(nativeProgress).toBeVisible();
    await expect(page.locator('.vjs-big-play-button')).toBeVisible();
    await nativeBar.getByRole('button').click();
    await expect(page.locator('body')).toHaveAttribute('data-native-controls-clicked', 'true');
    await video.evaluate((element: HTMLVideoElement) => { element.src = '/vacnet/test-clip.webm'; });
    await expect(video).toHaveJSProperty('duration', 8);
    await expect(player.getByRole('slider', { name: 'Шкала времени' })).toBeVisible();
    await expect(nativeBar).toBeHidden();

    await openThemes.click();
    const originals = right.getByRole('dialog', { name: 'Темы', exact: true });
    await expect(verdict.locator('vacnet-live-panel')).toHaveCount(1);
    await expect(originals.getByRole('button', { name: /Оригинальный VACNet/ })).toHaveAttribute('aria-pressed', 'true');
    await originals.getByRole('button', { name: /Linear/ }).click();
    await expect(review).toHaveAttribute('data-vacnet-theme', 'linear');
    await expect(page.locator('vacnet-live-player')).toHaveCount(1);
    await expect(positive).toBeEnabled();

    await originals.getByRole('button', { name: /Оригинальный VACNet/ }).click();
    await expect(review).toHaveAttribute('data-vacnet-theme', 'native');
    await expect(verdict.locator('vacnet-live-panel')).toHaveCount(1);
    await expect(review).toHaveCSS('display', 'flex');
    await originals.getByRole('button', { name: 'Закрыть панель' }).click();
    await expect(verdict.getByRole('heading', { name: 'Ваш вердикт', exact: true })).toHaveCount(1);
    await expect(verdict.getByRole('region', { name: 'Детали клипа' })).toBeVisible();
    await expect(player.getByRole('button', { name: 'Воспроизвести', exact: true })).toBeVisible();
    await expect(positive).toBeEnabled();
    await expect(unclear).toBeEnabled();
    await expect(video).toHaveJSProperty('controls', false);
    await expect(nativeBar).toBeHidden();
    await expect(toolbar).toBeVisible();
    await expect(page.locator('.verdict-lock-hint')).toBeHidden();
    await expect(page.locator('.verdict-desc')).toContainText('без обоснованных сомнений');
    await page.reload();
    await expect(openThemes).toBeVisible();
    await expect(review).toHaveCSS('display', 'flex');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('.PageHeader')).not.toHaveAttribute('data-vacnet-toolbar-centered');
    await expect(toolbar.locator('nav')).toBeVisible();
    await expect(openThemes).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
    await positive.press('Space');
    await page.locator('#submitVerdictButton').click();
    await footer.getByRole('button', { name: 'Журнал клипов', exact: true }).click();
    await expect(verdict.locator('vacnet-live-panel').getByRole('listitem')).toContainText('12345');

    await page.goto('https://www.counter-strike.net/vacnet');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(10, 10, 11)');
    await expect(page.getByRole('link', { name: 'Войти', exact: true })).toBeVisible();
    await expect(page.locator('.intro-text-p')).toContainText('Если вы получили приглашение');
    await page.goto('https://www.counter-strike.net/vacnet/createinvite');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(10, 10, 11)');
    await expect(page.getByRole('button', { name: 'Скопировать ссылку-приглашение' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Скрыть никнейм' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Готово', exact: true })).toBeVisible();
    await expect(page.locator('.invite-link-p')).toContainText('SYNTHETIC-INVITE-0001');
  } finally {
    await context.close();
  }
});

test('fits Full HD review and footer without scrolling with and without browser chrome', async () => {
  const context = await openFreshContext('ru-RU');
  try {
    await dismissFirstRunWelcome(context);
    await interceptPortal(context);
    const page = context.pages()[0] ?? await context.newPage();
    for (const format of ['legacy', 'modern']) {
      await page.goto(`https://www.counter-strike.net/vacnet/clips?format=${format}`);
      const layout = page.locator('[data-vacnet-review]');
      await expect(layout.locator('.vacnet-reviewed-total')).toBeVisible();
      await page.evaluate(() => {
        document.dispatchEvent(new Event('fixture:watched'));
        document.querySelectorAll<HTMLInputElement>('input[value=skip]').forEach(input => input.click());
      });
      await expect(page.locator('#submitVerdictButton')).toBeVisible();
      const presets = page.locator('vacnet-live-toolbar').getByRole('button', { name: 'Пресеты', exact: true });
      for (const enabled of [false, true]) {
        if (await layout.evaluate(node => node.hasAttribute('data-vacnet-presets-on')) !== enabled) await presets.click();
        await expect.poll(() => layout.evaluate(node => node.hasAttribute('data-vacnet-presets-on'))).toBe(enabled);
        for (const height of [1080, 1001, 960, 930, 900, 880]) {
          await page.setViewportSize({ width: 1920, height });
          await expect.poll(() => page.locator('.verdict-column').evaluate(panel => [
            document.documentElement.scrollHeight - innerHeight,
            document.documentElement.scrollWidth - innerWidth,
            panel.scrollHeight - panel.clientHeight,
          ]), { message: `${format}, presets=${enabled}, 1920x${height}` }).toEqual([0, 0, 0]);
          await expect(page.locator('.footer-container')).toBeInViewport({ ratio: 1 });
          await expect(layout.locator('.vacnet-reviewed-total')).toBeInViewport({ ratio: 1 });
        }
      }
    }
  } finally {
    await context.close();
  }
});

test('keeps the original footer consistent and the four-category choices aligned across screen sizes', async () => {
  const context = await openFreshContext('ru-RU');
  try {
    await dismissFirstRunWelcome(context);
    await interceptPortal(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips?format=legacy');

    const footer = page.locator('.footer-buttons');
    const feedback = footer.getByRole('link', { name: 'Отправить отзыв' });
    const report = footer.getByRole('link', { name: 'Сообщить о проблеме с роликом' });
    const history = footer.getByRole('button', { name: 'Журнал клипов' });
    const updates = footer.getByRole('button', { name: 'Обновления' });
    await expect(updates.locator('svg')).toHaveCSS('width', '18px');
    await expect(updates).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(updates).toHaveCSS('border-width', '0px');
    await updates.hover();
    await expect(updates).toHaveCSS('color', 'rgb(131, 216, 244)');
    for (const control of [feedback, report, history]) {
      await expect(control).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(control).toHaveCSS('border-width', '0px');
      await expect(control).toHaveCSS('min-height', '32px');
      await control.hover();
      await expect(control).toHaveCSS('color', 'rgb(131, 216, 244)');
    }
    await history.click();
    await page.mouse.move(0, 0);
    await expect(history).toHaveAttribute('aria-expanded', 'true');
    await expect(history).toHaveCSS('color', 'rgb(131, 216, 244)');
    await page.keyboard.press('Escape');

    const verdict = page.locator('.verdict-column');
    await expect(verdict.getByRole('heading', { name: 'Ваш вердикт', exact: true })).toBeVisible();
    await expect(verdict.getByText(
      'Оцените запись игры и определите наличие стороннего ПО, скриптов или автоматизации у подозреваемого.',
      { exact: true },
    )).toBeVisible();
    const details = verdict.getByRole('region', { name: 'Детали клипа' });
    await expect(details.getByText('ID клипа', { exact: true })).toBeVisible();
    await expect(details.getByText('12345', { exact: true })).toBeVisible();
    await expect(details.getByText('0.000 → 8.000', { exact: true })).toBeVisible();
    await page.locator('#detailsModalContent tr').filter({ hasText: 'ID клипа' }).locator('td').nth(1)
      .evaluate((cell) => { cell.textContent = '12346'; });
    await expect(details.getByText('12346', { exact: true })).toBeVisible();
    await expect(verdict.locator('.task-title')).toHaveText('Посмотрите клип со звуком.');
    await expect(verdict.locator('.panel-clipcount')).toHaveText('12 клипов проверено');
    await expect(verdict.locator('.panel-clipcount')).toBeHidden();
    const account = page.locator('.PageHeader .right p');
    await account.evaluate(element => {
      element.insertAdjacentHTML('afterbegin', '<span class="ClipCount"><b>клипов проверено</b> 2320</span>');
    });
    await expect(account.locator('.ClipCount')).toBeHidden();
    const counter = verdict.locator('.vacnet-reviewed-total');
    await expect(counter).toHaveText('Проверено клипов: 2320');
    await expect(counter).toBeVisible();
    await expect(counter).toHaveCSS('font-weight', '700');
    await expect(counter).toHaveCSS('text-align', 'center');
    await account.locator('.ClipCount').evaluate(node => node.remove());
    await expect(counter).toHaveText('Проверено клипов: 12');
    await expect(account).toHaveCSS('color', 'rgb(238, 242, 246)');
    await expect(verdict.locator('.task-guidelines')).toBeHidden();
    for (const subtitle of await verdict.locator('.verdict-desc').all()) await expect(subtitle).toBeHidden();
    const aim = verdict.getByRole('group', { name: 'Помощь в прицеливании' });
    await expect(aim.getByRole('radio', { name: 'Помощь с прицелом', exact: true })).toBeEnabled();
    await expect(aim.getByRole('radio', { name: 'Без помощи с прицелом', exact: true })).toBeEnabled();
    for (const name of ['Воллхак', 'Автораспрыжка', 'Бот']) {
      await expect(verdict.getByRole('radio', { name, exact: true })).toBeVisible();
    }

    await page.locator('#submitVerdictButton').evaluate((button) => { button.textContent = 'Продолжить'; });
    await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
    const positives = verdict.locator('.verdictbutton:has(input[value="positive"])');
    const negatives = verdict.locator('.verdictbutton:has(input[value="negative"])');
    await expect(positives.first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(negatives.last()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await positives.first().hover();
    await expect(positives.first()).toHaveCSS('color', 'rgb(238, 242, 246)');
    await positives.first().click();
    await negatives.last().click();
    await expect.poll(() => verdictFill(positives.first())).toBe('rgb(156, 48, 60)');
    await expect.poll(() => verdictFill(negatives.last())).toBe('rgb(32, 115, 75)');
    await page.mouse.move(0, 0);
    for (const choice of await verdict.getByRole('radio', { name: 'Неясно', exact: true }).all()) {
      await choice.press('Space');
      await expect(choice).toBeChecked();
    }
    await expect(verdict.getByRole('button', { name: 'Далее', exact: true })).toBeEnabled();
    const selected = verdict.locator('.verdictbutton:has(input:checked)');
    await expect(selected).toHaveCount(4);
    for (let i = 0; i < 4; i++) {
      await expect(positives.nth(i)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(negatives.nth(i)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    await expect.poll(() => verdictFill(selected.first())).toBe('rgb(53, 75, 86)');
    await expect(selected.first().locator('label')).toHaveCSS('font-weight', '500');
    await expect(selected.first().locator('label')).toHaveCSS('text-shadow', 'none');
    await expect(selected.last()).toHaveCSS('outline-style', 'solid');

    for (const width of [2560, 1440, 1280, 390, 320]) {
      await page.setViewportSize({ width, height: width === 2560 ? 1268 : 900 });
      const videoBox = (await page.locator('.videocontainer').boundingBox())!;
      const verdictBox = (await verdict.boundingBox())!;
      if (width > 960) {
        expect(verdictBox.x).toBeGreaterThan(videoBox.x + videoBox.width);
      } else {
        expect(verdictBox.y).toBeGreaterThan(videoBox.y + videoBox.height);
        expect(verdictBox.width).toBeCloseTo(videoBox.width, 0);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const updateBox = (await updates.boundingBox())!;
      expect(updateBox.x).toBeGreaterThanOrEqual(8);
      expect(updateBox.x).toBeCloseTo(videoBox.x, 1);
      expect((await page.locator('.PageHeader > :first-child').boundingBox())!.x).toBeCloseTo(videoBox.x, 1);
      expect(updateBox.height).toBe(44);
      expect(updateBox.width).toBe(44);
      await expect(updates).toHaveText('');
      await expect(updates.locator('svg')).toBeVisible();
      expect(updateBox.x + updateBox.width).toBeLessThan((await feedback.boundingBox())!.x);
      const instruction = (await verdict.locator('.task-title').boundingBox())!;
      const firstRow = (await verdict.locator('.verdictbuttons').first().boundingBox())!;
      const lastRow = (await verdict.locator('.verdictbuttons').last().boundingBox())!;
      const next = (await verdict.locator('#submitVerdictButton').boundingBox())!;
      const detailsBox = (await details.boundingBox())!;
      const counterBox = (await counter.boundingBox())!;
      expect(counterBox.x + counterBox.width / 2).toBeCloseTo(verdictBox.x + verdictBox.width / 2, 0);
      for (const gap of [
        firstRow.y - instruction.y - instruction.height,
        next.y - lastRow.y - lastRow.height,
        detailsBox.y - next.y - next.height,
        counterBox.y - detailsBox.y - detailsBox.height,
        verdictBox.y + verdictBox.height - counterBox.y - counterBox.height,
      ]) {
        expect(gap).toBeGreaterThanOrEqual(12);
        expect(gap).toBeLessThanOrEqual(25);
      }
      const id = details.locator('[data-field="videoId"]');
      await expect(id).toBeVisible();
      expect(await id.evaluate((cell) => cell.clientHeight / parseFloat(getComputedStyle(cell).lineHeight))).toBeLessThan(1.1);
      await updates.click();
      const popover = footer.getByRole('dialog', { name: 'Обновления' });
      await expect(popover).toBeVisible();
      const popoverBox = (await popover.boundingBox())!;
      expect(popoverBox.x).toBeGreaterThanOrEqual(0);
      expect(popoverBox.x + popoverBox.width).toBeLessThanOrEqual(width);
      await page.keyboard.press('Escape');
      const centers = await selected.evaluateAll((items) => items.map((item) => {
        const { x, width } = item.getBoundingClientRect();
        return x + width / 2;
      }));
      for (const center of centers) expect(center).toBeCloseTo(verdictBox.x + verdictBox.width / 2, 0);
    }

    const toolbar = page.locator('vacnet-live-toolbar');
    await toolbar.getByRole('button', { name: 'Инструкции к проверке' }).click();
    await expect(toolbar.getByRole('dialog')).toContainText('Ваш вердикт не повлияет на игрока.');
  } finally {
    await context.close();
  }
});

test('shows animated Welcome Overlay on first install, previews themes/toggles live, and stays dismissed after closing', async () => {
  const context = await openFreshContext('en-US');
  try {
    await interceptPortal(context);
    const page = context.pages()[0] ?? await context.newPage();

    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const overlay = page.locator('vacnet-live-overlay');
    const welcome = overlay.getByRole('dialog', { name: 'Welcome to VacNet++ 5.1' });
    await expect(welcome).toBeVisible();

    // The original site is the first-run selection. Linear is opt-in.
    await expect(welcome.getByRole('button', { name: /VACNet original/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(welcome.getByRole('switch', { name: 'Presets', exact: true })).toBeVisible();
    await expect(page.locator('.review-layout')).toHaveAttribute('data-vacnet-theme', 'native');
    await expect(page.locator('vacnet-live-player')).toHaveCount(1);
    await welcome.getByRole('button', { name: 'Light', exact: true }).click();
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(237, 242, 245)');
    await expect(welcome).toHaveCSS('color-scheme', 'light');
    await welcome.getByRole('button', { name: 'Dark', exact: true }).click();
    await expect(page.locator('.review-layout')).not.toHaveAttribute('data-vacnet-light');
    await welcome.getByRole('button', { name: /Linear/ }).click();
    await expect(page.locator('.review-layout')).toHaveAttribute('data-vacnet-theme', 'linear');
    await expect(page.locator('vacnet-live-player [data-vacnet-glass]')).toHaveCount(0);
    await expect(page.locator('.videocontainer')).toHaveCSS('box-shadow', 'none');
    const start = welcome.getByRole('button', { name: 'Start reviewing', exact: true });
    await expect(start).toHaveCSS('background-color', 'rgb(230, 230, 232)');
    await expect(start).toHaveCSS('color', 'rgb(20, 20, 22)');
    await expect(welcome.getByRole('button', { name: 'Dark', exact: true })).toHaveCSS('background-color', 'rgb(230, 230, 232)');
    await welcome.getByRole('button', { name: 'Light', exact: true }).click();
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(247, 247, 248)');
    await expect(start).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(start).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(welcome.getByRole('button', { name: 'Light', exact: true })).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await welcome.getByRole('button', { name: 'Dark', exact: true }).click();

    // Selecting Ultraviolet updates background live without mounting LiveGlass.
    await welcome.getByRole('button', { name: /Ultraviolet/ }).click();
    await expect(page.locator('.review-layout')).toHaveAttribute('data-vacnet-theme', 'ultraviolet');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(15, 14, 21)');
    await expect(page.locator('vacnet-live-player [data-vacnet-glass]')).toHaveCount(0);

    // Only the player bar needs a lens while the volume popover is closed.
    await welcome.getByRole('button', { name: /LiveGlass/ }).click();
    await expect(page.locator('vacnet-live-player [data-vacnet-glass]')).toHaveCount(1);
    await welcome.getByRole('button', { name: /^Carbon Matte dark/ }).click();
    await expect(page.locator('vacnet-live-player [data-vacnet-glass]')).toHaveCount(0);
    await expect(page.locator('.videocontainer')).toHaveCSS('box-shadow', 'none');

    // Toggle features directly inside the Welcome Overlay.
    const presetsSwitch = welcome.getByRole('switch', { name: 'Presets', exact: true });
    await expect(presetsSwitch).toHaveAttribute('aria-checked', 'false');
    await presetsSwitch.click();
    await expect(presetsSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('region', { name: 'Presets', exact: true })).toBeVisible();

    // Responsive check at mobile viewport while Welcome Overlay is open.
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Close Welcome Overlay and verify it does not reopen on reload.
    await welcome.getByRole('button', { name: 'Start reviewing', exact: true }).click();
    await expect(welcome).toBeHidden();

    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    // The overlay closes before the background worker finishes persisting dismissal.
    await expect.poll(() => worker.evaluate(async () => {
      const items = await (globalThis as StorageWorker).chrome.storage.local.get('vacnet.welcome.v1');
      return items['vacnet.welcome.v1'];
    })).toEqual({ pending: false, completedMajor: 5 });

    await page.reload();
    await expect(page.locator('.review-layout')).toHaveAttribute('data-vacnet-theme', 'carbon');
    await expect(overlay.getByRole('dialog', { name: 'Welcome to VacNet++ 5.1' })).toHaveCount(0);

    // Simulate an upgrade from pre-v5 (< 5) pending state to verify upgrade title displays.
    await worker.evaluate(async () => {
      await (globalThis as StorageWorker).chrome.storage.local.set({
        'vacnet.welcome.v1': { pending: true, completedMajor: 0, reason: 'upgrade' },
      });
    });
    await page.reload();
    await expect(overlay.getByRole('dialog', { name: 'Updated to VacNet++ 5.1' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('reuses the review and theme controls without resetting playback or theme attributes', async () => {
  const context = await openFreshContext();
  try {
    await dismissFirstRunWelcome(context);
    await interceptPortal(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const layout = page.locator('.review-layout');
    await expect(layout).toHaveAttribute('data-vacnet-theme', 'native');
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Themes', exact: true }).click();
    const panel = page.locator('vacnet-live-panel').getByRole('dialog', { name: 'Themes' });
    const dark = panel.getByRole('button', { name: 'Dark', exact: true });
    const light = panel.getByRole('button', { name: 'Light', exact: true });
    await expect(light).toBeEnabled();
    await expect(dark).toHaveAttribute('aria-pressed', 'true');
    const video = page.locator('video');
    await video.evaluate((element: HTMLVideoElement) => element.play());
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0.2);
    const pausedAt = await video.evaluate((element: HTMLVideoElement) => {
      element.pause();
      return element.currentTime;
    });
    const controls = page.locator([
      'video', '.verdict-column', '.verdictbuttons input', '.submitbuttons button', '.vacnet-clip-details',
      'vacnet-live-player :is(button, input, summary)', 'vacnet-live-toolbar button',
      'vacnet-live-tools button', 'vacnet-live-panel button',
    ].join(', '));
    const nodes = await controls.elementHandles();
    const changes = await layout.evaluateHandle((element) => {
      const records: string[] = [];
      new MutationObserver((mutations) => {
        for (const mutation of mutations) records.push(mutation.attributeName!);
      }).observe(element, {
        subtree: true, attributeFilter: ['data-vacnet-theme', 'data-vacnet-light', 'data-vacnet-pinned'],
      });
      return records;
    });

    await panel.getByText('LiveGlass', { exact: true }).click();
    await expect(layout).toHaveAttribute('data-vacnet-theme', 'liveglass');
    await light.click();
    await expect(layout).toHaveAttribute('data-vacnet-light', '');
    await panel.getByText('Cobalt', { exact: true }).click();
    await expect(layout).toHaveAttribute('data-vacnet-theme', 'cobalt');
    await panel.getByRole('button', { name: /VACNet original/ }).click();
    await expect(layout).toHaveAttribute('data-vacnet-theme', 'native');
    await expect(light).toHaveAttribute('aria-pressed', 'true');
    await expect(layout).toHaveAttribute('data-vacnet-light', '');
    await expect(layout.locator('.verdict-column')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(panel).toHaveCSS('color', 'rgb(25, 39, 49)');
    await expect(page.locator('.videocontainer')).toHaveCSS('box-shadow', 'none');
    await panel.getByText('Linear', { exact: true }).click();
    await expect(layout).toHaveAttribute('data-vacnet-theme', 'linear');
    await expect(light).toHaveAttribute('aria-pressed', 'true');
    await expect(layout).toHaveAttribute('data-vacnet-light', '');
    expect(await changes.jsonValue()).toEqual([
      'data-vacnet-theme', 'data-vacnet-light', 'data-vacnet-theme',
      'data-vacnet-theme', 'data-vacnet-theme',
    ]);
    expect(await page.evaluate((elements) => elements.every((element) => element.isConnected), nodes)).toBe(true);
    await expect(video).toHaveJSProperty('paused', true);
    await expect(video).toHaveJSProperty('currentTime', pausedAt);
  } finally {
    await context.close();
  }
});

test('preserves portal verdict availability through theme changes and masks a replaced header', async () => {
  const context = await openFreshContext();
  try {
    await dismissFirstRunWelcome(context);
    await interceptPortal(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const layout = page.locator('.review-layout');
    const themes = page.locator('vacnet-live-tools').getByRole('button', { name: 'Themes', exact: true });
    const panel = page.locator('vacnet-live-panel').getByRole('dialog', { name: 'Themes' });
    const answers = layout.locator('.verdictbuttons input');
    await expect(answers.first()).toBeEnabled();
    await themes.click();
    await panel.getByText('Carbon', { exact: true }).click();
    await expect(layout).toHaveAttribute('data-vacnet-theme', 'carbon');
    await expect(layout.locator('.verdictbuttons input:enabled')).toHaveCount(3);
    await page.evaluate(() => document.dispatchEvent(new Event('fixture:watched')));
    await panel.getByRole('button', { name: /VACNet original/ }).click();
    await expect(layout).toHaveAttribute('data-vacnet-theme', 'native');
    await expect(layout.locator('.verdictbuttons input:enabled')).toHaveCount(3);
    await expect(page.locator('.verdict-lock-hint')).toBeHidden();
    await panel.getByRole('button', { name: 'Close panel' }).click();

    const account = page.locator('.PageHeader .right');
    await expect(account.locator('.vacnet-nickname-mask')).toBeVisible();
    await account.evaluate((element) => {
      const replacement = element.cloneNode(true) as HTMLElement;
      const logout = replacement.querySelector('a[href*="/oauth/logout"]')!;
      logout.parentElement!.replaceChildren('Replacement Reviewer ', logout);
      element.replaceWith(replacement);
    });
    await expect(account.locator('.vacnet-nickname-mask')).toBeVisible();
    await expect(account.getByText('Replacement Reviewer', { exact: true })).toBeHidden();
    await page.getByRole('button', { name: 'Hide nickname', exact: true }).click();
    await expect(account.getByText('Replacement Reviewer', { exact: false })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('keeps focus inside Welcome and preset dialogs and restores it on close', async () => {
  const context = await openFreshContext();
  try {
    await dismissFirstRunWelcome(context);
    await interceptPortal(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const toolbar = page.locator('vacnet-live-toolbar');
    const overlay = page.locator('vacnet-live-overlay');
    await page.locator('vacnet-live-tools').getByRole('button', { name: 'Themes', exact: true }).click();
    const openWelcome = page.getByRole('button', { name: 'Open welcome screen', exact: true });
    await openWelcome.click();
    const welcome = overlay.getByRole('dialog', { name: 'Welcome to VacNet++ 5.1' });
    await expect(welcome).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(welcome.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Tab');
    await expect(welcome.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(welcome).toBeHidden();
    await expect(openWelcome).toBeFocused();
    await page.keyboard.press('Escape');

    await toolbar.getByRole('button', { name: 'Presets', exact: true }).click();
    const createPreset = page.getByRole('button', { name: 'Create preset', exact: true }).first();
    await createPreset.click();
    const preset = overlay.getByRole('dialog', { name: 'Create preset', exact: true });
    await expect(preset.getByRole('textbox', { name: 'Name' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(preset.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(preset).toBeHidden();
    await expect(createPreset).toBeFocused();
  } finally {
    await context.close();
  }
});

test('keeps speed and vertical volume accessible at narrow widths and in fullscreen', async () => {
  const context = await openFreshContext('en-US', true);
  try {
    await dismissFirstRunWelcome(context);
    await interceptPortal(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const player = page.locator('vacnet-live-player');
    const sound = player.getByRole('button', { name: 'Mute', exact: true });
    const slider = player.getByRole('slider', { name: 'Volume' });
    const speed = player.getByRole('button', { name: /^Speed:/ });
    const rates = player.getByRole('menu', { name: 'Speed' });
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await speed.hover();
      await expect(rates).toBeInViewport({ ratio: 1 });
      await expect(rates.getByRole('menuitemradio', { checked: true })).toBeInViewport({ ratio: 1 });
      await sound.hover();
      await expect(rates).toBeHidden();
      await slider.hover();
      await expect(slider).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Escape');
      await expect(slider).toBeHidden();
    }
    await sound.tap();
    await expect(slider).toBeVisible();
    await expect(page.locator('video')).toHaveJSProperty('muted', false);
    await slider.tap({ position: { x: 18, y: 2 } });
    await expect(page.locator('video')).toHaveJSProperty('volume', 1);
    await sound.tap();
    await expect(slider).toBeHidden();
    await speed.tap();
    await rates.getByRole('menuitemradio', { name: '4×' }).tap();
    await expect(speed).toHaveText('4×');
    await expect(rates).toBeHidden();
    await player.getByRole('button', { name: 'Fullscreen', exact: true }).click();
    await expect(page.locator(':fullscreen > vacnet-live-player')).toBeVisible();
    await speed.hover();
    await expect(rates.getByRole('menuitemradio', { checked: true })).toBeInViewport({ ratio: 1 });
    await sound.hover();
    await slider.hover();
    await expect(slider).toBeInViewport({ ratio: 1 });
  } finally {
    await context.close();
  }
});

for (const format of ['legacy', 'modern']) {
  test(`keeps the player, ${format} verdict and controls in their original positions in every theme`, async () => {
    test.slow(); // Twelve appearance combinations at three viewport sizes.
    const context = await openFreshContext('ru-RU');
    try {
      await dismissFirstRunWelcome(context);
      await interceptPortal(context);
      const page = context.pages()[0] ?? await context.newPage();
      await page.goto(`https://www.counter-strike.net/vacnet/clips?format=${format}`);
      const layout = page.locator('.review-layout');
      const tools = page.locator('vacnet-live-tools');
      const panel = layout.locator('.verdict-column > vacnet-live-panel');
      await expect(layout).toHaveAttribute('data-vacnet-theme', 'native');
      await page.evaluate(() => {
        document.dispatchEvent(new Event('fixture:watched'));
        document.querySelectorAll<HTMLInputElement>('input[value=skip]').forEach((input) => input.click());
      });
      await expect(layout.locator('#submitVerdictButton')).toBeVisible();
      const controls = page.locator([
        '.PageHeader a', 'vacnet-live-toolbar nav button', '.videocontainer', '.verdict-column',
        'vacnet-live-player :is(button, summary, a, input[type=range])', '.verdictbuttons label',
        '.submitbuttons button', '.footer-buttons > a', 'vacnet-live-tools button',
      ].join(', '));
      const geometry = async (appearance: string) => {
        const positions = [];
        for (const width of [390, 1440, 2560]) {
          await page.setViewportSize({ width, height: width === 2560 ? 1267 : 900 });
          const header = page.locator('.PageHeader');
          const label = `${appearance} at ${width}px`;
          if (width > 960) await expect(header, label).toHaveAttribute('data-vacnet-toolbar-centered');
          else await expect(header, label).not.toHaveAttribute('data-vacnet-toolbar-centered');
          positions.push(await controls.evaluateAll((elements) => elements.map((element) => {
            const { x, y, width, height } = element.getBoundingClientRect();
            return [x + scrollX, y + scrollY, width, height].map(Math.round);
          })));
        }
        return positions;
      };
      await expect(page.locator('vacnet-live-player').getByRole('slider', { name: 'Шкала времени' }))
        .toBeVisible({ timeout: 15_000 });
      const original = await geometry('initial');
      for (const name of ['Оригинальный VACNet', 'Linear', 'Carbon', 'Cobalt', 'Ultraviolet', 'LiveGlass']) {
        const id = name === 'Оригинальный VACNet' ? 'native' : name.toLowerCase().replace(' ', '-');
        for (const mode of ['Тёмная', 'Светлая']) {
          await tools.getByRole('button', { name: 'Темы', exact: true }).click();
          await panel.getByText(name, { exact: true }).click();
          await expect(layout).toHaveAttribute('data-vacnet-theme', id);
          const toggle = panel.getByRole('button', { name: mode, exact: true });
          await toggle.click();
          await expect(toggle).toHaveAttribute('aria-pressed', 'true');
          await panel.getByRole('button', { name: 'Закрыть панель' }).click();
          await expect(layout).toHaveAttribute('data-vacnet-theme', id);
          await expect(layout.locator('input:checked')).toHaveCount(format === 'legacy' ? 4 : 1);
          const appearance = name + ' ' + mode;
          expect(await geometry(appearance), appearance).toEqual(original);
        }
      }
    } finally {
      await context.close();
    }
  });
}

test('keeps snow behind the portal, respects reduced motion and shares the switch across pages', async () => {
  const context = await openFreshContext('ru-RU');
  try {
    await dismissFirstRunWelcome(context);
    await interceptPortal(context);
    const review = context.pages()[0] ?? await context.newPage();
    const portal = await context.newPage();
    await review.goto('https://www.counter-strike.net/vacnet/clips');
    await portal.goto('https://www.counter-strike.net/vacnet');
    const snow = review.locator('body > [data-vacnet-snow]');
    const portalSnow = portal.locator('body > [data-vacnet-snow]');
    await expect(snow).toHaveAttribute('aria-hidden', 'true');
    await expect(snow).toHaveCSS('pointer-events', 'none');
    await expect(snow).toHaveCSS('z-index', '-1');
    await expect(portalSnow).toBeVisible();
    const flake = snow.locator('span').first();
    const motion = () => flake.evaluate((node) => node.getAnimations().map((animation) => animation.playState));
    await expect.poll(motion).toEqual(['running', 'running']);
    await review.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(motion).toEqual(['paused', 'paused']);

    await review.locator('vacnet-live-tools').getByRole('button', { name: 'Темы', exact: true }).click();
    const toggle = review.getByRole('switch', { name: 'Снег' });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(snow).toHaveCount(0);
    await expect(portalSnow).toHaveCount(0);
    await portal.goto('https://www.counter-strike.net/vacnet/createinvite');
    await portal.getByRole('button', { name: 'Темы', exact: true }).click();
    const inviteToggle = portal.getByRole('switch', { name: 'Снег' });
    await expect(inviteToggle).not.toBeChecked();
    await inviteToggle.click();
    await expect(portalSnow).toBeVisible();
    await expect(toggle).toBeChecked();
    await expect(snow).toBeVisible();
  } finally {
    await context.close();
  }
});

test('manages matte/glass themes, dark/light toggle, toasts, and syncs across portal pages', async () => {
  const context = await openFreshContext('en-US');
  try {
    await dismissFirstRunWelcome(context);
    await useLinearFixture(context);
    await interceptPortal(context);
    const page = context.pages()[0] ?? await context.newPage();

    await page.goto('https://www.counter-strike.net/vacnet/clips');
    const footer = page.locator('vacnet-live-tools');
    const right = page.locator('vacnet-live-panel');
    const overlay = page.locator('vacnet-live-overlay');

    // Open Theme Manager from footer Themes link.
    await footer.getByRole('button', { name: 'Themes', exact: true }).click();
    await expect(right.getByRole('heading', { name: 'Themes', exact: true })).toBeVisible();
    await expect(right.getByText('Coming soon', { exact: true })).toBeVisible();
    await expect(right.getByText(/once per minute/i)).toBeVisible();

    // Matte panel has no backdrop blur on Cobalt; notifications toast appears on switch.
    await right.getByRole('button', { name: /Cobalt/ }).click();
    await expect(page.locator('.review-layout')).toHaveAttribute('data-vacnet-theme', 'cobalt');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(10, 13, 20)');
    await expect(right.getByRole('dialog', { name: 'Themes' })).toHaveCSS('backdrop-filter', 'none');
    await expect(page.locator('vacnet-live-player [data-vacnet-glass]')).toHaveCount(0);
    await expect(overlay.getByRole('status').filter({ hasText: 'Theme: Cobalt' })).toBeVisible();

    // Test notification button & opt-out toggle.
    await right.getByRole('button', { name: 'Test notification', exact: true }).click();
    await expect(overlay.getByRole('status').filter({ hasText: 'Notifications are active for the current theme.' })).toBeVisible();

    const notifySwitch = right.getByRole('switch', { name: 'Interface notifications', exact: true });
    await notifySwitch.click();
    await expect(notifySwitch).toHaveAttribute('aria-checked', 'false');
    await expect(footer.getByRole('button', { name: 'Toggle theme' })).toHaveCount(0);
    await right.getByRole('button', { name: 'Light', exact: true }).click();
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(248, 250, 252)');
    await expect(page.locator('[data-vacnet-snow]')).toHaveAttribute('data-vacnet-snow', 'light');
    await expect(overlay.getByRole('status')).toHaveCount(0);
    await notifySwitch.click();

    // Reopen Welcome Overlay manually from Theme Manager.
    await right.getByRole('button', { name: 'Open welcome screen', exact: true }).click();
    const reopenedWelcome = overlay.getByRole('dialog', { name: 'Welcome to VacNet++ 5.1' });
    await expect(reopenedWelcome).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(reopenedWelcome).toBeHidden();

    // Switch theme from the bottom bar on Welcome (/vacnet) and verify sync across Invite and Clips.
    await page.goto('https://www.counter-strike.net/vacnet');
    const portalBar = page.locator('vacnet-portal-theme-bar');
    await portalBar.getByRole('button', { name: 'Themes', exact: true }).click();
    await portalBar.getByRole('button', { name: /Ultraviolet/ }).click();
    await expect(page.locator('.PageContents')).toHaveAttribute('data-vacnet-portal-theme', 'ultraviolet');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(248, 247, 251)');

    await page.goto('https://www.counter-strike.net/vacnet/createinvite');
    await expect(page.locator('.PageContents')).toHaveAttribute('data-vacnet-portal-theme', 'ultraviolet');
    await expect(page.locator('.PageContents')).toHaveAttribute('data-vacnet-portal-light', '');

    await page.setViewportSize({ width: 390, height: 844 });
    await portalBar.getByRole('button', { name: 'Themes', exact: true }).click();
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(mobileOverflow).toBeLessThanOrEqual(0);
  } finally {
    await context.close();
  }
});
