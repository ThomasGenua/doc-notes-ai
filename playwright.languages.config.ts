import { defineConfig } from '@playwright/test';

// The rehearsal is a standalone document: locale smoke tests require neither
// clinician credentials nor a database/API. Exercise the production bundle.
export default defineConfig({
  testDir: './e2e',
  testMatch: 'languages.spec.ts',
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://localhost:4181',
    launchOptions: process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {},
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node node_modules/vite/bin/vite.js preview --port 4181 --strictPort --host localhost',
    url: 'http://localhost:4181',
    reuseExistingServer: false,
  },
});
