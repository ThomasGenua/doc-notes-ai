import type { Page } from '@playwright/test';
import { test, expect, openApp, PATIENTS } from './fixtures';

/**
 * Prescriptions, lab results, immunizations and tasks, on a phone.
 *
 * Tagged @full-surface: none of these screens is in the pilot build. Each test
 * writes a record, reloads, and checks what came back — the defects this pins
 * were all invisible until the row was read again: a new prescription read
 * "0 refills left" because refills_remaining is never set on insert, a dose
 * given on the 10th was listed on the 9th, and a potassium of 6.8 against
 * "3.5-5.0" saved without its abnormal flag.
 */

const PHONE = { width: 393, height: 851 };

async function fromMenu(page: Page, label: string) {
  await page.getByRole('button', { name: 'Open menu' }).click();
  const menu = page.getByRole('dialog').last();
  const tools = menu.getByRole('button', { name: 'Tools', exact: true });
  if ((await tools.count()) && (await tools.getAttribute('aria-expanded')) !== 'true') await tools.click();
  await menu.getByRole('button', { name: label, exact: true }).first().click();
}

async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const clipped = await page.evaluate(() => (Array.from(document.querySelectorAll('main *')) as HTMLElement[])
    .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1 && el.getBoundingClientRect().width > 0)
    .map((el) => el.tagName));
  expect(clipped).toEqual([]);
}

async function reloadTo(page: Page, label: string) {
  await page.reload();
  await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
  await fromMenu(page, label);
}

const unique = () => Math.random().toString(36).slice(2, 8);
const patient = PATIENTS.alice[1]; // Desmond Fairweather: no allergies, so no prescribing gate.

