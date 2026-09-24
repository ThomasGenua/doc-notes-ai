import { type Page } from '@playwright/test';
import { test, expect, openApp } from './fixtures';

/**
 * Clinic-day schedule: book / check-in / overlap without a Patients page.
 * GPTDoc appointments no longer collect patient names.
 */

function uniqueLabel(label: string) {
  return `${label}-${Math.random().toString(36).slice(2, 9)}`;
}

async function selectBookTime(page: Page, label: string) {
  await page.locator('#book-time').click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

/** Leftover visits from earlier runs sit on today's grid. Confirm the overlap so the book still lands. */
async function bookEvenIfOverlap(page: Page) {
  await page.getByRole('button', { name: 'Book Appointment' }).click();
  const conflict = page.getByText('Scheduling conflict');
  try {
    await conflict.waitFor({ state: 'visible', timeout: 2_000 });
    await page.getByRole('checkbox', { name: 'Allow this intentional overlap' }).check();
    await page.getByRole('button', { name: 'Book Appointment' }).click();
  } catch {
    // No conflict — the insert already succeeded.
  }
}

async function openSchedule(page: Page) {
  await page.getByRole('button', { name: 'Daily Schedule' }).first().click();
  await expect(page.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });
}

async function bookVisit(page: Page, label: string, timeLabel?: string) {
  await page.getByRole('button', { name: 'New Appointment' }).click();
  await page.locator('#book-label').fill(label);
  if (timeLabel) await selectBookTime(page, timeLabel);
  await bookEvenIfOverlap(page);
  await expect(page.getByText(label).first()).toBeVisible({ timeout: 15_000 });
}

test.describe('daily schedule', () => {
  test('a booked visit is on the day, check-in sticks, and both survive a reload', async ({
    alicePage: page,
  }) => {
    test.setTimeout(60_000);
    const label = uniqueLabel('Booked');

    await openApp(page);
    await openSchedule(page);
    await bookVisit(page, label);

    await page
      .locator('div')
      .filter({ hasText: label })
      .getByRole('button', { name: 'Check In' })
      .first()
      .click();
    await page.getByRole('button', { name: 'Confirm Check-In' }).click();
    await expect(page.getByText('Checked In').first()).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await expect(page.getByText('Hello, Dr.')).toBeVisible({ timeout: 20_000 });
    await openSchedule(page);
    await expect(page.getByText(label).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Checked In').first()).toBeVisible();
  });

  test("does not show one clinician another clinician's appointment", async ({
    alicePage,
    bobPage,
  }) => {
    test.setTimeout(60_000);
    const label = uniqueLabel('Private');

    await openApp(alicePage);
    await openSchedule(alicePage);
    await bookVisit(alicePage, label, '11:00 AM');

    await openApp(bobPage);
    await openSchedule(bobPage);
    await expect(bobPage.getByText(label), `${label} is not Bob's appointment`).toHaveCount(0);
  });

  test('warns on overlap, allows an explicit overbook, reschedules and cancels', async ({
    alicePage: page,
  }) => {
    test.setTimeout(90_000);
    const first = uniqueLabel('ConflictA');
    const second = uniqueLabel('ConflictB');

    await openApp(page);
    await openSchedule(page);

    await bookVisit(page, first, '1:00 PM');

    await page.getByRole('button', { name: 'New Appointment' }).click();
    await page.locator('#book-label').fill(second);
    await selectBookTime(page, '1:00 PM');
    await page.getByRole('button', { name: 'Book Appointment' }).click();
    await expect(page.getByText('Scheduling conflict')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('checkbox', { name: 'Allow this intentional overlap' }).check();
    await page.getByRole('button', { name: 'Book Appointment' }).click();
    await expect(page.getByText(second).first()).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: second }).click();
    await expect(page.getByRole('heading', { name: 'Manage Appointment' })).toBeVisible();
    await selectBookTime(page, '1:30 PM');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByText(second).first()).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: second }).click();
    await page.getByRole('button', { name: 'Cancel Appointment' }).click();
    await expect(page.getByText(second)).toHaveCount(0);
  });

  test('day-at-a-glance calendar shows booked visit blocks', async ({ alicePage: page }) => {
    test.setTimeout(60_000);
    const label = uniqueLabel('Glance');
    await openApp(page);
    await openSchedule(page);
    await bookVisit(page, label, '2:00 PM');
    await expect(page.getByRole('heading', { name: 'Day at a glance' })).toBeVisible();
    await expect(page.getByText(label).first()).toBeVisible();
  });
});

test.describe.skip('end-of-day and scribe from schedule', () => {
  // Previously depended on Patients chart linkage; consultations start from Consultations in V1.
  test('placeholder', async () => {});
});

test.describe.skip('vitals', () => {
  test('placeholder', async () => {});
});

test.describe.skip('chart AI consent', () => {
  test('placeholder', async () => {});
});
