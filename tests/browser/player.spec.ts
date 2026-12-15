import { expect, test } from '@playwright/test';

test('loads and plays a real WebM at the volume displayed by the control', async ({ page }) => {
  await page.goto('/tests/fixtures/player.html?media=real');
  const video = page.getByLabel('Review video');

  await expect(video).toHaveJSProperty('duration', 8);
  await expect(video).toHaveJSProperty('paused', true);
  await expect(video).toHaveJSProperty('volume', 0.5);
  await expect(page.getByText('Paused', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(video).toHaveJSProperty('paused', true);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(video).toHaveJSProperty('paused', false);
  await page.getByRole('button', { name: 'Clear video' }).click();
  await expect(video).toHaveJSProperty('paused', true);
  await expect(video).not.toHaveAttribute('src', /./);
  await expect(video).toHaveJSProperty('readyState', 0);
  await expect(video).toHaveJSProperty('currentTime', 0);
});

test('player exposes playback, seek, volume and native fallback controls', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(HTMLMediaElement.prototype, 'play', {
      configurable: true,
      value() {
        Object.defineProperty(this, 'paused', { configurable: true, value: false });
        this.dispatchEvent(new Event('play'));
        this.dispatchEvent(new Event('playing'));
        return Promise.resolve();
      },
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
      configurable: true,
      value() {
        Object.defineProperty(this, 'paused', { configurable: true, value: true });
        this.dispatchEvent(new Event('pause'));
      },
    });
  });

  await page.goto('/tests/fixtures/player.html');
  const video = page.getByLabel('Review video');
  await expect(video).toHaveCount(1);
  // This fixture has no media file; provide metadata for the mocked playback.
  await video.evaluate((element) => {
    Object.defineProperty(element, 'duration', { configurable: true, value: 120 });
    element.dispatchEvent(new Event('loadedmetadata'));
  });
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();

  await page.getByLabel('Speed').selectOption('2');
  await expect(video).toHaveJSProperty('playbackRate', 2);
  await page.getByLabel('Playback controls').getByLabel('Volume', { exact: true }).fill('0.4');
  await expect(video).toHaveJSProperty('volume', 0.4);
  await page.getByLabel('Playback controls').getByLabel('Seek', { exact: true }).fill('0');
  await page.getByLabel('Next frame').click();
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeCloseTo(1 / 60, 5);

  await video.evaluate((element: HTMLVideoElement) => { element.src = 'data:video/webm;base64,AA=='; });
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.error?.code)).toBeTruthy();
  await expect(video).toHaveAttribute('controls', '');
  await expect(page.getByRole('status').filter({ hasText: 'Playback failed' })).toBeVisible();
});
