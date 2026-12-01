import { test, expect, E2E_PASSWORD, FRONT_DESK_ACCOUNTS } from './fixtures';

/**
 * The front desk's own account security, in the build a clinic receives: a
 * receptionist reaches their password, two-factor and sessions from the desk
 * (they have no clinician's app to find them in), and a desk left alone signs
 * itself out after the account's timeout, warning first, as the clinician's
 * app does. The clock is Playwright's, so thirty minutes take no time.
 */
const { staff, practice } = FRONT_DESK_ACCOUNTS;

test('a receptionist’s account security, and a desk left alone signs itself out', async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install();
  await page.goto('/front-desk');
  await expect(page).toHaveURL(/\/auth\?next=front-desk/);
  await page.locator('#email').fill(staff.email);
  await page.locator('#password').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByText(practice, { exact: true })).toBeVisible({ timeout: 20_000 });

  await page.getByRole('button', { name: 'Account security' }).click();
  await expect(page.getByText('Change Password', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Session Timeout', { exact: true })).toBeVisible();
  await expect(page.getByText('Encounter Recording Retention')).toHaveCount(0);
  await expect(page.getByText('Recording Retention', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to the front desk' }).click();
  await expect(page.getByText(practice, { exact: true })).toBeVisible();

  // Nobody at the desk: the warning two minutes before the timeout, then signed out.
  await page.clock.fastForward('28:30');
  await expect(page.getByRole('alertdialog')).toContainText('Session Timeout Warning');
  await page.clock.fastForward('02:00');
  await expect(page).toHaveURL(/\/auth\?next=front-desk/, { timeout: 15_000 });
  await expect(page.getByText(practice, { exact: true })).toHaveCount(0);
});
