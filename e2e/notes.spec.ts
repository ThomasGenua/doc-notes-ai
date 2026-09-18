import { type Page } from '@playwright/test';
import { test, expect, PATIENTS, listName, openApp } from './fixtures';

/**
 * Write a clinical note and confirm it is still there after a reload.
 *
 * The reload is the assertion. A note that renders after saving proves the
 * component updated its own state; a note that survives a reload proves it
 * reached Postgres. Those are different claims, and only the second is what a
 * clinician is relying on when they close the laptop.
 */

function uniqueComplaint() {
  return `E2E follow-up ${Math.random().toString(36).slice(2, 9)}`;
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

test.describe('clinical notes', () => {
  test('a saved note survives a reload', async ({ alicePage: page }) => {
    const complaint = uniqueComplaint();

    await openApp(page);
    await writeNote(page, complaint, 'Patient reports improvement. Continue current management.');

    await page.reload();
    await expect(page.getByText('Hello, Dr.')).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: 'Notes', exact: true }).first().click();
    await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });
  });

  test('does not show one clinician another clinician\'s notes', async ({
    alicePage,
    bobPage,
  }) => {
    const complaint = uniqueComplaint();

    await openApp(alicePage);
    await writeNote(alicePage, complaint, 'Alice-only content.');

    await openApp(bobPage);
    await bobPage.getByRole('button', { name: 'Notes', exact: true }).first().click();

    // Waits for the view to be up before asserting an absence, so a page that
    // simply has not rendered yet cannot pass as isolation.
    await expect(bobPage.getByRole('button', { name: 'New Note' }).first()).toBeVisible();
    await expect(bobPage.getByText(complaint)).toHaveCount(0);
  });
});
