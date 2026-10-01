import { type Page } from '@playwright/test';
import { test, expect, PATIENTS, listName, openApp, openTool, apiSession } from './fixtures';

/**
 * A work and school note, from the chart to the fax, in the build a clinic receives.
 *
 * It is a paper an employer or a school acts on, so this walks what it will
 * and will not attest:
 *
 *   for a patient with no visit on record that day, the screen says so and
 *   still lets the clinician write (a phone call is a visit);
 *   the note names the visit day and the absence as the calendar days they are,
 *   says nothing about why, and is signed by the profile;
 *   Download hands over exactly the edited text and the disclosure is in the
 *   audit trail as a work note against that patient;
 *   Fax, with no provider set up, says nothing was sent, and the server's job
 *   ledger names the note's patient and its addressee;
 *   choosing another patient clears the note and what was typed for the last one;
 *   the note can be written in French.
 *
 * FAX_PROVIDER is unset on purpose, so no real fax can leave this run.
 */

const MARGARET = PATIENTS.alice[0];
const CLINIC_TZ = process.env.CLINIC_TIME_ZONE ?? process.env.VITE_CLINIC_TIME_ZONE ?? 'America/Toronto';

/** The clinic's calendar day, plus `offset` days, as YYYY-MM-DD. */
function day(offset = 0): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: CLINIC_TZ }).format(new Date());
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + offset)).toISOString().slice(0, 10);
}

function uniquePatient() {
  return { first: 'Note', last: `Employer-${Math.random().toString(36).slice(2, 9)}` };
}

async function createPatient(page: Page, p: { first: string; last: string }) {
  await page.getByRole('button', { name: 'Patients' }).first().click();
  await page.getByRole('button', { name: 'Add Patient' }).first().click();
  await page.locator('#firstName').fill(p.first);
  await page.locator('#lastName').fill(p.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(p)).first()).toBeVisible({ timeout: 15_000 });
}

async function pick(page: Page, label: string | RegExp, option: string | RegExp) {
  await page.getByLabel(label).click();
  await page.getByRole('option', { name: option }).click();
}

