import { test as setup, expect } from '@playwright/test';
import { PHYSICIANS, E2E_PASSWORD, STATE_FILE } from './fixtures';

/**
 * Signs each fixture clinician in once and saves the session for the rest of
 * the suite.
 *
 * Not a speed optimisation, though it is one. `/auth/login` is rate limited to
 * 10 attempts per 15 minutes per IP, and every spec runs from the same address,
 * so a suite that signs in per test walks into its own security control: the
 * eleventh login returns 429 and the specs at the end of the run fail for a
 * reason that has nothing to do with what they test. That is the intermittent,
 * order-dependent red an E2E suite must not have — and the rate limit is right,
 * so the suite is what changes.
 *
 * sign-in.spec.ts deliberately opts out and signs in for real: that flow is the
 * thing it tests, and reusing a saved session would test nothing.
 */
for (const [who, physician] of Object.entries(PHYSICIANS)) {
  setup(`authenticate as ${who}`, async ({ page }) => {
    await page.goto('/auth');
    await page.getByLabel('Email', { exact: true }).fill(physician.email);
    await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();

    await expect(page.getByText(`Hello, Dr. ${physician.fullName}`)).toBeVisible({
      timeout: 20_000,
    });

    // The session lives in an httpOnly refresh cookie, which storageState
    // captures. A context restored from it boots straight into the app via
    // /auth/refresh — the same path a page reload takes.
    await page.context().storageState({ path: STATE_FILE(who as keyof typeof PHYSICIANS) });
  });
}
