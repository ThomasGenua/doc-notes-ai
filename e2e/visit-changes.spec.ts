import { type Page } from '@playwright/test';
import { test, expect, listName, openApp } from './fixtures';

/**
 * "What changed since the last visit?" — the whole loop, on a synthetic chart.
 *
 *   1. A prior visit is documented and signed, so there is a completed
 *      encounter to compare against.
 *   2. A next visit is booked, and the brief is generated from the chart. It
 *      names the comparison period, finds nothing changed, and says what was
 *      and was not looked at.
 *   3. A source is opened from the brief — the prior note, in place.
 *   4. A record changes: a prescription is added through the ordinary
 *      application API, as the clinician.
 *   5. The brief is reopened. It is the cached one, and it says so: out of
 *      date, with the reason.
 *   6. It is regenerated. The new medication is listed, with its source line
 *      showing the recorded date and saying the clinical date is not recorded.
 *
 * The model is e2e/stub-gateway.mjs, which hands the route's own change list
 * back as the brief. So every sentence asserted here was computed by the
 * route from rows in Postgres, not written by a model — the stub proves the
 * pipe, the eval harness judges the prose.
 *
 * The prescription is written through /data/prescriptions with the signed-in
 * clinician's own session, because no screen in the pilot build writes one.
 * That is the same route and the same row-level policy the prescribing screen
 * uses; nothing is inserted with a privileged role.
 */

const API_URL = process.env.VITE_API_URL ?? 'http://localhost:8080';
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR;

async function shot(page: Page, name: string) {
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
}

function uniquePatient(label: string) {
  return { first: 'Brief', last: `${label}-${Math.random().toString(36).slice(2, 9)}` };
}

async function createPatient(page: Page, p: { first: string; last: string }) {
  await page.getByRole('button', { name: 'Patients' }).first().click();
  await page.getByRole('button', { name: 'Add Patient' }).first().click();
  await page.locator('#firstName').fill(p.first);
  await page.locator('#lastName').fill(p.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(p)).first()).toBeVisible({ timeout: 15_000 });
}

async function openChart(page: Page, p: { first: string; last: string }) {
  await page.getByRole('button', { name: 'Patients' }).first().click();
  await page.getByText(listName(p)).first().click();
  await expect(page.getByRole('heading', { name: 'Edit Patient' })).toBeVisible({ timeout: 15_000 });
}

async function selectOption(page: Page, placeholder: string, option: string) {
  await page.getByText(placeholder, { exact: true }).click();
  await page.getByRole('option', { name: option }).click();
}

async function selectBookTime(page: Page, label: string) {
  await page.locator('#book-time').click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

/** Leftover visits from earlier runs sit on the grid. Confirm the overlap so the book still lands. */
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

async function openDailySchedule(page: Page) {
  await page.getByRole('button', { name: 'Daily Schedule' }).first().click();
  await expect(page.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });
}

/** Book the patient at 7:00 AM on the day currently shown. */
async function bookAtSeven(page: Page, patient: { first: string; last: string }) {
  await page.getByRole('button', { name: 'New Appointment' }).click();
  await selectOption(page, 'Choose a patient...', listName(patient));
  await selectBookTime(page, '7:00 AM');
  await bookEvenIfOverlap(page);
  await expect(page.getByText(`${patient.first} ${patient.last}`).first()).toBeVisible({ timeout: 15_000 });
}

