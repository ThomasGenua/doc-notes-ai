import { expect, openApp, PHYSICIANS, test } from './fixtures';

test.describe('responsive V1 clinic shell', () => {
  test('tablet keeps the focused sidebar and header actions usable', async ({ bobPage: page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await openApp(page);

    const primary = page.getByRole('navigation', { name: 'Primary' });
    await expect(primary).toBeVisible();
    for (const label of ['Today', 'Schedule', 'Patients', 'Consultations', 'Notes']) {
      await expect(primary.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
    await expect(page.getByRole('button', { name: 'Start Consultation' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New Note' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open menu' })).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Clinic' })).toBeHidden();
  });

  test('desktop exposes account navigation and the doctor profile in the header', async ({ bobPage: page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);

    const primary = page.getByRole('navigation', { name: 'Primary' });
    await expect(primary.getByRole('button', { name: 'Subscription', exact: true })).toBeVisible();
    await expect(primary.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: `Open profile menu for ${PHYSICIANS.bob.fullName}` })).toContainText(PHYSICIANS.bob.fullName);

    await primary.getByRole('button', { name: 'Subscription', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Subscription', exact: true })).toBeVisible();
    await expect(page.getByText('GPTDoc Free')).toBeVisible();
  });
});
