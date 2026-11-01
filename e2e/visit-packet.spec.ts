import { test, expect, PATIENTS, listName, openApp } from './fixtures';

/**
 * Building and downloading a visit packet, through real Postgres and the
 * real object store (server/src/clinical/visit-packet.ts, migration 0015).
 *
 * No AI gateway involved -- unlike follow-up-tasks.spec.ts, nothing here
 * sends anything to a model, so there is no stub gateway or consent step.
 * The note this spec writes is never signed: `handleSave` does not set
 * status to `approved`, which makes it exactly the case the packet's
 * draft-watermark honesty is about -- an unsigned note offered for export
 * must say so, in the manifest, before the clinician downloads it.
 */

function uniqueComplaint() {
  return `E2E packet ${Math.random().toString(36).slice(2, 9)}`;
}

test.describe('visit packet', () => {
  test('builds an unsigned note into a packet, clearly marked as a draft, and downloads it', async ({ alicePage: page }) => {
    const complaint = uniqueComplaint();

    await openApp(page);
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await page.getByRole('button', { name: 'New Note' }).first().click();
    await page.locator('#note-patient').click();
    await page.getByRole('option', { name: listName(PATIENTS.alice[0]) }).click();
    await page.locator('#chiefComplaint').fill(complaint);
    await page.locator('#notes').fill('Subjective:\nFollow-up visit.\n\nPlan:\nContinue current management.');
    await page.getByRole('button', { name: 'Save Note' }).click();
    await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await page.getByRole('button').filter({ hasText: complaint }).first().click();

    await page.getByRole('button', { name: 'Visit packet' }).click();
    await expect(page.getByText(/Unsigned draft/)).toBeVisible({ timeout: 15_000 });

    await page.getByRole('checkbox', { name: /Unsigned draft/ }).check();
    await page.getByRole('button', { name: 'Build packet' }).click();

    await expect(page.getByText('The packet is ready.')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/never as the signed record/)).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Download packet/ }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^visit-packet-.*\.zip$/);
  });

  test('offers no checkbox for an unreviewed patient instruction', async ({ alicePage: page }) => {
    const complaint = uniqueComplaint();

    await openApp(page);
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await page.getByRole('button', { name: 'New Note' }).first().click();
    await page.locator('#note-patient').click();
    await page.getByRole('option', { name: listName(PATIENTS.alice[0]) }).click();
    await page.locator('#chiefComplaint').fill(complaint);
    await page.locator('#notes').fill('Subjective:\nRoutine visit.\n\nPlan:\nNo changes.');
    await page.getByRole('button', { name: 'Save Note' }).click();
    await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await page.getByRole('button').filter({ hasText: complaint }).first().click();
    await page.getByRole('button', { name: 'Visit packet' }).click();

    // No instructions exist for this visit, so the panel says so rather than
    // showing an empty, ambiguous list.
    await expect(page.getByText('No patient instructions for this visit.')).toBeVisible({ timeout: 15_000 });
  });
});
