import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  outputDir: './artifacts/playwright',
  fullyParallel: true,
  workers: process.env.CI ? 1 : 4,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:4173',
    launchOptions: process.env.VACNET_PLAYWRIGHT_CHROMIUM_PATH
      ? { executablePath: process.env.VACNET_PLAYWRIGHT_CHROMIUM_PATH }
      : undefined,
  },
  webServer: {
    command: 'npm run serve:fixtures',
    url: 'http://127.0.0.1:4173/tests/fixtures/player.html',
    reuseExistingServer: !process.env.CI,
  },
});
