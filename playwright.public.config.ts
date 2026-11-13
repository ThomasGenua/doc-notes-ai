import { defineConfig } from '@playwright/test';

// Public pages and isolated synthetic practice only: no database, sign-in or CI required.
// First run: VITE_API_URL=http://localhost:8080 npm run build
export default defineConfig({
  testDir: './e2e',
  testMatch: ['landing.spec.ts', 'landing-sample-visit.spec.ts'],
  workers: 1,
  retries: 0,
  use: {
    baseURL: 'http://localhost:4182',
    viewport: { width: 1440, height: 1000 },
    launchOptions: process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {},
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node node_modules/vite/bin/vite.js preview --port 4182 --strictPort --host localhost',
    url: 'http://localhost:4182',
    reuseExistingServer: false,
  },
});
