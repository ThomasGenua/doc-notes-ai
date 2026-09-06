import { type Page } from '@playwright/test';
import { test, expect, listName, openApp } from './fixtures';

/**
 * Finishing a day: an encounter that is not finished, worked to done through
 * the screen that found it.
 *
 * The chain asserted here is the one a clinician actually walks: the screen
 * names what is outstanding, the row opens the exact record, the work is done
 * there, and the row is gone when they come back — while everything else that
 * was outstanding is still there.
 *
 * TWO TESTS, BECAUSE ONE LEG NEEDS OBJECT STORAGE
 *
 * Recovering interrupted audio fetches the flushed segments from the clinical
 * bucket and transcribes them. CI runs MinIO alongside the suite, so the
 * second test exercises that; a developer machine without it will fail at the
 * recovery step for the same reason e2e/scribe.spec.ts's playback test does.
 * The first test covers the whole workflow without audio and is the one that
 * runs anywhere.
 */

const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR;

async function shot(page: Page, name: string) {
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
}

function uniquePatient(label: string) {
  return { first: 'Finish', last: `${label}-${Math.random().toString(36).slice(2, 9)}` };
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

/** Book the patient, check them in, and start the encounter. */
async function seePatient(page: Page, patient: { first: string; last: string }, time: string) {
  const displayName = `${patient.first} ${patient.last}`;
  await page.getByRole('button', { name: 'Daily Schedule' }).first().click();
  await expect(page.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'New Appointment' }).click();
  await selectOption(page, 'Choose a patient...', listName(patient));
  await page.locator('#book-time').click();
  await page.getByRole('option', { name: time, exact: true }).click();
  await bookEvenIfOverlap(page);
  await expect(page.getByText(displayName).first()).toBeVisible({ timeout: 15_000 });

  const row = page
    .locator('div')
    .filter({ has: page.getByRole('button', { name: displayName, exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'Check In' }) })
    .last();
  await row.getByRole('button', { name: 'Check In' }).click();
  await page.getByRole('button', { name: 'Confirm Check-In' }).click();
  await expect(page.getByText(`${displayName} has been checked in.`, { exact: true })).toBeVisible({
    timeout: 15_000,
  });
}

async function openFinishMyDay(page: Page) {
  await page.getByRole('button', { name: 'End of Day' }).first().click();
  await expect(page.getByRole('heading', { name: 'Finish my day', level: 1 })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText('Checking the day…')).toHaveCount(0, { timeout: 20_000 });
}

/** The row for one patient, whatever stage it is at. */
function rowFor(page: Page, displayName: string) {
  return page.getByRole('button', { name: new RegExp(`^${displayName},`) });
}

/**
 * One patient can have more than one row — a visit and a recording that was
 * never linked to it are two encounters until somebody says otherwise, which
 * is the point. Scoped by stage where that is the case.
 */
function rowAtStage(page: Page, displayName: string, stage: RegExp) {
  return page
    .getByRole('button', { name: new RegExp(`^${displayName},`) })
    .filter({ has: page.locator(':scope') })
    .and(page.getByRole('button', { name: stage }));
}

