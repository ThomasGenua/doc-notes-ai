import { readFile } from 'node:fs/promises';
import { type Page } from '@playwright/test';
import { test, expect, listName, openApp, openTool, API_URL } from './fixtures';

/**
 * Drafting a form's answers from a chart — the whole workflow, on a synthetic
 * patient with a synthetic note, against the real API and database.
 *
 *   select patient → the fictional template → the records to draft from →
 *   generate → review field by field → save → reload and reopen → approve →
 *   export, with the export recorded.
 *
 * The model is e2e/stub-gateway.mjs, which answers every factual field with a
 * verbatim line from the first readable source and leaves date fields empty.
 * So what is asserted is the pipe, not the prose: that the text on screen is
 * a quotation the server verified against the note, that a field the records
 * cannot answer says so, that a judgment field is never offered a suggestion,
 * that nothing the clinician did not decide reaches the approved document,
 * and that an export is recorded before it is produced.
 *
 * Tagged @full-surface: the screen is not in the pilot build.
 */

const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR;

async function shot(page: Page, name: string) {
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
}

function uniquePatient(label: string) {
  return { first: 'Form', last: `${label}-${Math.random().toString(36).slice(2, 9)}` };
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

async function writeNote(page: Page, patient: { first: string; last: string }, complaint: string, body: string) {
  await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
  await page.getByRole('button', { name: 'New Note' }).first().click();
  await page.locator('#note-patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await page.locator('#chiefComplaint').fill(complaint);
  await page.locator('#notes').fill(body);
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });
}

