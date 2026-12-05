import { expect, nav, openApp, PHYSICIANS, test } from './fixtures';

test('tablet keeps primary navigation and header actions usable', async ({ bobPage: page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await openApp(page);
  for (const label of ['Today', 'Schedule', 'Consultations', 'Notes', 'AI Assistant']) {
    await expect(nav(page, label)).toBeVisible();
  }
  const header = page.locator('header');
  await expect(header.getByRole('button', { name: 'Start Consultation' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'New Note' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Open menu' })).toBeHidden();
});

test('desktop exposes the profile menu and paid subscription', async ({ bobPage: page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page);
  await expect(nav(page, 'Settings', 'Account')).toBeVisible();
  await page.getByRole('button', { name: `Open profile menu for ${PHYSICIANS.bob.fullName}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
  await page.keyboard.press('Escape');
  await nav(page, 'Subscription', 'Account').click();
  await expect(page.getByRole('heading', { name: 'Subscription', exact: true })).toBeVisible();
  await expect(page.getByText('$79', { exact: true })).toBeVisible();
  await expect(page.getByText('$790', { exact: true })).toBeVisible();
});
