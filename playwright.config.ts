import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:3107';
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  workers: 1,
  use: {
    baseURL, browserName: 'chromium',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node --env-file-if-exists=.env scripts/start.ts demo',
    url: baseURL + '/api/config',
    timeout: 30_000,
    reuseExistingServer: false,
    env: {
      APP_ORIGIN: baseURL, HOST: '127.0.0.1', PORT: '3107',
      DATA_DIR: 'test-results/playwright-data', ADMIN_SECRET: 'e2e-operator-only-fixture-secret',
      CREDIT_VALID_UNTIL: '2090-01-01T00:00:00Z', CREDIT_EPOCH: 'browser-test',
    },
  },
});
