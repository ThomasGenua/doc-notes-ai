import { createHmac } from 'node:crypto';
import { type Page } from '@playwright/test';
import { test, expect, openTool, signInAs, submitPassword, ACCEPTANCE_ACCOUNTS } from './fixtures';

/**
 * Two-factor authentication, turned on and used, including the backup code a
 * clinician falls back on when the phone is not to hand.
 *
 * The pilot-acceptance dry run asks for a recovery-code exercise
 * (docs/pilot-acceptance.md). The server half is tested in
 * server/src/auth/two-factor-login.test.ts; what only a browser shows is that
 * the screens a clinician actually uses get them there: the setup dialog hands
 * over working codes, the sign-in page offers the fallback, a code works once,
 * and a spent one is refused with the clinician still on the verification step.
 *
 * Its own account, reset to password-only by every seed, because this turns
 * two-factor on and a shared account would take the rest of the suite with it.
 */

const account = ACCEPTANCE_ACCOUNTS.twoFactor;

/** RFC 6238, as server/src/auth/totp.ts computes it: SHA-1, six digits, 30 seconds. */
function totp(secret: string, at = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of secret.toUpperCase().replace(/=+$/, '')) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  }
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0xf;
  return ((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.locator('#email')).toBeVisible({ timeout: 20_000 });
}

async function reachSecondFactor(page: Page) {
  await submitPassword(page, account.email);
  await expect(page.getByRole('heading', { name: 'Two-Factor Verification' })).toBeVisible({ timeout: 20_000 });
}

async function useBackupCode(page: Page, code: string) {
  await page.getByRole('button', { name: "Can't access your authenticator? Use a backup code" }).click();
  await page.locator('[id="2fa-code"]').fill(code);
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
}

test('two-factor: set up, sign in with the authenticator, then with a backup code once', async ({ browser }) => {
  test.setTimeout(150_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await signInAs(page, account);

    // ---- turn it on --------------------------------------------------------
    await openTool(page, 'Security');
    await expect(page.getByText('Two-Factor Authentication').first()).toBeVisible({ timeout: 20_000 });
    const statusRow = page
      .locator('div')
      .filter({ has: page.getByText('2FA Status', { exact: true }) })
      .filter({ has: page.getByRole('switch') })
      .last();
    await expect(statusRow.getByText('Not enabled')).toBeVisible();
    await statusRow.getByRole('switch').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Set Up Two-Factor Authentication')).toBeVisible({ timeout: 15_000 });
    // The manual-entry secret: what a clinician types when the QR code will
    // not scan, and what this test's authenticator is given.
    const secret = (await dialog.locator('code').first().textContent())?.trim() ?? '';
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await dialog.locator('#verification-code').fill(totp(secret));
    await dialog.getByRole('button', { name: 'Verify', exact: true }).click();

    await expect(dialog.getByText('Save Your Backup Codes')).toBeVisible({ timeout: 15_000 });
    const backupCodes = (await dialog.locator('code').allTextContents()).map((c) => c.trim());
    expect(backupCodes).toHaveLength(10);
    for (const code of backupCodes) expect(code).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
    await dialog.getByRole('button', { name: "I've Saved My Backup Codes" }).click();
    // The dialog closes itself once the codes are acknowledged.
    await expect(dialog).toBeHidden({ timeout: 15_000 });
    await expect(statusRow.getByText('Your account is protected')).toBeVisible({ timeout: 15_000 });

    // ---- a password alone is no longer a session ---------------------------
    await signOut(page);
    await reachSecondFactor(page);
    await expect(page.getByText(/Welcome back/)).toHaveCount(0);
    // The code that switched it on is spent (a code works once), so this one is
    // the next step's, which the server accepts as clock drift. A person would
    // simply wait for their app to show the next code.
    await page.locator('[id="2fa-code"]').fill(totp(secret, Date.now() + 30_000));
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await expect(page.getByText(`Welcome back, Dr. ${account.fullName}`)).toBeVisible({ timeout: 20_000 });

    // ---- the phone is not to hand: a backup code, as printed ---------------
    await signOut(page);
    await reachSecondFactor(page);
    await useBackupCode(page, backupCodes[0]!);
    await expect(page.getByText(`Welcome back, Dr. ${account.fullName}`)).toBeVisible({ timeout: 20_000 });

    // ---- and it is spent ---------------------------------------------------
    await signOut(page);
    await reachSecondFactor(page);
    // Typed the way a person might, lower case and without the dash.
    await useBackupCode(page, backupCodes[0]!.toLowerCase().replace('-', ''));
    await expect(page.getByText(/invalid|expired/i).first()).toBeVisible({ timeout: 15_000 });
    // Refused in place: still on the verification step, not thrown back to the
    // password form and not signed in.
    await expect(page.getByRole('heading', { name: 'Two-Factor Verification' })).toBeVisible();
    await expect(page.getByText(/Welcome back/)).toHaveCount(0);

    await page.locator('[id="2fa-code"]').fill(backupCodes[1]!);
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await expect(page.getByText(`Welcome back, Dr. ${account.fullName}`)).toBeVisible({ timeout: 20_000 });
  } finally {
    await context.close();
  }
});
