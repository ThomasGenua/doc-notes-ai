import { type Page } from '@playwright/test';
import { test, expect, PATIENTS, listName, openApp } from './fixtures';

/**
 * Signed notes stay signed, and patients are archived rather than erased.
 *
 * The clinic-day and scribe specs already click Approve and look for the
 * Approved badge. This spec is the other half: after that save, the editor
 * must not still offer Save Note / Delete, and the patient list must not
 * claim it will permanently delete charts.
 */

function uniqueComplaint() {
  return `Integrity ${Math.random().toString(36).slice(2, 9)}`;
}

function uniquePatient(label: string) {
  return { first: 'Archive', last: `${label}-${Math.random().toString(36).slice(2, 9)}` };
}

async function writeNote(page: Page, complaint: string, body: string) {
  await page.getByRole('button', { name: 'New Note' }).first().click();
  // A chart, not a typed name. The note form used to take the patient as free
  // text and store no patient_id at all, so the note landed on nobody's record.
  await page.locator('#note-patient').click();
  await page.getByRole('option', { name: listName(PATIENTS.alice[0]) }).click();
  await page.locator('#chiefComplaint').fill(complaint);
  await page.locator('#notes').fill(body);
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });
}

test.describe('record integrity', () => {
  test('an approved note cannot be edited or deleted', async ({ alicePage: page }) => {
    test.setTimeout(60_000);
    const complaint = uniqueComplaint();

    await openApp(page);
    await page.getByRole('button', { name: 'Notes', exact: true }).first().click();
    await writeNote(page, complaint, 'Signed-lock follow-up. Continue current management.');

    await page.getByText(complaint).first().click();
    await page.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    // Signing is a confirmed act now: the dialog reads back who is being signed
    // for, and its button stays disabled until the clinician attests. Scoped to
    // the dialog because the trigger behind it carries the same name.
    const signDialog = page.getByRole('dialog');
    await expect(signDialog.getByText(/locks this note permanently/i)).toBeVisible();
    await signDialog.getByRole('checkbox').check();
    await signDialog.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: 'Notes', exact: true }).first().click();
    await page.getByText(complaint).first().click();
    await expect(page.getByText(/signed and cannot be edited/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Save Note' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sign and lock', exact: true })).toHaveCount(0);
    await expect(page.getByTitle('Download Note PDF')).toBeVisible();
  });

  test('patient archive does not claim the chart is permanently deleted', async ({ alicePage: page }) => {
    test.setTimeout(60_000);
    const patient = uniquePatient('Hold');

    await openApp(page);
    await page.getByRole('button', { name: 'Patients' }).first().click();
    await page.getByRole('button', { name: 'Add Patient' }).first().click();
    await page.locator('#firstName').fill(patient.first);
    await page.locator('#lastName').fill(patient.last);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(listName(patient)).first()).toBeVisible({ timeout: 15_000 });

    // By the row's own name. The first checkbox inside "a div containing this
    // name" is Select all, which archived every patient on the list.
    await page.getByRole('checkbox', { name: `Select ${listName(patient)}`, exact: true }).click();
    await expect(page.getByRole('button', { name: 'Archive (1)' })).toBeVisible();
    await page.getByRole('button', { name: /Archive \(/ }).click();
    await expect(page.getByText(/permanently delete/i)).toHaveCount(0);
    await expect(page.getByText(/not a deletion/i)).toBeVisible();
    await page.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page.getByText(listName(patient))).toHaveCount(0);
  });
});
