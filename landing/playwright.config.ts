import { defineConfig, devices } from '@playwright/test';

const localChannel = process.env.CI ? undefined : 'chrome';

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4174',
    locale: 'it-IT',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'phone-390-chromium',
      use: {
        ...devices['Desktop Chrome'],
        channel: localChannel,
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'desktop-1280-chromium',
      use: {
        ...devices['Desktop Chrome'],
        channel: localChannel,
        viewport: { width: 1280, height: 860 },
      },
    },
  ],
  webServer: {
    command: 'pnpm preview --host 127.0.0.1 --port 4174',
    url: 'http://127.0.0.1:4174',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
