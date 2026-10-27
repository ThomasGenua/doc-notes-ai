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
 * WHAT THIS DOES NOT COVER, AND WHY
 *
 * The interrupted-recording chain is not here. `VoiceNoteGenerator` opens the
 * `encounter_recordings` row on the FIRST FLUSH rather than when the
 * microphone does — deliberately, so a tap of Record that captures nothing
 * leaves no row to prompt about later — and a flush writes to the clinical
 * bucket. Without object storage no row is ever created, so there is nothing
 * for this screen to find, and the chain cannot be driven from end to end
 * here.
 *
 * Rather than ship a test that has never been seen to pass, the recording
 * states are covered where they can actually be asserted: every transition in
 * src/lib/finishDay.test.ts, and the rendering, expiry and routing of a
 * recoverable row in DayCloseoutView.test.tsx. The gap is stated in
 * docs/finish-my-day.md rather than papered over.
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

/**
 * The row for one patient, whatever stage it is at. A row is named by what it
 * shows, starting with the patient and the stage; other buttons on the screen
 * can start with the patient's name too.
 */
// STAGE_LABELS in src/lib/finishDay.ts, which reads Vite's import.meta.env and
// so cannot be imported here.
const ANY_STAGE = [
  'Recording may still be running', 'Recording interrupted', 'Encounter link unresolved',
  'Saved edits not reviewed', 'No note yet', 'Note not signed', 'Not confirmed in the EMR',
  'Recording captured nothing', 'Recording no longer available',
].join('|');
function rowFor(page: Page, displayName: string) {
  return page.getByRole('button', { name: new RegExp(`^${displayName} (${ANY_STAGE})`) });
}

/**
 * One patient can have more than one row — a visit and a recording that was
 * never linked to it are two encounters until somebody says otherwise, which
 * is the point. Scoped by stage where that is the case.
 */
function rowAtStage(page: Page, displayName: string, stage: RegExp) {
  return page
    .getByRole('button', { name: new RegExp(`^${displayName} (${ANY_STAGE})`) })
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
    await expect(page.getByText('Documentation caught up')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /^Today/ })).toBeVisible();
    await shot(page, '1-outstanding');

    // Each row says what is left and what happens next.
    await expect(rowFor(page, seenName)).toHaveAccessibleName(
      /No note yet .*Start the note$/,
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
    // Without a reload first: the note was attached a moment ago and the row
    // has to open it anyway, reading it by id if the list has not caught up.
    await openFinishMyDay(page);
    await expect(rowFor(page, seenName)).toHaveAccessibleName(
      /Note not signed .*Continue note$/,
    );
    // ...and the state is the database's, not the tab's.
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await openFinishMyDay(page);
    await expect(rowFor(page, seenName)).toHaveAccessibleName(
      /Note not signed .*Continue note$/,
    );
    // The other patient is untouched by any of that.
    await expect(rowFor(page, otherName)).toHaveAccessibleName(/No note yet/);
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
    await expect(rowFor(page, seenName)).toHaveAccessibleName(
      /Not confirmed in the EMR .*Record EMR handoff$/,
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
    await expect(rowFor(page, seenName)).toHaveAccessibleName(/Record EMR handoff/);

    await rowFor(page, seenName).click();
    await page.getByRole('button', { name: 'Confirm received in EMR' }).click();
    await expect(page.getByRole('heading', { name: 'Filed in clinic EMR' })).toBeVisible({ timeout: 15_000 });

    // ---- the row is gone, and only that row ------------------------------
    await openFinishMyDay(page);
    await expect(rowFor(page, seenName)).toHaveCount(0);
    await expect(rowFor(page, otherName)).toBeVisible();
    await expect(page.getByText('Documentation caught up')).toHaveCount(0);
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

});
