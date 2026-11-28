import { defineConfig } from '@playwright/test';

/**
 * End-to-end suite. The web server uses an isolated data directory
 * (`e2e/.data`), wiped by the webServer command before the build and server
 * start so every run begins with an empty SQLite database and storage root.
 *
 * The wipe cannot live in `globalSetup`: Playwright 1.65 runs webServer plugin
 * setup first, so a globalSetup wipe would unlink the already-open database.
 */
export default defineConfig({
  testDir: './e2e',
  // One worker keeps the shared SQLite data directory deterministic.
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'rm -rf e2e/.data && pnpm build && node dist/server/index.js',
    url: 'http://127.0.0.1:4173/api/health',
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      APP_PASSWORD: 'e2e-password',
      SESSION_SECRET: 'e2e-secret',
      DATA_DIR: './e2e/.data',
      PORT: '4173',
      HOST: '127.0.0.1',
    },
  },
});