test.describe('what changed since the last visit', () => {
  test('generates, opens a source, notices a changed record, and regenerates', async ({
    alicePage: page,
  }) => {
    test.setTimeout(240_000);
    const patient = uniquePatient('Visit');
    const displayName = `${patient.first} ${patient.last}`;
    const id = `CASE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

    await openApp(page);
    await createPatient(page, patient);

    // Consent on the chart. The brief route refuses without it, as it should.
    await openChart(page, patient);
    await page.getByRole('checkbox', { name: /I have obtained/i }).check();
    await expect(page.getByText(/Active consent recorded/)).toBeVisible({ timeout: 15_000 });

    // ---- 1. The prior visit: yesterday, seen, documented, signed. ----------
    await openDailySchedule(page);
    await page.getByRole('button', { name: 'Previous day' }).click();
    await bookAtSeven(page, patient);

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

    await page
      .locator('div')
      .filter({ hasText: displayName })
      .getByRole('button', { name: 'Start Encounter' })
      .first()
      .click();
    await expect(page.getByRole('button', { name: /Generate .* Note/ })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('checkbox', { name: /I have obtained/i }).check();
    await page.locator('#transcript').fill(`Doctor: how is the cough. Patient: better. Follow-up ${id}.`);
    await page.getByRole('button', { name: /Generate .* Note/ }).click();
    await expect(page.getByText(`Working impression for ${id}`)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Attach to encounter' }).click();
    await expect(page.getByRole('button', { name: 'Attached' })).toBeVisible({ timeout: 20_000 });

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await expect(page.getByText(id).first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button').filter({ hasText: id }).first().click();
    await page.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    const signDialog = page.getByRole('dialog');
    await signDialog.getByRole('checkbox').check();
    await signDialog.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    // Signing marks the visit completed — which is what makes it the prior encounter.
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // ---- 2. The next visit: tomorrow. Generate the brief. -----------------
    await openDailySchedule(page);
    await page.getByRole('button', { name: 'Next day' }).click();
    await bookAtSeven(page, patient);

    await openChart(page, patient);
    await page.getByRole('button', { name: 'Pre-chart brief' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: /What changed since the last visit/ })).toBeVisible();

    // The comparison period is stated. Not "first visit": the signed note made
    // yesterday's appointment a completed encounter.
    await expect(dialog.getByText(/Comparing against the visit of \d{4}-\d{2}-\d{2}/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(dialog.getByText(/First visit/)).toHaveCount(0);

    // Nothing has changed yet, and the brief says exactly that — twice, as it
    // happens: once as the brief text the stub returns and once as the
    // dialog's own empty state. Both are the sentence the route requires.
    await expect(dialog.getByText('No changes found in the available records.').first()).toBeVisible();

    // What was looked at. Imported documents and reports are read too, as
    // approved text from recent uploads (server/src/clinical/brief-supplements.ts).
    await dialog.getByText('What was looked at').click();
    await expect(dialog.getByText(/Imported documents and reports: read/)).toBeVisible();
    await expect(dialog.getByText(/Previous encounter note: read/)).toBeVisible();
    await expect(dialog.getByText(/Generated just now/)).toBeVisible();
    await shot(page, '1-brief-no-changes');

    // ---- 3. Open a source: the prior note, in place. ----------------------
    await dialog.getByText(/Previous visit’s assessment and plan/).click();
    await expect(dialog.getByText(`Working impression for ${id}`)).toBeVisible();
    await shot(page, '2-brief-prior-note');
    await dialog.getByRole('button', { name: 'Open the note' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText(id).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible();
    await shot(page, '3-source-note-opened');

    // ---- 4. A record changes. ---------------------------------------------
    // As the signed-in clinician, through the ordinary data route. The
    // context's request client shares the browser's cookie jar, so the refresh
    // that mints an access token here is the same one a page reload performs.
    const api = page.context().request;
    const refreshed = await api.post(`${API_URL}/auth/refresh`);
    // The status and body, not just ok/not-ok. This assertion failed in CI as
    // "Received: false" and nothing else, which took half an hour to trace to
    // a 429 from a per-IP refresh ceiling the whole suite shares. A message
    // that named the status would have said so immediately.
    expect(
      refreshed.ok(),
      `refresh as the signed-in clinician: ${refreshed.status()} ${await refreshed.text()}`,
    ).toBeTruthy();
    const session = (await refreshed.json()) as { accessToken: string; user: { id: string } };
    const auth = { Authorization: `Bearer ${session.accessToken}` };

    const found = await api.get(
      `${API_URL}/data/patients?select=id&last_name=eq.${encodeURIComponent(patient.last)}`,
      { headers: auth },
    );
    expect(found.ok()).toBeTruthy();
    const [{ id: patientId }] = (await found.json()) as Array<{ id: string }>;

    const created = await api.post(`${API_URL}/data/prescriptions`, {
      headers: auth,
      data: {
        physician_id: session.user.id,
        patient_id: patientId,
        patient_name: displayName,
        medication_name: 'Metformin',
        dosage: '500 mg',
        frequency: 'twice daily',
        status: 'active',
      },
    });
    expect(created.status(), 'prescription written as the clinician').toBe(201);

    // The timeline the chart already has shows the same row.
    await openChart(page, patient);
    await page.getByRole('tab', { name: /Timeline/ }).click();
    await expect(page.getByText('Metformin').first()).toBeVisible({ timeout: 15_000 });
    await shot(page, '4-timeline-after-change');

    // ---- 5. The brief notices. --------------------------------------------
    await page.getByRole('button', { name: 'Pre-chart brief' }).click();
    await expect(dialog.getByText(/This brief is out of date/)).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByText(/The chart has moved since this was written: 1 new record/)).toBeVisible();
    // The old text is still there, under the label — never silently current.
    await expect(dialog.getByText('No changes found in the available records.').first()).toBeVisible();
    await expect(dialog.getByText(/Cached .* ago|Cached just now/)).toBeVisible();
    await shot(page, '5-brief-out-of-date');

    // ---- 6. Regenerate. ---------------------------------------------------
    await dialog.getByRole('button', { name: 'Regenerate now' }).click();
    await expect(dialog.getByText(/This brief is out of date/)).toHaveCount(0, { timeout: 30_000 });
    await expect(dialog.getByRole('heading', { name: 'Medications' })).toBeVisible();
    await expect(dialog.getByText('Metformin 500 mg prescribed').first()).toBeVisible();
    await expect(dialog.getByText('No changes found in the available records.')).toHaveCount(0);

    // The source line: recorded date shown as such, clinical date named as
    // missing rather than borrowed from the write timestamp.
    await dialog.getByText('Metformin 500 mg prescribed').last().click();
    await expect(dialog.getByText(/Prescription · clinical date not recorded · recorded \d{4}-\d{2}-\d{2}/)).toBeVisible();
    await expect(dialog.getByText(/Generated just now/)).toBeVisible();
    await shot(page, '6-brief-regenerated');
  });
});