test.describe('clinical record screens on a phone @full-surface', () => {
  test('a new prescription keeps the refills it was written with and records a refill once', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await openApp(page);

    await fromMenu(page, 'Prescriptions');
    await page.getByRole('button', { name: 'New Prescription' }).first().click();
    await expect(page.getByRole('heading', { name: 'New Prescription' })).toBeVisible();
    await noSidewaysScroll(page);
    await page.getByText('Choose a patient...').click();
    await page.getByRole('option', { name: `${patient.last}, ${patient.first}` }).click();
    const medication = `Refillol-${unique()}`;
    await page.locator('#medication').fill(medication);
    await page.locator('#dosage').fill('10mg');
    await page.locator('#frequency').fill('Once daily');
    await page.getByRole('combobox', { name: 'Refills' }).click();
    await page.getByRole('option', { name: '2', exact: true }).click();
    const pgxAck = page.locator('#pgx-unavailable-ack');
    if (await pgxAck.isVisible()) await pgxAck.click();
    await page.getByRole('button', { name: 'Create Prescription' }).click();

    const row = () => page.locator('div.rounded-xl').filter({ hasText: medication });
    await expect(row()).toContainText('2 refills authorized', { timeout: 15_000 });
    await expect(row()).toContainText('Active');
    // A recorded refill goes through the narrow database writer: it decrements
    // the remaining count and stamps the refill date; the issued order stays.
    await row().getByRole('button', { name: 'Record refill' }).click();
    const dialog = page.getByRole('dialog').last();
    await expect(dialog.getByRole('heading', { name: 'Record refill' })).toBeVisible();
    await expect(dialog).toContainText('Refills remaining: 2');
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: 'Save refill record' }).click();
    await expect(dialog).toContainText('Refill recorded. The issued prescription is unchanged.', { timeout: 15_000 });
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(row()).toContainText('1 refill authorized', { timeout: 15_000 });
    await expect(row()).toContainText('Last refill');
    await noSidewaysScroll(page);

    await reloadTo(page, 'Prescriptions');
    await expect(row()).toContainText('1 refill authorized', { timeout: 15_000 });
  });
  test('a lab value outside its reference range is flagged abnormal before it is saved', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await openApp(page);

    await fromMenu(page, 'Lab Results');
    await expect(page.getByRole('heading', { name: 'Lab Results', exact: true })).toBeVisible();
    await noSidewaysScroll(page);
    await page.getByRole('button', { name: 'Add Lab Result' }).first().click();
    await page.getByRole('combobox', { name: 'Patient' }).click();
    await page.getByRole('option', { name: `${patient.first} ${patient.last}` }).click();
    const testName = `Potassium-${unique()}`;
    await page.locator('#lab-test-name').fill(testName);
    await page.locator('#lab-range').fill('3.5-5.0');
    await page.locator('#lab-value').fill('6.8');
    await expect(page.getByRole('switch', { name: 'Abnormal Result' })).toBeChecked();
    await noSidewaysScroll(page);
    await page.getByRole('button', { name: 'Save Result' }).click();

    await expect(page.getByRole('heading', { name: 'Lab Results' })).toBeVisible({ timeout: 15_000 });
    await reloadTo(page, 'Lab Results');
    const row = page.locator('div.py-3').filter({ hasText: testName });
    await expect(row.getByLabel('Abnormal')).toBeVisible({ timeout: 15_000 });
    await noSidewaysScroll(page);
  });

  test('an immunization keeps the day it was given, and deleting one asks first', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await openApp(page);

    await fromMenu(page, 'Immunizations');
    await page.getByRole('button', { name: 'Add Immunization' }).first().click();
    await expect(page.getByRole('heading', { name: 'Add Immunization' })).toBeVisible();
    await noSidewaysScroll(page);
    await page.getByRole('combobox', { name: 'Select Patient' }).click();
    await page.getByRole('option', { name: `${patient.first} ${patient.last}` }).click();
    const vaccine = `Tdap-${unique()}`;
    await page.locator('#imm-vaccine-name').fill(vaccine);
    await page.locator('#imm-administered').fill('2026-03-10');
    // A next dose on or before this one is refused.
    await page.locator('#imm-next-dose').fill('2026-03-01');
    await expect(page.getByRole('alert').filter({ hasText: 'next dose must be due after' })).toBeVisible();
    await page.locator('#imm-next-dose').fill('2036-03-10');
    await page.getByRole('button', { name: 'Save', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'Immunizations' })).toBeVisible({ timeout: 15_000 });
    await reloadTo(page, 'Immunizations');
    const card = page.locator('div.rounded-lg, div.rounded-xl').filter({ hasText: vaccine }).last();
    await expect(card).toContainText('Mar 10, 2026', { timeout: 15_000 });
    await noSidewaysScroll(page);

    // Opening and saving without a change must not move the date.
    await card.click();
    await expect(page.locator('#imm-administered')).toHaveValue('2026-03-10');
    await page.getByRole('button', { name: 'Delete immunization' }).click();
    await expect(page.getByRole('alertdialog')).toContainText('cannot be undone');
    await page.getByRole('button', { name: 'Keep it' }).click();
    await page.getByRole('button', { name: 'Update' }).click();
    await expect(page.getByRole('heading', { name: 'Immunizations' })).toBeVisible({ timeout: 15_000 });
    await reloadTo(page, 'Immunizations');
    await expect(page.locator('div.rounded-lg, div.rounded-xl').filter({ hasText: vaccine }).last()).toContainText('Mar 10, 2026', { timeout: 15_000 });
  });

  test('a task is created, listed and fits the screen', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await openApp(page);

    await fromMenu(page, 'Tasks');
    await page.getByRole('button', { name: 'New Task' }).first().click();
    await noSidewaysScroll(page);
    const title = `Call back ${unique()}`;
    await page.locator('#task-title').fill(title);
    await page.getByRole('combobox', { name: 'Select Patient' }).click();
    await page.getByRole('option', { name: `${patient.first} ${patient.last}` }).click();
    await page.getByRole('button', { name: 'Create Task' }).click();

    await expect(page.getByRole('heading', { name: 'Tasks', level: 1 })).toBeVisible({ timeout: 15_000 });
    await reloadTo(page, 'Tasks');
    await expect(page.getByText(title)).toBeVisible({ timeout: 15_000 });
    await noSidewaysScroll(page);
  });
});