test('a work note is written for one patient, released with a record, and says nothing about why', async ({ alicePage: page }) => {
  test.setTimeout(150_000);
  const patient = uniquePatient();
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  await createPatient(page, patient);

  // ---- the screen is in the shipped build -------------------------------------
  await openTool(page, 'Work & School Notes');
  await expect(page.getByRole('heading', { name: 'Work & School Notes' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Not part of the pilot')).toHaveCount(0);

  // ---- no visit on record that day: it says so, and still lets the clinician write
  await pick(page, 'Select Patient', listName(patient));
  await expect(page.getByRole('status').filter({ hasText: 'There is no visit or note for' })).toBeVisible({ timeout: 15_000 });

  await page.getByLabel('Seen on *').fill(day(0));
  await page.getByLabel('First day of absence').fill(day(0));
  await page.getByLabel('Last day of absence').fill(day(3));
  await page.getByLabel('Return date (optional)').fill(day(6));
  await page.getByLabel('Addressed to (optional)').fill('Northwind Logistics');
  await page.getByLabel('Restrictions or accommodations (optional)').fill('No lifting over 10 kg for two weeks.');
  await page.getByRole('button', { name: 'Write the note' }).click();

  const box = page.getByLabel('Letter text');
  await expect(box).toBeVisible();
  const text = await box.inputValue();
  const long = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(`${iso}T00:00:00Z`));
  expect(text).toContain('MEDICAL NOTE');
  expect(text).toContain('To: Northwind Logistics');
  expect(text).toContain(`Re: ${patient.first} ${patient.last}`);
  expect(text).toContain(`was seen at this practice on ${long(day(0))}.`);
  expect(text).toContain(`Please excuse ${patient.first} ${patient.last} from work from ${long(day(0))} to ${long(day(3))}, inclusive.`);
  expect(text).toContain(`Expected return: ${long(day(6))}.`);
  expect(text).toContain('Restrictions or accommodations: No lifting over 10 kg for two weeks.');
  expect(text).toContain('Sincerely,\nDr. Alice Okonkwo');
  expect(text).not.toMatch(/diagnos|reason for|Date of birth/i);
  await expect(page.getByTestId('letter-subject')).toHaveText(`Note for ${patient.first} ${patient.last}`);

  // ---- edit it; Download hands over exactly that --------------------------------
  const edited = `${text}\n\nP.S. Happy to discuss by phone.`;
  await box.fill(edited);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^medical-note-Note-Employer-[a-z0-9]+-\d{4}-\d{2}-\d{2}\.txt$/i);
  const { readFileSync } = await import('node:fs');
  expect(readFileSync((await download.path())!, 'utf8')).toBe(edited);

  // ---- the disclosure is on the record, as a work note, against the patient ------
  const api = await apiSession(page);
  const [row] = await api.rows<{ id: string }>(`patients?select=id&last_name=eq.${patient.last}&first_name=eq.${patient.first}`);
  const audit = await api.rows<{ new_values: { document?: string; method?: string } | null }>(
    `audit_logs?select=new_values&patient_id=eq.${row!.id}&action=eq.export&order=created_at.desc&limit=10`,
  );
  expect(audit.some((a) => a.new_values?.document === 'work_note' && a.new_values?.method === 'download')).toBe(true);
  expect(JSON.stringify(audit)).not.toContain('Northwind');

  // ---- Fax, with no provider set up: nothing was sent, and the ledger names the patient
  await page.getByRole('button', { name: 'Fax', exact: true }).click();
  const fax = page.getByRole('dialog');
  await expect(fax.getByLabel('Recipient')).toHaveValue('Northwind Logistics');
  await fax.getByLabel('Fax number').fill('(416) 555-0142');
  await fax.getByRole('button', { name: 'Send fax' }).click();
  await expect(fax.getByText('Nothing was sent. No fax provider is set up for this clinic.')).toBeVisible({ timeout: 15_000 });
  await fax.getByRole('button', { name: 'Close' }).first().click();
  const jobs = await api.rows<{ patient_id: string; status: string; document_kind: string; subject: string; recipient_name: string }>(
    `fax_jobs?select=patient_id,status,document_kind,subject,recipient_name&patient_id=eq.${row!.id}&order=created_at.desc&limit=1`,
  );
  expect(jobs[0]).toMatchObject({
    patient_id: row!.id,
    status: 'queued',
    document_kind: 'letter',
    subject: `Medical note: ${patient.first} ${patient.last}`,
    recipient_name: 'Northwind Logistics',
  });

  // ---- another patient clears the note and what was typed for the last one -------
  page.once('dialog', (confirm) => void confirm.accept());
  await pick(page, 'Select Patient', listName(MARGARET));
  await expect(page.getByLabel('Letter text')).toHaveCount(0);
  await expect(page.getByLabel('Addressed to (optional)')).toHaveValue('');
  await expect(page.getByLabel('Last day of absence')).toHaveValue('');

  // ---- a future visit day is refused; a French note can be written ---------------
  await page.getByLabel('Seen on *').fill(day(2));
  await page.getByRole('button', { name: 'Write the note' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'has not come yet' })).toBeVisible();
  await page.getByLabel('Seen on *').fill(day(0));
  await page.getByLabel('Last day of absence').fill(day(1));
  await pick(page, 'Letter language', 'Français');
  await page.getByRole('button', { name: 'Write the note' }).click();
  const french = await page.getByLabel('Letter text').inputValue();
  expect(french).toContain('ATTESTATION MÉDICALE');
  expect(french).toContain('À\u00a0: À qui de droit');
  expect(french).toContain(`Objet\u00a0: ${MARGARET.first} ${MARGARET.last}`);
  expect(french).toContain('a consulté à cette clinique le');
});
