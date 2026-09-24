import { type Page } from '@playwright/test';
import { test, expect, PATIENTS, listName, openApp, openTool } from './fixtures';

/**
 * The drug-allergy prescribing gate, driven through the browser rather than
 * exercised as a function call.
 *
 * PrescriptionFormView.checkDrugAllergyInteraction and prescribingBlocker()
 * have their own unit coverage; what neither of those can show is whether the
 * gate a clinician actually meets is the one the code implements — that the
 * warning renders, that Create Prescription is genuinely inert until the
 * checkbox is ticked, and that the prescription which finally saves survives a
 * reload. A unit test on the blocker function proves the logic; this proves
 * the logic is wired to the screen.
 *
 * Margaret Adeyemi carries a documented Penicillin allergy in the E2E seed
 * (server/scripts/seed-e2e.ts); Desmond Fairweather carries none. Amoxicillin
 * is in PrescriptionFormView's own Penicillin drug-class mapping, so it is a
 * real trigger for Margaret and — the control this spec also needs — a
 * no-op for Desmond.
 */

async function openNewPrescription(page: Page) {
  // Under Tools, which starts collapsed. Clicking the name directly only ever
  // worked when an earlier test had left Tools open in the same context.
  await openTool(page, 'Prescriptions');
  await page.getByRole('button', { name: 'New Prescription' }).first().waitFor({ timeout: 15_000 });
  await page.getByRole('button', { name: 'New Prescription' }).first().click();
  await expect(page.getByRole('heading', { name: 'New Prescription' })).toBeVisible({ timeout: 10_000 });
}

async function selectPatient(page: Page, patient: { first: string; last: string }) {
  await page.getByText('Choose a patient...').click();
  await page.getByRole('option', { name: new RegExp(`${patient.last}, ${patient.first}`) }).click();
}

/** Unique per test, so the row a later assertion finds is unambiguously this run's. */
function uniqueDosage() {
  return `500mg-e2e-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Tagged @full-surface because prescribing is not part of the pilot.
 *
 * The suite runs twice: once against the build a clinic receives, where the
 * view gate is on and most screens are absent, and once against a build with
 * VITE_ENABLE_ALL_VIEWS set. This spec reaches the prescription form through
 * the sidebar, so it belongs to the second run. Gating it out of the E2E
 * entirely would have deleted a drug-allergy interaction test, which is not a
 * trade worth making; running the whole suite against the full surface, which
 * is what happened before, meant nothing ever exercised what ships.
 */
test.describe('drug-allergy prescribing gate @full-surface', () => {
  test('warns, blocks the save, then records the override once acknowledged', async ({ alicePage: page }) => {
    await openApp(page);
    await openNewPrescription(page);
    await selectPatient(page, PATIENTS.alice[0]); // Margaret Adeyemi — Penicillin allergy

    await page.locator('#medication').fill('Amoxicillin');
    await expect(page.getByText('CRITICAL: Drug-Allergy Interaction')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/allergic to "Penicillin"/i)).toBeVisible();

    const dosage = uniqueDosage();
    await page.locator('#dosage').fill(dosage);
    await page.locator('#frequency').fill('Three times daily');

    // The blocked attempt. Asserted by staying on the form rather than by
    // catching the toast — a toast that has already faded by the time the
    // assertion runs would let a real regression (the gate silently not
    // gating) read as a pass.
    await page.getByRole('button', { name: 'Create Prescription' }).click();
    await page.waitForTimeout(500);
    await expect(page.getByRole('heading', { name: 'New Prescription' })).toBeVisible();
    await expect(page.getByText(dosage)).toHaveCount(0);

    // Acknowledge and save.
    await page.locator('#allergy-ack').click();
    await page.getByRole('button', { name: 'Create Prescription' }).click();
    await expect(page.getByText(dosage).first()).toBeVisible({ timeout: 15_000 });

    // Reload — the assertion that this reached Postgres, not only local state.
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Prescriptions' }).first().click();
    await expect(page.getByText(dosage).first()).toBeVisible({ timeout: 15_000 });
  });

  test('stays quiet for a patient with no documented allergy', async ({ alicePage: page }) => {
    // The false-positive check. A gate that fires for everyone gets clicked
    // through without being read, which is a worse safety property than no
    // gate at all — so this is not a redundant mirror of the first test.
    await openApp(page);
    await openNewPrescription(page);
    await selectPatient(page, PATIENTS.alice[1]); // Desmond Fairweather — no allergies

    await page.locator('#medication').fill('Amoxicillin');
    await page.waitForTimeout(500);
    await expect(page.getByText('CRITICAL: Drug-Allergy Interaction')).toHaveCount(0);

    // And the save proceeds without needing to touch an acknowledgment box —
    // there is no allergy-ack checkbox on screen to click.
    await expect(page.locator('#allergy-ack')).toHaveCount(0);
    const dosage = uniqueDosage();
    await page.locator('#dosage').fill(dosage);
    await page.locator('#frequency').fill('Once daily');
    await page.getByRole('button', { name: 'Create Prescription' }).click();
    await expect(page.getByText(dosage).first()).toBeVisible({ timeout: 15_000 });
  });
});
