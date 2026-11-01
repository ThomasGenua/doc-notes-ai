import { type Page } from '@playwright/test';
import { test, expect, PATIENTS, listName, openApp } from './fixtures';

/**
 * A correction written after signing has to reach the system of record.
 *
 * Signing is irreversible — a database trigger enforces it — so every
 * correction afterwards is an addendum. That much already worked and had no
 * end-to-end coverage at all: `record-integrity.spec.ts` proves a signed note
 * cannot be EDITED, and stops there, which is the half that says no. Nothing
 * exercised the half the product points people at.
 *
 * The gap that left: the handoff ledger hid its controls the moment a handoff
 * was confirmed, so a clinician who filed a note and then corrected it had a
 * chart entry the EMR did not have, no way to record having re-filed it, and a
 * screen that read "Filed in clinic EMR" the whole time.
 *
 * This drives the whole thing: sign, file, correct, notice the filed copy is
 * behind, file again, and settle.
 */

function uniqueComplaint() {
  return `Addendum ${Math.random().toString(36).slice(2, 9)}`;
}

async function writeNote(page: Page, complaint: string, body: string) {
  await page.getByRole('button', { name: 'New Note' }).first().click();
  await page.locator('#note-patient').click();
  await page.getByRole('option', { name: listName(PATIENTS.alice[0]) }).click();
  await page.locator('#chiefComplaint').fill(complaint);
  await page.locator('#notes').fill(body);
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });
}

async function fileInEmr(page: Page) {
  await page.getByRole('button', { name: 'Record export attempt' }).click();
  await expect(page.getByRole('heading', { name: 'Export attempted' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Confirm received in EMR' }).click();
}

test.describe('addenda', () => {
  test('a correction after filing re-opens the handoff and settles again', async ({
    alicePage: page,
  }) => {
    test.setTimeout(120_000);
    const complaint = uniqueComplaint();

    await openApp(page);
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await writeNote(page, complaint, 'Started on ramipril 25 mg once daily.');

    // ---- sign it ------------------------------------------------------------
    await page.getByText(complaint).first().click();
    await page.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    const signDialog = page.getByRole('dialog');
    await signDialog.getByRole('checkbox').check();
    await signDialog.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // ---- file it in the EMR -------------------------------------------------
    await fileInEmr(page);
    await expect(page.getByRole('heading', { name: 'Filed in clinic EMR' })).toBeVisible({
      timeout: 15_000,
    });
    // Nothing outstanding, so nothing is offered.
    await expect(page.getByRole('button', { name: 'Record export attempt' })).toHaveCount(0);

    // ---- correct it ---------------------------------------------------------
    await page.locator('#addendum-body').fill('Dose is ramipril 2.5 mg once daily, not 25 mg.');
    await page.locator('#addendum-reason').fill('Transcription error');
    await page.getByRole('button', { name: 'Record addendum' }).click();

    // ---- the filed copy is now behind, and the screen says so ---------------
    await expect(page.getByRole('heading', { name: /Filed in clinic EMR — amended since/ })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(/the copy in the EMR predates 1 addendum/i)).toBeVisible();
    await expect(page.getByText('Transcription error').first()).toBeVisible();
    // The signed note itself is untouched — the correction is an addendum, not
    // an edit, and the trigger would refuse anything else.
    await expect(page.getByText('Started on ramipril 25 mg once daily.').first()).toBeVisible();

    // ---- file it again ------------------------------------------------------
    await fileInEmr(page);
    await expect(page.getByRole('heading', { name: 'Filed in clinic EMR', exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(/amended since/i)).toHaveCount(0);
    await expect(page.getByText(/predates/i)).toHaveCount(0);

    // ---- and it survives a reload, so it is in Postgres ---------------------
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await page.getByRole('button').filter({ hasText: complaint }).first().click();
    await expect(page.getByRole('heading', { name: 'Filed in clinic EMR', exact: true })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText('Dose is ramipril 2.5 mg once daily, not 25 mg.').first()).toBeVisible();
  });
});
