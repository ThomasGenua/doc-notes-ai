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
    await bookEvenIfOverlap(page);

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

  test('the end-of-day queue lists a visit that was seen but never documented', async ({
    alicePage: page,
  }) => {
    test.setTimeout(60_000);
    const patient = uniquePatient('Closeout');
    const displayName = `${patient.first} ${patient.last}`;

    await openApp(page);
    await createPatient(page, patient);

    await page.getByRole('button', { name: 'Daily Schedule' }).first().click();
    await expect(page.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'New Appointment' }).click();
    await selectOption(page, 'Choose a patient...', listName(patient));
    await selectBookTime(page, '3:00 PM');
    await bookEvenIfOverlap(page);
    await expect(page.getByText(displayName).first()).toBeVisible({ timeout: 15_000 });

    // The patient was seen. Nothing was written.
    //
    // Scoped to this patient's own row. `locator('div').filter({ hasText })`
    // matches every ancestor div as well, so `.first()` reaches whichever
    // "Check In" button comes first in the document — on a day that already
    // holds other visits, someone else's. Filtering on both buttons and taking
    // the last match gives the innermost div, which is the row.
    const scheduleRow = page
      .locator('div')
      .filter({ has: page.getByRole('button', { name: displayName, exact: true }) })
      .filter({ has: page.getByRole('button', { name: 'Check In' }) })
      .last();
    await scheduleRow.getByRole('button', { name: 'Check In' }).click();
    await page.getByRole('button', { name: 'Confirm Check-In' }).click();
    // The toast names the patient, so it cannot be satisfied by a "Checked In"
    // badge belonging to another appointment on the same day.
    // Exact, because the same sentence is also announced in an aria-live
    // region whose text runs on past it.
    await expect(
      page.getByText(`${displayName} has been checked in.`, { exact: true }),
    ).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'End of Day' }).first().click();
    await expect(page.getByRole('heading', { name: 'Finish my day', level: 1 })).toBeVisible({
      timeout: 15_000,
    });
    // The stage is on the row now rather than in a heading of its own: the
    // screen groups by when the work is from, not by what is missing, so a
    // single encounter carries its own stage. Asserted on the row below.
    await expect(page.getByRole('heading', { name: /^Today/ })).toBeVisible({ timeout: 15_000 });

    // The row itself, addressed by its accessible name, which carries the
    // patient AND the stage's action. `getByText(displayName).first()` matches
    // the "Patient Checked In" toast instead — it is earlier in the document —
    // so it asserted the toast was visible and clicked it, which does nothing.
    // A locator that can be satisfied by the wrong element is not evidence.
    const queueRow = page.getByRole('button', {
      name: new RegExp(`${displayName} No note yet .*Start the note`),
    });
    await expect(queueRow).toBeVisible({ timeout: 15_000 });

    // The row is the way back to the work, not a dead end.
    await queueRow.click();
    // level 1: the generator's own card carries an h2 whose name contains the
    // same words, and accessible names match by substring.
    await expect(
      page.getByRole('heading', { name: 'Voice-to-Note Generator', level: 1 }),
    ).toBeVisible({ timeout: 15_000 });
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
    await selectBookTime(alicePage, '11:00 AM');
    await bookEvenIfOverlap(alicePage);
    await expect(alicePage.getByText(displayName).first()).toBeVisible({ timeout: 15_000 });

    await openApp(bobPage);
    await bobPage.getByRole('button', { name: 'Daily Schedule' }).first().click();
    await expect(bobPage.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });
    await expect(bobPage.getByText(displayName), `${displayName} is not Bob's appointment`).toHaveCount(0);
  });

  test('warns on overlap, allows an explicit overbook, reschedules and cancels', async ({
    alicePage: page,
  }) => {
    test.setTimeout(90_000);
    const first = uniquePatient('ConflictA');
    const second = uniquePatient('ConflictB');
    const secondName = `${second.first} ${second.last}`;

    await openApp(page);
    await createPatient(page, first);
    await createPatient(page, second);
    await page.getByRole('button', { name: 'Daily Schedule' }).first().click();

    await page.getByRole('button', { name: 'New Appointment' }).click();
    await selectOption(page, 'Choose a patient...', listName(first));
    await selectBookTime(page, '1:00 PM');
    await bookEvenIfOverlap(page);
    await expect(page.getByText(`${first.first} ${first.last}`).first()).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'New Appointment' }).click();
    await selectOption(page, 'Choose a patient...', listName(second));
    await selectBookTime(page, '1:00 PM');
    await page.getByRole('button', { name: 'Book Appointment' }).click();
    await expect(page.getByText('Scheduling conflict')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('checkbox', { name: 'Allow this intentional overlap' }).check();
    await page.getByRole('button', { name: 'Book Appointment' }).click();
    await expect(page.getByText(secondName).first()).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: secondName }).click();
    await expect(page.getByRole('heading', { name: 'Manage Appointment' })).toBeVisible();
    await selectBookTime(page, '1:30 PM');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByText(secondName).first()).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: secondName }).click();
    await page.getByRole('button', { name: 'Cancel Appointment' }).click();
    // Cancelling asks first; nothing has changed until it is confirmed.
    await expect(page.getByText('Cancel this appointment?')).toBeVisible();
    await page.getByRole('button', { name: 'Yes, cancel appointment' }).click();
    await expect(page.getByText(secondName)).toHaveCount(0);
  });

  test('a checked-in visit can be scribed, approved, and shows as completed', async ({
    alicePage: page,
  }) => {
    // Book → check-in → Start Encounter → draft → attach → approve → Completed.
    // One UI loop is enough; the ten-visit dry run lives in the database suite
    // because ten browser loops would dominate the pipeline for the same claim.
    test.setTimeout(180_000);
    const patient = uniquePatient('Visit');
    const displayName = `${patient.first} ${patient.last}`;
    const id = `CASE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

    await openApp(page);
    await createPatient(page, patient);

    await page.getByRole('button', { name: 'Daily Schedule' }).first().click();
    await expect(page.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'New Appointment' }).click();
    await selectOption(page, 'Choose a patient...', listName(patient));
    await selectBookTime(page, '4:00 PM');
    await bookEvenIfOverlap(page);
    await expect(page.getByText(displayName).first()).toBeVisible({ timeout: 15_000 });

    await page
      .locator('div')
      .filter({ hasText: displayName })
      .getByRole('button', { name: 'Check In' })
      .first()
      .click();
    await page.getByRole('button', { name: 'Confirm Check-In' }).click();
    await expect(page.getByText('Checked In').first()).toBeVisible({ timeout: 15_000 });

    await page
      .locator('div')
      .filter({ hasText: displayName })
      .getByRole('button', { name: 'Start Encounter' })
      .first()
      .click();
    await expect(page.getByRole('button', { name: /Generate .* Note/ })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('checkbox', { name: /I have obtained/i }).check();
    await page.locator('#transcript').fill(
      `Doctor: any chest pain. Patient: none at all. Ongoing cough, ${id}.`,
    );
    await page.getByRole('button', { name: /Generate .* Note/ }).click();
    await expect(page.getByText(`Working impression for ${id}`)).toBeVisible({ timeout: 30_000 });

    await page.getByRole('button', { name: 'Attach to encounter' }).click();
    await expect(page.getByRole('button', { name: 'Attached' })).toBeVisible({ timeout: 20_000 });

    // The shell reads the notes list again when the scribe attaches, so the
    // note is on the list without a reload; then the reload proves it is in
    // Postgres and not only in component state.
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await expect(page.getByText(id).first()).toBeVisible({ timeout: 20_000 });
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await expect(page.getByText(id).first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button').filter({ hasText: id }).first().click();
    await page.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    // Signing is a confirmed act now: the dialog reads back who is being signed
    // for, and its button stays disabled until the clinician attests. Scoped to
    // the dialog because the trigger behind it carries the same name.
    const signDialog = page.getByRole('dialog');
    await expect(signDialog.getByText(/locks this note permanently/i)).toBeVisible();
    await signDialog.getByRole('checkbox').check();
    await signDialog.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Awaiting EMR handoff')).toBeVisible();
    await expect(page.getByText(/certified EMR is the system of record/i)).toBeVisible();

    await page.getByRole('button', { name: 'Record export attempt' }).click();
    await expect(page.getByRole('heading', { name: 'Export attempted' })).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Confirm received in EMR' }).click();
    await expect(page.getByRole('heading', { name: 'Filed in clinic EMR' })).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await expect(page.getByText(id).first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button').filter({ hasText: id }).first().click();
    await expect(page.getByRole('heading', { name: 'Filed in clinic EMR' })).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: 'Daily Schedule' }).first().click();
    await expect(page.getByText(displayName).first()).toBeVisible({ timeout: 15_000 });
    await expect(
      page.locator('div').filter({ hasText: displayName }).getByText('Completed').first(),
    ).toBeVisible();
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
    await page.getByLabel('Oxygen Saturation').fill('120');
    await page.getByRole('button', { name: 'Save Vitals' }).click();
    // Scoped to main: the refusal renders twice — an inline list item and a
    // transient toast — and a bare getByText matches both, which strict mode
    // rightly refuses. The inline copy in the form is the durable one, and
    // asserting on it rather than the toast also survives toast timing.
    await expect(
      page.getByRole('main').getByText('Oxygen saturation must be between 50 and 100%.'),
    ).toBeVisible();

    await page.getByLabel('Oxygen Saturation').fill('88');
    await expect(
      page.getByRole('main').getByText('Oxygen saturation 88% is in a critical range.'),
    ).toBeVisible();
    await page.getByRole('checkbox', { name: /I verified these values/ }).check();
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
    await expect(page.getByText(/Active consent recorded/)).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Patients' }).first().click();
    await page.getByText(listName(patient)).first().click();
    await expect(page.getByText(/Active consent recorded/)).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Withdraw AI processing consent' }).click();
    await expect(page.getByText(/Consent withdrawn/)).toBeVisible({ timeout: 15_000 });
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Patients' }).first().click();
    await page.getByText(listName(patient)).first().click();
    await expect(page.getByText(/Consent withdrawn/)).toBeVisible({ timeout: 15_000 });
  });
});
