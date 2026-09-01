import { test, expect, PHYSICIANS, openApp } from './fixtures';

/**
 * Clinic day on a phone-sized viewport.
 *
 * Not a separate Playwright project. The suite reuses one signed-in browser
 * context per clinician because refresh tokens rotate: a second project
 * restoring the same storageState file is refused after the first project
 * spends the token. Pixel 5's CSS viewport is 393×851; that is what hides
 * the desktop sidebar and shows the bottom nav. User-agent sniffing is not
 * how this layout decides.
 *
 * This file is the phone pass, not a copy of the suite at a smaller width.
 */

const PHONE = { width: 393, height: 851 };

test.describe('mobile clinic shell', () => {
  test('dashboard, scribe, patients and notes are reachable with a thumb', async ({ alicePage: page }) => {
    await page.setViewportSize(PHONE);
    await openApp(page);

    await expect(page.getByText(`Welcome back, Dr. ${PHYSICIANS.alice.fullName}`)).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Clinic' });
    await expect(nav).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();

    // Exact names throughout. Playwright matches an accessible name by
    // SUBSTRING unless told otherwise, and the tab labels are not mutually
    // exclusive under that rule: 'Notes' also matches 'Voice Notes', which is
    // a strict-mode violation rather than a wrong click. The icons are
    // aria-hidden, so each button's accessible name is exactly its label.
    await nav.getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible();

    await nav.getByRole('button', { name: 'Voice Notes', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Voice-to-Note Generator' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Start Recording/ })).toBeVisible();

    await nav.getByRole('button', { name: 'Patients', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Patient Database' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add Patient' }).first()).toBeVisible();

    await nav.getByRole('button', { name: 'Notes', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Patient Notes' })).toBeVisible();

    await nav.getByRole('button', { name: 'Dashboard', exact: true }).click();
    await expect(page.getByText(`Welcome back, Dr. ${PHYSICIANS.alice.fullName}`)).toBeVisible();
  });

  test('the menu still reaches settings and security', async ({ alicePage: page }) => {
    await page.setViewportSize(PHONE);
    await openApp(page);

    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Security' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Vitals' }).first()).toBeVisible();

    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { name: 'Profile Settings' })).toBeVisible();
  });
});
