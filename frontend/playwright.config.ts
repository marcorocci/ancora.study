import { defineConfig, devices } from '@playwright/test';

const localChannel = process.env.CI ? undefined : 'chrome';
const fullMatrix = process.env.PLAYWRIGHT_FULL_MATRIX === 'true';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    locale: 'it-IT',
    trace: 'on-first-retry',
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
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
        viewport: { width: 1280, height: 800 },
      },
    },
    ...(fullMatrix
      ? [
          {
            name: 'phone-390-webkit',
            use: {
              ...devices['iPhone 14'],
              viewport: { width: 390, height: 844 },
            },
          },
          {
            name: 'desktop-1280-firefox',
            use: {
              ...devices['Desktop Firefox'],
              viewport: { width: 1280, height: 800 },
            },
          },
        ]
      : []),
  ],
  webServer: {
    command: 'pnpm preview --host 127.0.0.1 --port 4173',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
