import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures';

/**
 * A clinician who has forgotten their password can set a new one from mail.
 *
 * The API writes capture JSON when MAIL_CAPTURE_DIR is set (Playwright does
 * that for the preview origin). Production sends the same body through Resend.
 * This is a new account, not Alice: resetting the seeded clinician would
 * poison every later spec that still needs the original password.
 */

const CAPTURE_DIR = path.resolve('e2e/.mail-capture');

async function waitForCapturedMail(to: string): Promise<{ to: string; text: string }> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const files = await readdir(CAPTURE_DIR).catch(() => [] as string[]);
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const payload = JSON.parse(await readFile(path.join(CAPTURE_DIR, file), 'utf8')) as {
        to: string;
        text: string;
      };
      // Signup also captures a verification message to the same address.
      if (payload.to === to && payload.text.includes('/auth?mode=reset&token=')) {
        return payload;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`No captured mail for ${to}`);
}

test.describe('password reset', () => {
  test('a new clinician can reset from captured mail and sign in', async ({ page }) => {
    test.setTimeout(90_000);
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const email = `reset.${stamp}@example.test`;
    const fullName = `Reset Clinician ${stamp.slice(-6)}`;
    const firstPassword = 'ResetPass1x';
    const nextPassword = 'ResetPass2y';

    await page.goto('/auth');
    await page.getByRole('button', { name: 'Sign Up' }).click();
    await page.locator('#fullName').fill(fullName);
    await page.locator('#email').fill(email);
    await page.locator('#password').fill(firstPassword);
    await page.locator('#terms').click();
    await page.getByRole('button', { name: 'Create Account' }).click();
    await expect(page.getByRole('button', { name: 'Back to Sign In' })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole('button', { name: 'Back to Sign In' }).click();

    await page.getByRole('button', { name: 'Forgot password?' }).click();
    await page.locator('#email').fill(email);
    await page.getByRole('button', { name: 'Send Reset Link' }).click();
    await expect(page.getByText(/sent a password reset link/i)).toBeVisible({ timeout: 15_000 });

    const mail = await waitForCapturedMail(email);
    const match = mail.text.match(/\/auth\?mode=reset&token=([^\s]+)/);
    expect(match, 'reset mail must contain a token link').toBeTruthy();
    await page.goto(`/auth?mode=reset&token=${match![1]}`);

    await page.locator('#new-password').fill(nextPassword);
    await page.locator('#confirm-password').fill(nextPassword);
    await page.getByRole('button', { name: 'Update Password' }).click();
    await page.getByRole('button', { name: 'Continue to Sign In' }).click();

    await page.locator('#email').fill(email);
    await page.locator('#password').fill(nextPassword);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    // A clinician signing in for the first time is taken to scribe setup, with
    // the name they registered already filled in: the proof it is their account.
    await expect(page.getByRole('heading', { name: 'Make the scribe yours' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('textbox', { name: 'Clinician name' })).toHaveValue(fullName);
  });
});
