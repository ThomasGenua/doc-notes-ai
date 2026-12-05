import type { Page } from '@playwright/test';
import { test, expect, caseMarker, openApp, PATIENTS, listName } from './fixtures';

test('the V1 Drug Checker submits only the lookup term and renders its result', async ({ alicePage: page }) => {
  const query = caseMarker();
  const product = 'Synthetic test product';
  await page.route('**/clinical/health-canada-drugs/search', route => route.fulfill({ json: {
    query, source: 'Synthetic fixture', sourceUrl: 'https://example.test/drugs',
    products: [{ drugCode: 1, brandName: product, ingredients: [], statuses: [], routes: [] }],
  } }));
  await openApp(page);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Drug Checker', exact: true }).click();
  await page.getByLabel('Drug information').fill(query);
  const request = page.waitForRequest(req => req.url().endsWith('/clinical/health-canada-drugs/search') && req.method() === 'POST');
  await page.getByRole('button', { name: 'Search Canada' }).click();
  expect((await request).postDataJSON()).toEqual({ query });
  await expect(page.getByRole('heading', { name: product })).toBeVisible();
});

async function prescriptionForm(page: Page, patient: { first: string; last: string }) {
  await page.goto('/app?view=prescriptions');
  const gate = page.getByText('Feature unavailable', { exact: true });
  const create = page.getByRole('button', { name: 'New Prescription', exact: true }).first();
  await expect(gate.or(create)).toBeVisible();
  if (await gate.isVisible()) {
    await expect(page.getByText('PrescriptionsListView', { exact: true })).toBeVisible();
    test.skip(process.env.E2E_REQUIRE_PRESCRIBING !== 'true', 'The prescription editor requires VITE_ENABLE_LEGACY_VIEWS=true.');
  }
  await create.click();
  await page.getByText('Choose a patient...', { exact: true }).click();
  await page.getByRole('option', { name: listName(patient), exact: true }).click();
  await page.locator('#medication').fill('Amoxicillin');
  const dosage = `Synthetic-${caseMarker()}`;
  await page.locator('#dosage').fill(dosage);
  await page.locator('#frequency').fill('Synthetic frequency');
  return dosage;
}

test.describe('prescribing safety @full-surface', () => {
  test('requires acknowledgment of the seeded allergy before saving, and persists the order', async ({ alicePage: page }) => {
    const dosage = await prescriptionForm(page, PATIENTS.alice[0]);
    await expect(page.getByRole('heading', { name: 'CRITICAL: Drug-Allergy Interaction' })).toBeVisible();
    await expect(page.getByText(/allergic to "Penicillin"/i)).toBeVisible();
    const save = page.getByRole('button', { name: 'Create Prescription' });
    await save.click();
    await expect(page.getByText('Allergy Acknowledgment Required', { exact: true })).toBeVisible();
    await page.getByRole('checkbox', { name: /I acknowledge this potential drug-allergy interaction/ }).check();
    await save.click();
    await expect(page.getByText(dosage, { exact: false }).first()).toBeVisible();
    await page.reload();
    await expect(page.getByText(dosage, { exact: false }).first()).toBeVisible();
  });

  test('saves without an allergy override for the seeded control patient', async ({ alicePage: page }) => {
    const dosage = await prescriptionForm(page, PATIENTS.alice[1]);
    await expect(page.getByRole('heading', { name: 'CRITICAL: Drug-Allergy Interaction' })).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: /potential drug-allergy interaction/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Create Prescription' }).click();
    await expect(page.getByText(dosage, { exact: false }).first()).toBeVisible();
  });
});