async function signNote(page: Page, complaint: string) {
  await page.getByText(complaint).first().click();
  await page.getByRole('button', { name: 'Sign and lock', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Sign and lock', exact: true }).click();
  await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
}

async function openFormDrafting(page: Page) {
  await openTool(page, 'Form Drafting');
  await expect(page.getByRole('heading', { name: 'Draft form answers from this chart' })).toBeVisible({ timeout: 15_000 });
}

/** The card for one field. Each is a group named for the question it asks. */
function fieldRow(page: Page, label: string) {
  return page.getByRole('group', { name: label, exact: true });
}

test.describe('drafting form answers from a chart @full-surface', () => {
  test('selects, drafts, reviews, survives a reload, approves, and records the export', async ({
    alicePage: page,
  }) => {
    test.setTimeout(240_000);
    const patient = uniquePatient('Case');
    const displayName = `${patient.first} ${patient.last}`;
    const id = `CASE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const complaint = `Fatigue review ${id}`;
    const diagnosisLine = `Type 2 diabetes mellitus, newly diagnosed ${id}.`;
    const body = [
      diagnosisLine,
      'Metformin 500 mg twice daily started with food.',
      'She reports afternoon tiredness on her shifts, for a few months, no date given.',
    ].join('\n');

    await openApp(page);
    await createPatient(page, patient);

    // Consent on the chart, without which the drafting route refuses.
    await openChart(page, patient);
    await page.getByRole('checkbox', { name: /I have obtained/i }).check();
    await expect(page.getByText(/Active consent recorded/)).toBeVisible({ timeout: 15_000 });

    // A note, signed, so it is a reviewed record and starts selected.
    await writeNote(page, patient, complaint, body);
    await signNote(page, complaint);

    // ---- 1. Patient → template → sources ---------------------------------
    await openFormDrafting(page);
    await expect(page.getByText(/fictional form and an invented patient/i)).toBeVisible();
    await page.locator('#form-patient').click();
    await page.getByRole('option', { name: new RegExp(`${patient.last}, ${patient.first}`) }).click();
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(page.getByText(/FICTIONAL DEMONSTRATION FORM/)).toBeVisible();
    await expect(page.getByText(/5 documented facts/)).toBeVisible();
    await expect(page.getByText(/3 judgements, which are yours to write/)).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();

    // The signed note is preselected; the chart too.
    const noteChoice = page.locator('label').filter({ hasText: complaint });
    await expect(noteChoice).toBeVisible();
    await expect(noteChoice.getByText(/signed/)).toBeVisible();
    await expect(noteChoice.getByRole('checkbox')).toBeChecked();
    await expect(page.locator('label').filter({ hasText: 'Structured chart' }).getByRole('checkbox')).toBeChecked();
    await shot(page, '1-sources');
    await page.getByRole('button', { name: 'Start the form' }).click();

    // ---- 2. Generate ------------------------------------------------------
    await expect(page.getByText(`${displayName} · `)).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Draft answers from the records' }).click();

    // Badge assertions are exact throughout: the hint line under each badge
    // repeats the state word in a sentence, and text matching is a
    // case-insensitive substring by default.
    const diagnosis = fieldRow(page, 'Primary condition');
    await expect(diagnosis.getByText('Suggested', { exact: true })).toBeVisible({ timeout: 30_000 });
    // The value is a verbatim line from the note — the server checked it.
    // Exact, because the same words appear again in the evidence, in quotes:
    // this asserts the ANSWER, not the citation under it.
    await expect(diagnosis.getByText(diagnosisLine, { exact: true })).toBeVisible();
    await diagnosis.getByText(/Where this came from \(1\)/).click();
    await expect(diagnosis.getByText(`“${diagnosisLine}”`)).toBeVisible();
    await expect(diagnosis.getByText(/clinician note/)).toBeVisible();

    // The chart held nothing structured, and that is said, not hidden.
    await expect(page.getByText(/Structured chart:/)).toBeVisible();
    await expect(page.getByText(/Nothing structured is recorded for this patient/)).toBeVisible();

    // A date the records do not give stays empty and says why.
    const onset = fieldRow(page, 'Date symptoms began');
    await expect(onset.getByText('Needs information', { exact: true })).toBeVisible();
    await expect(onset.getByText('The selected records do not give a date.')).toBeVisible();

    // Allergies: nothing recorded on the chart, nothing invented.
    const allergies = fieldRow(page, 'Recorded allergies');
    await expect(allergies.getByText('Needs information', { exact: true })).toBeVisible();

    // A judgment field: no suggestion, nothing to accept.
    const capacity = fieldRow(page, 'Capacity for their current work');
    await expect(capacity.getByText('Your answer', { exact: true })).toBeVisible();
    await expect(capacity.getByText(/This asks for your judgement/)).toBeVisible();
    await expect(capacity.getByRole('button', { name: 'Accept' })).toHaveCount(0);
    await shot(page, '2-review-suggestions');

    // ---- 3. Review field by field ----------------------------------------
    await diagnosis.getByRole('button', { name: 'Accept' }).click();
    await expect(diagnosis.getByText('Accepted', { exact: true })).toBeVisible();
    // Undo takes it back to a suggestion; accept again.
    await diagnosis.getByRole('button', { name: 'Undo Primary condition' }).click();
    await expect(diagnosis.getByText('Suggested', { exact: true })).toBeVisible();
    await diagnosis.getByRole('button', { name: 'Accept' }).click();
    await expect(diagnosis.getByText('Accepted', { exact: true })).toBeVisible();

    await capacity.getByRole('button', { name: 'Write an answer' }).click();
    await capacity.getByText('Choose', { exact: true }).click();
    await page.getByRole('option', { name: 'Fit with adjustments' }).click();
    await capacity.getByRole('button', { name: 'Save answer' }).click();
    await expect(capacity.getByText('Fit with adjustments')).toBeVisible();
    await expect(capacity.getByText('Your answer', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 });

    // ---- 4. Reload and reopen ---------------------------------------------
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await openFormDrafting(page);
    await page.getByRole('button', { name: `Open the form for ${listName(patient)}` }).first().click();

    const diagnosisAgain = fieldRow(page, 'Primary condition');
    await expect(diagnosisAgain.getByText('Accepted', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(diagnosisAgain.getByText(diagnosisLine, { exact: true })).toBeVisible();
    await expect(fieldRow(page, 'Capacity for their current work').getByText('Fit with adjustments')).toBeVisible();

    // ---- 5. Approve — not while a suggestion is unreviewed ---------------
    await page.getByRole('button', { name: 'Review and approve' }).click();
    const preview = page.locator('pre');
    await expect(preview).toContainText('DRAFT — NOT APPROVED — NOT FOR SUBMISSION');
    await expect(page.getByText(/drafted suggestions have not been reviewed/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve this document' })).toBeDisabled();
    // The unreviewed suggestions are not on the document as answers.
    await expect(preview).toContainText('NOT ANSWERED — a drafted suggestion was never reviewed');
    await shot(page, '3-approval-blocked');

    await page.getByRole('button', { name: 'Back to review' }).click();
    await fieldRow(page, 'Medication for this condition').getByRole('button', { name: 'Accept' }).click();
    await fieldRow(page, 'The person’s own account of their difficulties').getByRole('button', { name: 'Reject' }).click();
    await expect(fieldRow(page, 'The person’s own account of their difficulties').getByText('Rejected', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Review and approve' }).click();
    await expect(page.getByText(/drafted suggestions have not been reviewed/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Approve this document' }).click();

    await expect(page.getByText(/^Approved /).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(preview).toContainText('Approved by the clinician:');
    await expect(preview).not.toContainText('DRAFT — NOT APPROVED');
    await expect(preview).toContainText(diagnosisLine);
    await expect(preview).toContainText('Fit with adjustments');
    await expect(preview).toContainText('(written by the clinician)');
    await expect(preview).toContainText('NOT ANSWERED — The selected records do not give a date.');
    await expect(preview).toContainText('NOT ANSWERED — the suggested answer was rejected');
    await shot(page, '4-approved-document');

    // ---- 6. Export: recorded, then produced --------------------------------
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download the approved document' }).click(),
    ]);
    const exported = await readFile((await download.path())!, 'utf8');
    expect(exported).toContain('Approved by the clinician:');
    expect(exported).toContain(diagnosisLine);
    expect(exported).toContain('Generation is not submission');
    expect(exported).not.toContain('DRAFT — NOT APPROVED');

    await expect(page.getByText('Exports recorded')).toBeVisible();
    await expect(page.getByText(/text · from version \d+ ·/)).toBeVisible();
    await shot(page, '5-export-recorded');

    await page.getByRole('button', { name: 'Save completed form to chart' }).click();
    await expect(page.getByText('Saved to the chart. Nothing was sent.')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Save completed form to chart' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved to the chart. Nothing was sent.' })).toBeVisible();
    const http = page.context().request;
    const refreshed = await http.post(`${API_URL}/auth/refresh`);
    expect(refreshed.ok()).toBeTruthy();
    const session = (await refreshed.json()) as { accessToken: string };
    const headers = { Authorization: `Bearer ${session.accessToken}` };
    const charts = await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${patient.last}&first_name=eq.${patient.first}`, { headers });
    expect(charts.ok()).toBeTruthy();
    const [chart] = (await charts.json()) as Array<{ id: string }>;
    const listed = await http.post(`${API_URL}/clinical/letters/list`, {
      headers: { ...headers, 'Content-Type': 'application/json' },
      data: { patientId: chart!.id, kind: 'completed_form' },
    });
    expect(listed.ok(), await listed.text()).toBeTruthy();
    const copies = ((await listed.json()) as { items: Array<{ kind: string }> }).items;
    expect(copies).toHaveLength(1);

    // ---- 7. The approval and the ledger survive a reload ------------------
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await openFormDrafting(page);
    const savedRow = page.locator('li').filter({ hasText: listName(patient) }).first();
    await expect(savedRow.getByText(/approved/)).toBeVisible();
    await savedRow.getByRole('button', { name: /Open the form/ }).click();
    await page.getByRole('button', { name: 'Review and approve' }).click();
    await expect(page.getByText(/^Approved /).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/text · from version \d+ ·/)).toBeVisible();
  });
});