test.describe('finish my day', () => {
  test('finds an undocumented visit, and clears it only when it is truly done', async ({
    alicePage: page,
  }) => {
    test.setTimeout(240_000);
    const seen = uniquePatient('Seen');
    const other = uniquePatient('Other');
    const seenName = `${seen.first} ${seen.last}`;
    const otherName = `${other.first} ${other.last}`;
    const id = `CASE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

    await openApp(page);
    await createPatient(page, seen);
    await createPatient(page, other);

    // Two patients seen, neither documented. The second is the control:
    // finishing the first must not clear it.
    await seePatient(page, seen, '8:00 AM');
    await seePatient(page, other, '8:30 AM');

    // ---- the screen finds them ------------------------------------------
    await openFinishMyDay(page);
    await expect(page.getByText(/Checked the schedule, notes/)).toBeVisible();
    await expect(rowFor(page, seenName)).toBeVisible();
    await expect(rowFor(page, otherName)).toBeVisible();
    await expect(page.getByText('All caught up')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /^Today/ })).toBeVisible();
    await shot(page, '1-outstanding');

    // Each row says what is left and what happens next.
    await expect(rowFor(page, seenName)).toHaveAttribute(
      'aria-label',
      /No note yet\. Start the note\./,
    );

    // ---- the row opens the exact record ----------------------------------
    await rowFor(page, seenName).click();
    await expect(page.getByRole('button', { name: /Generate .* Note/ })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('checkbox', { name: /I have obtained/i }).check();
    await page.locator('#transcript').fill(`Doctor: reviewing the ankle. Patient: much better. ${id}`);
    await page.getByRole('button', { name: /Generate .* Note/ }).click();
    await expect(page.getByText(`Working impression for ${id}`)).toBeVisible({ timeout: 45_000 });
    await page.getByRole('button', { name: 'Attach to encounter' }).click();
    await expect(page.getByRole('button', { name: 'Attached' })).toBeVisible({ timeout: 30_000 });

    // ---- now it is a draft, not an undocumented visit --------------------
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await openFinishMyDay(page);
    await expect(rowFor(page, seenName)).toHaveAttribute(
      'aria-label',
      /Note not signed\. Continue note\./,
    );
    // The other patient is untouched by any of that.
    await expect(rowFor(page, otherName)).toHaveAttribute('aria-label', /No note yet/);
    await shot(page, '2-now-a-draft');

    // ---- sign it ----------------------------------------------------------
    await rowFor(page, seenName).click();
    await expect(page.getByText(id).first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    const signDialog = page.getByRole('dialog');
    await signDialog.getByRole('checkbox').check();
    await signDialog.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // ---- signed is not filed ----------------------------------------------
    await openFinishMyDay(page);
    await expect(rowFor(page, seenName)).toHaveAttribute(
      'aria-label',
      /Not confirmed in the EMR\. Record EMR handoff\./,
    );
    await shot(page, '3-awaiting-handoff');

    // ---- record the handoff ------------------------------------------------
    await rowFor(page, seenName).click();
    await expect(page.getByText(/certified EMR is the system of record/i)).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Record export attempt' }).click();
    await expect(page.getByRole('heading', { name: 'Export attempted' })).toBeVisible({ timeout: 15_000 });

    // Attempting an export is copying or downloading. The screen must still
    // chase it, because it is not filing.
    await openFinishMyDay(page);
    // Still outstanding: attempting an export is not filing.
    await expect(rowFor(page, seenName)).toHaveAttribute('aria-label', /Record EMR handoff/);

    await rowFor(page, seenName).click();
    await page.getByRole('button', { name: 'Confirm received in EMR' }).click();
    await expect(page.getByRole('heading', { name: 'Filed in clinic EMR' })).toBeVisible({ timeout: 15_000 });

    // ---- the row is gone, and only that row ------------------------------
    await openFinishMyDay(page);
    await expect(rowFor(page, seenName)).toHaveCount(0);
    await expect(rowFor(page, otherName)).toBeVisible();
    await expect(page.getByText('All caught up')).toHaveCount(0);
    await shot(page, '4-one-cleared');

    // ---- filters keep their place across opening a note -------------------
    await page.getByRole('button', { name: 'Today' }).click();
    await expect(rowFor(page, otherName)).toBeVisible();
    await rowFor(page, otherName).click();
    await expect(page.getByRole('button', { name: /Generate .* Note/ })).toBeVisible({ timeout: 15_000 });
    await openFinishMyDay(page);
    // Still on Today, not reset to Everything.
    await expect(page.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true');
    await shot(page, '5-filter-preserved');
  });

  test('recovers an interrupted recording and carries it through to a filed note', async ({
    alicePage: page,
  }) => {
    // Needs the clinical object store: recovery fetches the flushed segments
    // and transcribes them. CI runs MinIO; a machine without it fails here for
    // the same reason the scribe playback test does.
    test.setTimeout(300_000);
    const patient = uniquePatient('Interrupted');
    const displayName = `${patient.first} ${patient.last}`;

    await openApp(page);
    await createPatient(page, patient);
    await seePatient(page, patient, '9:00 AM');

    // Start the encounter and record past the flush interval, so real audio is
    // durable before the interruption.
    await openFinishMyDay(page);
    await rowFor(page, displayName).click();
    await expect(page.getByRole('button', { name: 'Start Recording' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('checkbox', { name: /I have obtained/i }).check();
    await page.getByRole('button', { name: 'Start Recording' }).click();
    await expect(page.getByText('Recording...')).toBeVisible({ timeout: 20_000 });
    // FLUSH_SECONDS is 30: past it, at least one segment is in the bucket.
    await page.waitForTimeout(35_000);

    // The interruption: the tab goes away mid-recording, with no stop.
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });

    // ---- the screen knows ---------------------------------------------------
    await openFinishMyDay(page);
    const row = rowAtStage(page, displayName, /Recording interrupted\. Recover recording\./);
    await expect(row).toBeVisible();
    await expect(page.getByText(/Recoverable until/)).toBeVisible();
    await shot(page, '6-recording-interrupted');

    // ---- recover it ---------------------------------------------------------
    await row.click();
    await page.getByRole('button', { name: /Recover/ }).first().click();
    await expect(page.locator('#transcript')).toHaveValue(/stub transcription/i, { timeout: 60_000 });

    // ---- finish, sign, file -------------------------------------------------
    await page.getByRole('button', { name: /Generate .* Note/ }).click();
    await expect(page.getByRole('button', { name: 'Attach to encounter' })).toBeEnabled({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Attach to encounter' }).click();
    await expect(page.getByRole('button', { name: 'Attached' })).toBeVisible({ timeout: 30_000 });

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await openFinishMyDay(page);
    await rowAtStage(page, displayName, /Continue note/).click();
    await page.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: 'Record export attempt' }).click();
    await expect(page.getByRole('heading', { name: 'Export attempted' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Confirm received in EMR' }).click();
    await expect(page.getByRole('heading', { name: 'Filed in clinic EMR' })).toBeVisible({ timeout: 15_000 });

    await openFinishMyDay(page);
    await expect(rowAtStage(page, displayName, /Record EMR handoff|Continue note|Recover recording/)).toHaveCount(0);
    await shot(page, '7-recovered-and-filed');
  });
});
