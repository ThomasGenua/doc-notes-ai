import type { Page } from '@playwright/test';
import { test, expect, openApp, openTool } from './fixtures';

// Real browser -> API -> restricted Postgres. Synthetic seeded patient only.
const patientName = 'Margaret Adeyemi';
async function openReview(page: Page) {
  await openApp(page); await openTool(page, 'Med Reconciliation');
  await page.getByRole('button', { name: patientName, exact: true }).click();
  await expect(page.getByRole('heading', { name: patientName, exact: true })).toBeVisible();
}
async function replaceList(page: Page, text: string) {
  const remove = page.getByRole('button', { name: /^Remove medication entry/ });
  while (await remove.count()) await remove.first().click();
  await page.getByRole('button', { name: 'Add medication entry', exact: true }).click();
  await page.getByLabel('Medication entry 1', { exact: true }).fill(text);
  await page.getByRole('checkbox', { name: `I reviewed this medication list for ${patientName}.` }).check();
}
test('a reviewed list and history save together and survive reloading', async ({ alicePage: page }) => {
  await openReview(page);
  const text = 'E2E synthetic medication 5 mg — once daily — review fixture only';
  await replaceList(page, text);
  const response = page.waitForResponse(r => r.url().endsWith('/clinical/medication-reconciliation/save'));
  await page.getByRole('button', { name: 'Save reviewed medication list' }).click();
  expect((await response).status()).toBe(200);
  await expect(page.getByText('Medication list and review history saved together.')).toBeVisible();
  await expect(page.getByLabel('Medication entry 1', { exact: true })).toHaveValue(text);
  await page.reload(); await openTool(page, 'Med Reconciliation');
  await page.getByRole('button', { name: patientName, exact: true }).click();
  await expect(page.getByLabel('Medication entry 1', { exact: true })).toHaveValue(text);
  await expect(page.getByRole('button', { name: 'Save reviewed medication list' })).toBeDisabled();
});
test('an older tab cannot overwrite a newer reviewed list', async ({ alicePage: first }) => {
  const second = await first.context().newPage();
  try {
    await openReview(first); await openReview(second);
    const newest = `E2E reviewed list ${Date.now()} — 10 mg — daily`;
    await replaceList(first, newest); await replaceList(second, 'E2E stale tab — must not replace the chart');
    await first.getByRole('button', { name: 'Save reviewed medication list' }).click();
    await expect(first.getByText('Medication list and review history saved together.')).toBeVisible();
    const response = second.waitForResponse(r => r.url().endsWith('/clinical/medication-reconciliation/save'));
    await second.getByRole('button', { name: 'Save reviewed medication list' }).click(); expect((await response).status()).toBe(409);
    await expect(second.getByRole('alert').filter({ hasText: 'Medication records changed elsewhere.' })).toBeVisible();
    await expect(second.getByRole('button', { name: 'Save reviewed medication list' })).toBeDisabled();
    await second.getByRole('button', { name: 'Reload medication records' }).click();
    await expect(second.getByLabel('Medication entry 1', { exact: true })).toHaveValue(newest);
  } finally { await second.close(); }
});
