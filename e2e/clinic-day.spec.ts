import type { Page } from '@playwright/test';
import { test, expect, caseMarker, finalizeNote, nav, noteRow, openApp, PATIENTS } from './fixtures';

async function openCalendar(page: Page) {
  await openApp(page);
  await nav(page, 'Schedule').click();
  await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^day$/i }).click();
}

async function setTime(page: Page, time: string) {
  await page.getByRole('combobox', { name: 'Time', exact: true }).click();
  await page.getByRole('option', { name: time, exact: true }).click();
}

async function saveSlot(page: Page, action: string, requiresOverlap = false) {
  const dialog = page.getByRole('dialog');
  const conflict = dialog.getByText('Scheduling conflict', { exact: true });
  await dialog.getByRole('button', { name: action, exact: true }).click();
  if (requiresOverlap) await expect(conflict).toBeVisible();
  else await expect.poll(async () => !(await dialog.isVisible()) || await conflict.isVisible()).toBe(true);
  if (await conflict.isVisible()) {
    await dialog.getByRole('checkbox', { name: 'Allow this intentional overlap' }).check();
    await dialog.getByRole('button', { name: action, exact: true }).click();
  }
  await expect(dialog).toBeHidden();
}

async function book(page: Page, label: string, time: string, requiresOverlap = false) {
  await page.getByRole('button', { name: 'New Appointment', exact: true }).click();
  await page.getByLabel('Label (optional)', { exact: true }).fill(label);
  await setTime(page, time);
  await saveSlot(page, 'Book Appointment', requiresOverlap);
  await expect(page.getByTitle(`${label} · ${time}`, { exact: true })).toBeVisible();
}

async function openQueue(page: Page) {
  await page.getByRole('button', { name: 'Today’s visit queue' }).click();
  await expect(page.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible();
}

test.describe('V1 schedule and visit queue', () => {
  test.describe.configure({ timeout: 90_000 });

  test('checks in a booking, links a reference and completes the visit by finalizing its note', async ({ alicePage: page }) => {
    const label = caseMarker();
    await openCalendar(page);
    await book(page, label, '9:00 AM');
    await openQueue(page);
    const appointment = page.getByRole('region', { name: 'Visit queue' }).getByRole('button', { name: new RegExp(label) });
    const row = appointment.locator('..');
    await row.getByRole('button', { name: 'Check In', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Confirm Check-In' }).click();
    await expect(row.getByText('Checked In', { exact: true })).toBeVisible();
    await page.reload();
    await expect(row.getByText('Checked In', { exact: true })).toBeVisible();
    await page.goto('/app?view=day-closeout');
    await expect(page.getByRole('button', { name: new RegExp(label) })).toBeVisible();
    await nav(page, 'Schedule').click();
    await openQueue(page);
    await row.getByRole('button', { name: 'Start Encounter' }).click();
    const ref = caseMarker();
    const dialog = page.getByRole('dialog', { name: 'New Consultation' });
    await dialog.getByLabel('Patient ID / MRN').fill(ref);
    await dialog.getByRole('button', { name: 'Start Consultation' }).click();
    await expect(page.getByText('Ref ' + ref, { exact: false })).toBeVisible();
    await page.getByRole('checkbox', { name: /express verbal consent/i }).check();
    await page.getByRole('textbox', { name: 'Transcript', exact: true }).fill('Synthetic scheduled encounter for ' + ref + '.');
    await page.getByRole('button', { name: 'Approve speaker draft' }).click();
    await page.getByRole('button', { name: 'Save consultation' }).click();
    await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();
    await nav(page, 'Notes').click();
    await noteRow(page, ref).click();
    await finalizeNote(page, ref);
    await nav(page, 'Schedule').click();
    await openQueue(page);
    await expect(row.getByText('Completed', { exact: true })).toBeVisible();
  });

  test('both doctors see their own bookings and cannot see each other’s', async ({ alicePage, bobPage }) => {
    const alice = caseMarker();
    const bob = caseMarker();
    await openCalendar(alicePage);
    await book(alicePage, alice, '11:00 AM');
    await openCalendar(bobPage);
    await book(bobPage, bob, '11:00 AM');
    await expect(bobPage.getByTitle(`${alice} · 11:00 AM`)).toHaveCount(0);
    await openCalendar(alicePage);
    await expect(alicePage.getByTitle(`${alice} · 11:00 AM`)).toBeVisible();
    await expect(alicePage.getByTitle(`${bob} · 11:00 AM`)).toHaveCount(0);
  });

  test('requires an explicit overbook, reschedules, and excludes a cancelled visit from the queue', async ({ alicePage: page }) => {
    const first = caseMarker();
    const second = caseMarker();
    await openCalendar(page);
    await book(page, first, '1:00 PM');
    await book(page, second, '1:00 PM', true);
    await page.getByTitle(`${second} · 1:00 PM`).click();
    await expect(page.getByRole('dialog', { name: 'Manage Appointment' })).toBeVisible();
    await setTime(page, '1:30 PM');
    await saveSlot(page, 'Save Changes');
    await page.getByTitle(`${second} · 1:30 PM`).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel Appointment' }).click();
    await expect(page.getByTitle(`${second} · 1:30 PM`)).toHaveClass(/line-through/);
    await openQueue(page);
    const queue = page.getByRole('region', { name: 'Visit queue' });
    await expect(queue.getByRole('button', { name: new RegExp(first) })).toBeVisible();
    await expect(queue.getByRole('button', { name: new RegExp(second) })).toHaveCount(0);
  });

  test('stores a synthetic vital reading and retrieves it on reload', async ({ alicePage: page }) => {
    const marker = caseMarker();
    const patient = PATIENTS.alice[1];
    const name = patient.first + ' ' + patient.last;
    await page.goto('/app?view=vitals');
    await page.getByRole('button', { name: 'Record Vitals' }).click();
    await page.getByRole('combobox', { name: 'Patient', exact: true }).click();
    await page.getByRole('option', { name, exact: true }).click();
    await page.getByLabel('Heart Rate', { exact: true }).fill('72');
    await page.getByPlaceholder('Additional observations or notes...').fill(marker);
    await page.getByRole('button', { name: 'Save Vitals' }).click();
    await expect(page.getByRole('heading', { name: 'Vital Signs', exact: true })).toBeVisible();
    const loaded = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/data/vitals'));
    await page.reload();
    const result = await loaded;
    expect(result.ok()).toBe(true);
    const rows = await result.json() as Array<{ notes: string; heart_rate: number; patient_name: string }>;
    expect(rows.some(row => row.notes === marker && row.heart_rate === 72 && row.patient_name === name)).toBe(true);
    await expect(page.getByText('72 bpm', { exact: true }).first()).toBeVisible();
  });

  test('day at a glance shows the booking made in the calendar', async ({ alicePage: page }) => {
    const label = caseMarker();
    await openCalendar(page);
    await book(page, label, '2:00 PM');
    await openQueue(page);
    const grid = page.getByText('Day at a glance', { exact: true }).locator('../..');
    await expect(grid.getByText(label, { exact: true })).toBeVisible();
  });
});
