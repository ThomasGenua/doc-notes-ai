import { type Page } from '@playwright/test';
import { test, expect, listName, openApp } from './fixtures';

/**
 * The clinic-day screens the pilot just opened: today's book-and-check-in,
 * vitals, and the chart's AI-consent card.
 *
 * Each test creates its own patient. Sharing one would couple them to an
 * execution order, and a failure that looks like "the appointment vanished"
 * would actually be "the earlier test never created the person".
 */

function uniquePatient(label: string) {
  return { first: 'Clinic', last: `${label}-${Math.random().toString(36).slice(2, 9)}` };
}

async function createPatient(page: Page, p: { first: string; last: string }) {
  await page.getByRole('button', { name: 'Patients' }).first().click();
  await page.getByRole('button', { name: 'Add Patient' }).first().click();
  await page.locator('#firstName').fill(p.first);
  await page.locator('#lastName').fill(p.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(p)).first()).toBeVisible({ timeout: 15_000 });
}

async function selectOption(page: Page, placeholder: string, option: string) {
  await page.getByText(placeholder, { exact: true }).click();
  await page.getByRole('option', { name: option }).click();
}

test.describe('daily schedule', () => {
  test('a booked visit is on the day, check-in sticks, and both survive a reload', async ({
    alicePage: page,
  }) => {
    test.setTimeout(60_000);
    const patient = uniquePatient('Booked');
    const displayName = `${patient.first} ${patient.last}`;

    await openApp(page);
    await createPatient(page, patient);

    await page.getByRole('button', { name: 'Daily Schedule' }).first().click();
    await expect(page.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'New Appointment' }).click();
    await selectOption(page, 'Choose a patient...', listName(patient));
    await page.getByRole('button', { name: 'Book Appointment' }).click();

    await expect(page.getByText(displayName).first()).toBeVisible({ timeout: 15_000 });

    await page
      .locator('div')
      .filter({ hasText: displayName })
      .getByRole('button', { name: 'Check In' })
      .first()
      .click();
    await page.getByRole('button', { name: 'Confirm Check-In' }).click();
    await expect(page.getByText('Checked In').first()).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Daily Schedule' }).first().click();
    await expect(page.getByText(displayName).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Checked In').first()).toBeVisible();
  });

  test("does not show one clinician another clinician's appointment", async ({
    alicePage,
    bobPage,
  }) => {
    test.setTimeout(60_000);
    const patient = uniquePatient('Private');
    const displayName = `${patient.first} ${patient.last}`;

    await openApp(alicePage);
    await createPatient(alicePage, patient);
    await alicePage.getByRole('button', { name: 'Daily Schedule' }).first().click();
    await expect(alicePage.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });
    await alicePage.getByRole('button', { name: 'New Appointment' }).click();
    await selectOption(alicePage, 'Choose a patient...', listName(patient));
    await alicePage.getByRole('button', { name: 'Book Appointment' }).click();
    await expect(alicePage.getByText(displayName).first()).toBeVisible({ timeout: 15_000 });

    await openApp(bobPage);
    await bobPage.getByRole('button', { name: 'Daily Schedule' }).first().click();
    await expect(bobPage.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });
    await expect(bobPage.getByText(displayName), `${displayName} is not Bob's appointment`).toHaveCount(0);
  });
});

test.describe('vitals', () => {
  test('a recorded set reaches the list and survives a reload', async ({ alicePage: page }) => {
    test.setTimeout(60_000);
    const patient = uniquePatient('Vitals');
    const displayName = `${patient.first} ${patient.last}`;

    await openApp(page);
    await createPatient(page, patient);

    await page.getByRole('button', { name: 'Vitals' }).first().click();
    await expect(page.getByRole('heading', { name: 'Vital Signs' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Record Vitals' }).click();
    await expect(page.getByRole('heading', { name: 'Record Vitals' })).toBeVisible({ timeout: 10_000 });

    await selectOption(page, 'Choose a patient...', displayName);
    await page.locator('#bloodPressureSystolic').fill('128');
    await page.locator('#bloodPressureDiastolic').fill('76');
    await page.locator('#heartRate').fill('72');
    await page.getByRole('button', { name: 'Save Vitals' }).click();

    await expect(page.getByText(displayName).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('128/76').first()).toBeVisible();

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Vitals' }).first().click();
    await expect(page.getByText(displayName).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('128/76').first()).toBeVisible();
  });
});

test.describe('chart AI consent', () => {
  test('consent recorded on the chart is still there after a reload', async ({ alicePage: page }) => {
    test.setTimeout(60_000);
    const patient = uniquePatient('Consent');

    await openApp(page);
    await createPatient(page, patient);
    await page.getByText(listName(patient)).first().click();
    await expect(page.getByText('No AI processing consent on file')).toBeVisible({ timeout: 15_000 });

    await page.getByRole('checkbox', { name: /I have obtained/i }).check();
    await expect(page.getByText(/Consent recorded/)).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Patients' }).first().click();
    await page.getByText(listName(patient)).first().click();
    await expect(page.getByText(/Consent recorded/)).toBeVisible({ timeout: 15_000 });
  });
});
