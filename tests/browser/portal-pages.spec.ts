import { chromium, expect, test, type BrowserContext } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { dismissFirstRunWelcome, useLinearFixture } from './extensionHelpers';

async function openPortalContext(locale = 'en-US') {
  const extension = resolve('.output/chrome-mv3');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    locale,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  await dismissFirstRunWelcome(context);
  await useLinearFixture(context);
  return context;
}

async function interceptPortalRoutes(context: BrowserContext) {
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

test('styles Welcome page and synchronizes theme preference across Welcome, Invite, and Clips', async () => {
  const context = await openPortalContext('en-US');
  try {
    await interceptPortalRoutes(context);
    const page = context.pages()[0] ?? await context.newPage();

    await page.goto('https://www.counter-strike.net/vacnet');
    const contents = page.locator('.PageContents');
    const toolbar = page.locator('vacnet-portal-toolbar');
    const themeBar = page.locator('vacnet-portal-theme-bar');
    await expect(contents).toHaveAttribute('data-vacnet-portal-page', '');
    await expect(page.locator('.PageHeader')).toHaveAttribute('data-vacnet-portal-header', '');
    await expect(page.locator('vacnet-live-player')).toHaveCount(0);
    await expect(page.locator('.PageHeader').getByRole('link', { name: 'VacNet++ repository' })).toBeVisible();
    const sourceSvg = page.locator('.PageHeader .vacnet-source-link svg');
    await expect(sourceSvg).toHaveCSS('width', '28px');
    await expect(sourceSvg).toHaveAttribute('fill', 'currentColor');
    await expect(sourceSvg).toHaveAttribute('stroke', 'none');
    const welcomeHeader = (await page.locator('.PageHeader').boundingBox())!;
    const loginBox = (await page.locator('.PageHeader > p').boundingBox())!;
    expect(loginBox.x).toBeGreaterThan(welcomeHeader.x + welcomeHeader.width / 2);
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(14, 14, 16)');
    await expect(page.locator('body')).toHaveCSS('color-scheme', 'dark');

    // Theme controls live in the bottom bar; header stays clean on logged-out Welcome.
    await expect(toolbar.locator('button')).toHaveCount(0);
    await expect(themeBar.getByRole('button', { name: 'Toggle theme' })).toHaveCount(0);
    await expect(themeBar.getByRole('button', { name: 'Themes', exact: true })).toBeEnabled();

    await themeBar.getByRole('button', { name: 'Themes', exact: true }).click();
    await themeBar.getByRole('button', { name: 'Light', exact: true }).click();
    await expect(contents).toHaveAttribute('data-vacnet-portal-light', '');
    await expect(page.locator('body')).toHaveCSS('color-scheme', 'light');

    // Light theme carries over to Create Invite and Clip Review pages.
    await page.goto('https://www.counter-strike.net/vacnet/createinvite');
    await expect(page.locator('.PageContents')).toHaveAttribute('data-vacnet-portal-light', '');
    await expect(page.locator('body')).toHaveCSS('color-scheme', 'light');
    await expect(page.locator('.CopyToClipboardButton')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(page.locator('.CopyToClipboardButton')).toHaveCSS('color', 'rgb(255, 255, 255)');

    await page.goto('https://www.counter-strike.net/vacnet/clips');
    await expect(page.locator('vacnet-live-player')).toHaveCount(1);
    await expect(page.locator('body')).toHaveCSS('color-scheme', 'light');
  } finally {
    await context.close();
  }
});

test('keeps VACNet original light across portal pages and restores the original dark colors', async () => {
  const context = await openPortalContext();
  try {
    await interceptPortalRoutes(context);
    const page = context.pages()[0] ?? await context.newPage();
    const bar = page.locator('vacnet-portal-theme-bar');
    const toggle = bar.getByRole('button', { name: 'Themes', exact: true });
    const light = bar.getByRole('button', { name: 'Light', exact: true });
    const body = page.locator('body');
    const contents = page.locator('.PageContents');
    await page.goto('https://www.counter-strike.net/vacnet');
    await toggle.click();
    await bar.getByRole('button', { name: /VACNet original/ }).click();
    await expect(contents).toHaveAttribute('data-vacnet-portal-theme', 'native');
    await light.click();
    await expect(body).toHaveCSS('background-color', 'rgb(237, 242, 245)');
    await expect(page.locator('.intro-text-container')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(bar.getByRole('dialog')).toHaveCSS('color', 'rgb(25, 39, 49)');
    await bar.getByText('Cobalt', { exact: true }).click();
    await expect(contents).toHaveAttribute('data-vacnet-portal-theme', 'cobalt');
    await expect(body).toHaveCSS('color-scheme', 'light');
    await bar.getByRole('button', { name: /VACNet original/ }).click();
    await expect(body).toHaveCSS('background-color', 'rgb(237, 242, 245)');

    await page.goto('https://www.counter-strike.net/vacnet/createinvite');
    await expect(page.locator('.invite-link-p')).toHaveCSS('background-color', 'rgb(243, 246, 248)');
    await expect(page.locator('.CopyToClipboardButton')).toHaveCSS('color', 'rgb(23, 34, 13)');
    await expect(page.locator('.SecondaryButton')).toHaveCSS('color', 'rgb(25, 39, 49)');
    await expect(page.locator('.invitebutton')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(page.locator('.PageHeader > vacnet-portal-toolbar')).toBeVisible();
    await expect(page.locator('.PageHeader')).toHaveAttribute('data-vacnet-toolbar-centered', '');
    await toggle.click();
    await bar.getByRole('button', { name: 'Dark', exact: true }).click();
    await expect(page.locator('.CopyToClipboardButton')).toHaveCSS('background-color', 'rgb(175, 225, 116)');
    await expect(page.locator('.SecondaryButton')).toHaveCSS('color', 'rgb(238, 242, 246)');
    await expect(page.locator('.invitebutton')).toHaveCSS('background-color', 'rgb(35, 40, 46)');
    await expect(bar.getByRole('dialog')).toHaveCSS('color', 'rgb(238, 242, 246)');
    await light.click();
    await toggle.click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.CopyToClipboardButton').evaluate(node => { node.textContent = 'Скопировать ссылку-приглашение'; });
    await expect(page.locator('.CopyToClipboardButton')).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.goto('https://www.counter-strike.net/vacnet/clips');
    await expect(page.locator('.review-layout')).toHaveAttribute('data-vacnet-theme', 'native');
    await expect(body).toHaveCSS('color-scheme', 'light');

    await page.goto('https://www.counter-strike.net/vacnet');
    await toggle.click();
    await expect(light).toHaveAttribute('aria-pressed', 'true');
    await bar.getByRole('button', { name: 'Dark', exact: true }).click();
    await expect(body).toHaveCSS('background-color', 'rgb(10, 10, 11)');
    await expect(page.locator('.intro-text-container')).toHaveCSS('background-color', 'rgb(32, 33, 35)');
  } finally {
    await context.close();
  }
});

test('styles Invite page controls, masks nickname by default, and stays overflow-free on mobile', async () => {
  const context = await openPortalContext('en-US');
  try {
    await interceptPortalRoutes(context);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://www.counter-strike.net/vacnet/createinvite');

    const toolbar = page.locator('vacnet-portal-toolbar');
    await expect(page.locator('.PageContents')).toHaveAttribute('data-vacnet-portal-page', '');
    await expect(page.locator('.invite-link-p')).toBeVisible();
    const copy = page.getByRole('button', { name: 'Copy Invite Link' });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(copy).toHaveCSS('background-color', 'rgb(230, 230, 232)');
    await copy.hover();
    await page.mouse.down();
    await expect(copy).toHaveCSS('scale', '0.97');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(copy).toHaveCSS('scale', 'none');
    await page.mouse.up();
    const doneLink = page.getByRole('link', { name: 'Done', exact: true });
    await expect(doneLink).toBeVisible();
    await expect(doneLink).toHaveCSS('text-decoration-line', 'none');
    await expect(doneLink).toHaveCSS('color', 'rgb(242, 242, 243)');

    // Nickname is masked by default on logged-in Invite header and persists when toggled.
    await expect(page.getByText('Fixture Reviewer', { exact: true })).toBeHidden();
    await expect(page.getByText('Reviewer', { exact: true })).toBeVisible();

    const maskButton = toolbar.getByRole('button', { name: 'Hide nickname' });
    await expect(maskButton).toBeEnabled();
    await expect(page.locator('.PageHeader')).toHaveAttribute('data-vacnet-toolbar-centered', '');
    const desktopHeader = (await page.locator('.PageHeader').boundingBox())!;
    const desktopNav = (await toolbar.locator('nav').boundingBox())!;
    expect(Math.abs((desktopNav.x + desktopNav.width / 2) - (desktopHeader.x + desktopHeader.width / 2))).toBeLessThanOrEqual(1.5);
    expect(Math.abs((desktopNav.y + desktopNav.height / 2) - (desktopHeader.y + desktopHeader.height / 2))).toBeLessThanOrEqual(1.5);
    await maskButton.click();
    await expect(page.getByText('Reviewer', { exact: true })).toBeHidden();
    await expect(page.locator('.PageHeader .right')).toContainText('Fixture Reviewer');

    await page.reload();
    await expect(page.getByText('Reviewer', { exact: true })).toBeHidden();
    await expect(page.locator('.PageHeader .right')).toContainText('Fixture Reviewer');

    await page.setViewportSize({ width: 800, height: 900 });
    const midHeader = (await page.locator('.PageHeader').boundingBox())!;
    const midNav = (await toolbar.locator('nav').boundingBox())!;
    expect(Math.abs((midNav.x + midNav.width / 2) - (midHeader.x + midHeader.width / 2))).toBeLessThanOrEqual(1.5);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileHeader = (await page.locator('.PageHeader').boundingBox())!;
    const mobileNav = (await toolbar.locator('nav').boundingBox())!;
    expect(Math.abs((mobileNav.x + mobileNav.width / 2) - (mobileHeader.x + mobileHeader.width / 2))).toBeLessThanOrEqual(1.5);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    await context.close();
  }
});
