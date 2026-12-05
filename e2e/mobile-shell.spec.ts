import { type Page } from '@playwright/test';
import { test, expect, nav, openApp, PHYSICIANS } from './fixtures';

async function menu(page: Page) {
  await page.getByRole('button', { name: 'Open menu' }).click();
  return page.getByRole('dialog', { name: 'GPTDoc navigation' });
}

test('the mobile drawer reaches each primary workspace', async ({ bobPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  for (const [label, heading] of [
    ['Schedule', 'Calendar'], ['Consultations', 'Consultations'], ['AI Assistant', 'GPTDoc clinical AI Assistant'],
    ['Notes', 'Clinical Notes'], ['Today', `Hello, Dr. ${PHYSICIANS.bob.fullName}`],
  ]) {
    const drawer = await menu(page);
    await nav(page, label).click();
    await expect(drawer).toBeHidden();
    await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('account settings are reachable on a narrow phone', async ({ bobPage: page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await openApp(page);
  const drawer = await menu(page);
  await expect(nav(page, 'Subscription', 'Account')).toBeVisible();
  await nav(page, 'Settings', 'Account').click();
  await expect(drawer).toBeHidden();
  await page.getByRole('button', { name: 'Security', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Security Settings' })).toBeVisible();
});
