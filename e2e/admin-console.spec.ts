import { test, expect, CONSOLE_ACCOUNTS, E2E_PASSWORD, submitPassword } from './fixtures';

/**
 * The administrator's console, in the build an operator receives, against the
 * real server: who may open it, what it shows about a sign-up, and what
 * checking a licence and suspending an account do to that account.
 *
 * The seed puts the clinician back as sign-up leaves one (waiting, a licence
 * number on file, on free notes) before every run, because this spec verifies
 * the licence, suspends the account and restores it.
 */
const { owner, applicant } = CONSOLE_ACCOUNTS;

test.describe('the administrator console', () => {
  test('is refused to a clinician, and their sidebar has no way in', async ({ alicePage }) => {
    await alicePage.goto('/app');
    await expect(alicePage.getByText(/Welcome back/)).toBeVisible({ timeout: 20_000 });
    await expect(alicePage.getByRole('link', { name: 'Administrator console' })).toHaveCount(0);

    // The address itself is no secret. The server refuses it.
    await alicePage.goto('/admin');
    await expect(alicePage.getByRole('heading', { name: 'Administrator access required' })).toBeVisible();
    await expect(alicePage.getByText(applicant.email)).toHaveCount(0);
  });

  test('the operator checks a licence, suspends the account and restores it', async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext();
    const page = await context.newPage();
    const theirs = await browser.newContext();
    const visit = await theirs.newPage();
    try {
      // Opened signed out, as from the emailed link: sign-in comes back here.
      await page.goto('/admin');
      await expect(page).toHaveURL(/\/auth\?next=admin/);
      await page.locator('#email').fill(owner.email);
      await page.locator('#password').fill(E2E_PASSWORD);
      await page.getByRole('button', { name: 'Sign In', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible({ timeout: 20_000 });
      await expect(page).toHaveURL(/\/admin$/);

      // The dashboard is intentionally a five-account snapshot. The applicant
      // is not necessarily one of those five when independent clinics are seeded.
      await expect(page.getByRole('table').getByRole('button', { name: /^Open / })).toHaveCount(5);
      await page.getByRole('link', { name: 'All accounts' }).click();
      await page.getByRole('textbox', { name: 'Search accounts' }).fill(applicant.email);
      const account = page.getByRole('row').filter({ hasText: applicant.email });
      await expect(account).toContainText(applicant.licence);
      await expect(account).toContainText('CPSO · Ontario');
      await expect(account).toContainText(/Free notes: \d+ of \d+ used/);

      // The queue: this clinician is waiting, with a number to check.
      await page.getByRole('navigation', { name: 'Console sections' }).first().getByRole('link', { name: /^Licences/ }).click();
      await expect(page).toHaveURL(/\/admin\?section=verifications$/);
      const waiting = page.getByRole('row').filter({ hasText: applicant.email });
      await expect(waiting).toContainText('To review');
      await waiting.getByRole('button', { name: /^Open/ }).click();

      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('heading', { name: applicant.fullName })).toBeVisible();
      await expect(dialog.getByText(applicant.licence)).toBeVisible();

      // A decision needs a note, and says so.
      await dialog.getByRole('button', { name: 'Verify licence' }).click();
      await expect(dialog.getByRole('alert')).toContainText('Write a short note first');
      await dialog.getByLabel('Note').fill('On the CPSO register, independent practice.');
      await dialog.getByRole('button', { name: 'Verify licence' }).click();
      await expect(dialog.getByRole('status')).toHaveText('Recorded as verified.');
      await expect(dialog.getByText('On the CPSO register, independent practice.')).toBeVisible();
      // No longer in the queue behind the dialog.
      await expect(page.getByRole('row').filter({ hasText: applicant.email })).toHaveCount(0);

      // The clinician is signed in and working.
      await submitPassword(visit, applicant.email);
      await expect(visit.getByText(`Welcome back, Dr. ${applicant.fullName}`)).toBeVisible({ timeout: 20_000 });

      // Suspended: with a reason, at once.
      await dialog.getByRole('button', { name: 'Suspend account…' }).click();
      const suspend = dialog.getByRole('button', { name: 'Suspend account', exact: true });
      await expect(suspend).toBeDisabled();
      await dialog.getByLabel('Reason, as the clinician will read it').fill('Your licence is under review by the College.');
      await suspend.click();
      await expect(dialog.getByRole('status')).toHaveText('The account is suspended and signed out everywhere.');
      await expect(dialog.getByText('Suspended', { exact: true }).first()).toBeVisible();

      // The session they had stops, and they cannot start another.
      await visit.reload();
      await expect(visit.getByText(`Welcome back, Dr. ${applicant.fullName}`)).toHaveCount(0);
      await submitPassword(visit, applicant.email);
      await expect(visit.getByText(/deactivated|suspended/i).first()).toBeVisible({ timeout: 15_000 });
      await expect(visit.getByText(`Welcome back, Dr. ${applicant.fullName}`)).toHaveCount(0);

      // Restored: they can sign in again, and the licence is back to be checked.
      await dialog.getByLabel('Reason, for the record').fill('Review closed.');
      await dialog.getByRole('button', { name: 'Restore account' }).click();
      await expect(dialog.getByRole('status')).toContainText('The account can sign in again.');
      await dialog.getByRole('button', { name: 'Close' }).first().click();
      await expect(page.getByRole('row').filter({ hasText: applicant.email })).toContainText('To review');

      await submitPassword(visit, applicant.email);
      await expect(visit.getByText(`Welcome back, Dr. ${applicant.fullName}`)).toBeVisible({ timeout: 20_000 });

      // What was done, to whom, by whom and why. Newest first.
      await page.getByRole('navigation', { name: 'Console sections' }).first().getByRole('link', { name: 'Audit' }).click();
      const record = (what: string) => page.getByRole('row').filter({ hasText: what }).filter({ hasText: applicant.email }).first();
      await expect(record('Account restored')).toContainText('Review closed.');
      await expect(record('Account suspended')).toContainText('Your licence is under review by the College.');
      await expect(record('Licence verified')).toContainText(`Number ${applicant.licence}`);
      await expect(record('Licence verified')).toContainText(owner.email);

      // The operator's own way in from the app, and back.
      await page.getByRole('link', { name: 'Back to GPTDoc' }).first().click();
      await expect(page.getByText(`Welcome back, Dr. ${owner.fullName}`)).toBeVisible({ timeout: 20_000 });
      await page.getByRole('link', { name: 'Administrator console' }).click();
      await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible({ timeout: 20_000 });

      // On a phone a list scrolls inside its own frame. The page does not scroll sideways.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/admin?section=users');
      await page.getByRole('textbox', { name: 'Search accounts' }).fill(applicant.email);
      await expect(page.getByRole('row').filter({ hasText: applicant.email })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    } finally {
      await context.close();
      await theirs.close();
    }
  });
});
