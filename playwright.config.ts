import { defineConfig, devices } from '@playwright/test';
import { E2E_CRON_SECRET, E2E_WEBHOOK_SECRET } from './tests/e2e/email-secrets';

const port = Number(process.env.E2E_PORT ?? 3100);

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  // Tests share one local database and sign in as seeded personas; run serially for determinism.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}-{projectName}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01 } },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    ...(process.env.PW_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } }
      : {}),
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `node_modules/.bin/next start --port ${port}`,
    url: `http://127.0.0.1:${port}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // Many sign-ins come from one IP during a run; the per-email failure limit stays at its real value.
    // Email (FEAT-007): local Mailpit delivery and local-only route secrets (tests/e2e/email-secrets.ts).
    env: {
      LOGIN_MAX_ATTEMPTS_PER_IP: '100000',
      INVITE_ACCEPT_MAX_PER_IP: '100000',
      EMAIL_PROVIDER: 'mailpit',
      PORTAL_SIGNUP_ENABLED: 'true',
      CRON_SECRET: E2E_CRON_SECRET,
      RESEND_WEBHOOK_SECRET: E2E_WEBHOOK_SECRET,
    },
  },
});
