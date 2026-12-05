import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect, caseMarker } from './fixtures';

const captureDir = path.resolve(process.env.MAIL_CAPTURE_DIR || 'e2e/.mail-capture');

async function capturedLink(to: string, action: 'verify' | 'reset'): Promise<string> {
  const link = new RegExp('/auth\\?mode=' + action + '&token=[\\w.-]+');
  let found = '';
  await expect.poll(async () => {
    const files = await readdir(captureDir).catch(() => [] as string[]);
    for (const file of files.filter(name => name.endsWith('.json'))) {
      const raw = await readFile(path.join(captureDir, file), 'utf8');
      let mail: { to: string; text: string };
      try { mail = JSON.parse(raw); } catch { continue; } // The mailer may still be writing.
      if (mail.to !== to) continue;
      found = mail.text.match(link)?.[0] ?? '';
      if (found) return true;
    }
    return false;
  }, { timeout: 20_000, message: 'Expected the synthetic account email' }).toBe(true);
  return found;
}

test('a registered clinician verifies email, resets their password, and signs in', async ({ page }) => {
  test.setTimeout(90_000);
  const ref = caseMarker();
  const email = `reset.${ref.toLowerCase()}@example.test`;
  const name = `Synthetic Clinician ${ref}`;
  const firstPassword = 'Reset-Synthetic-Password-1';
  const nextPassword = 'Reset-Synthetic-Password-2';

  await page.goto('/auth?mode=signup');
  await page.getByLabel('Full legal name').fill(name);
  await page.getByLabel('Specialty').fill('Family medicine');
  await page.getByLabel('Medical licence or registration number').fill(ref);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(firstPassword);
  await page.getByLabel('Confirm password', { exact: true }).fill(firstPassword);
  await page.getByLabel('Practice setting').selectOption('independent_custodian');
  await page.getByRole('checkbox', { name: /I agree to/i }).check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Verify Your Email' })).toBeVisible();
  await page.goto(await capturedLink(email, 'verify'));
  await expect(page.getByText('Email verified', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText('If that account exists, a password reset link is on its way.')).toBeVisible();
  await page.goto(await capturedLink(email, 'reset'));
  await page.getByLabel('New password', { exact: true }).fill(nextPassword);
  await page.getByLabel('Confirm password', { exact: true }).fill(nextPassword);
  await page.getByRole('button', { name: 'Update password' }).click();
  await page.getByRole('button', { name: 'Continue to sign in' }).click();
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(nextPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('dialog', { name: 'Welcome to GPTDoc' }).getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('button', { name: new RegExp('Open profile menu for ' + name) })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Subscription', exact: true })).toBeVisible();
});
