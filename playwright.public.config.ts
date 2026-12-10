import { defineConfig } from '@playwright/test';

// Public pages and synthetic browser workflows with no external accounts or database.
// First run: VITE_API_URL=http://localhost:8080 npm run build
const baseURL = process.env.E2E_PUBLIC_URL ?? 'http://localhost:4182';
export default defineConfig({
  testDir: './e2e',
  testMatch: ['landing.spec.ts', 'landing-sample-visit.spec.ts', 'native-transfer.spec.ts'],
  workers: 1,
  retries: 0,
  use: {
    baseURL,
    viewport: { width: 1440, height: 1000 },
    launchOptions: process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {},
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: process.env.E2E_PUBLIC_URL ? undefined : {
    command: 'node node_modules/vite/bin/vite.js preview --port 4182 --strictPort --host localhost',
    url: baseURL,
    reuseExistingServer: false,
  },
});
