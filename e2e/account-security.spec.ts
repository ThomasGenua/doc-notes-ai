import { test, expect, nav, openApp } from './fixtures';

test('a doctor can reach account security through Settings', async ({ alicePage: page }) => {
  await openApp(page);
  await nav(page, 'Settings', 'Account').click();
  await page.getByRole('button', { name: 'Security', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Security Settings' })).toBeVisible();
  for (const title of ['Two-Factor Authentication', 'Change Password', 'Login History']) {
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: /show or hide current password/i })).toBeVisible();
});
