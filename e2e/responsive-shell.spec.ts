import { expect, openApp, PHYSICIANS, test } from './fixtures';

/**
 * Above the phone breakpoint the sidebar replaces the tab bar and the menu
 * drawer, at tablet width as on a desktop.
 */
test.describe('responsive clinic shell', () => {
  test('tablet keeps the sidebar and its quick actions usable', async ({ bobPage: page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await openApp(page);

    const sidebar = page.getByRole('complementary');
    await expect(sidebar).toBeVisible();
    for (const label of ['Dashboard', 'Daily Schedule', 'Patients', 'Consultations', 'Clinical Notes']) {
      await expect(sidebar.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
    await expect(sidebar.getByRole('button', { name: 'New Consultation' })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: 'New Note' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open menu' })).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Clinic' })).toBeHidden();
  });

  test('desktop keeps account navigation and the doctor in the sidebar', async ({ bobPage: page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);

    const sidebar = page.getByRole('complementary');
    await expect(sidebar.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: 'Security', exact: true })).toBeVisible();
    await expect(sidebar.getByText(PHYSICIANS.bob.fullName, { exact: true })).toBeVisible();

    await sidebar.getByRole('button', { name: 'Subscription', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Subscription', exact: true })).toBeVisible();
    await expect(page.getByText('Current plan', { exact: true })).toBeVisible();
  });
});
