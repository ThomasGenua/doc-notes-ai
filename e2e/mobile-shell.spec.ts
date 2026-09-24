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
  test('dashboard, scribe, schedule, AI and notes are reachable with a thumb', async ({ bobPage: page }) => {
    await page.setViewportSize(PHONE);
    await openApp(page);

    await expect(page.getByText(`Hello, Dr. ${PHYSICIANS.bob.fullName}`)).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Clinic' });
    await expect(nav).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();

    // Exact names throughout. Playwright matches an accessible name by
    // SUBSTRING unless told otherwise, and the tab labels are not mutually
    // exclusive under that rule as labels evolve, which avoids strict-mode
    // violations rather than merely avoiding a wrong click. The icons are
    // aria-hidden, so each button's accessible name is exactly its label.
    await nav.getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible();

    await nav.getByRole('button', { name: 'Consult', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Consultations' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Start Recording/ })).toBeVisible();

    await nav.getByRole('button', { name: 'AI', exact: true }).click();
    await expect(page.getByRole('heading', { name: /AI Assistant|clinical AI Assistant/i }).first()).toBeVisible();

    await nav.getByRole('button', { name: 'Notes', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible();

    await nav.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(page.getByText(`Hello, Dr. ${PHYSICIANS.bob.fullName}`)).toBeVisible();
  });

  test('the menu still reaches settings and security', async ({ bobPage: page }) => {
    await page.setViewportSize(PHONE);
    await openApp(page);

    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Subscription' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Consultations' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Patients (optional)' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Patients', exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  });
});
