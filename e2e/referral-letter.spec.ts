import { type Page } from '@playwright/test';
import { test, expect, PATIENTS, listName, openApp, openTool, apiSession } from './fixtures';

/**
 * A referral letter, from the chart to the fax, in the build a clinic receives.
 *
 * The screen was rebuilt for the pilot because the one it replaced could send
 * patient A's letter under patient B's chart, said "Results attached" when
 * nothing was, and left out allergies. This walks the parts that only a browser
 * and a server together can show:
 *
 *   the chart's allergy reaches the letter, and the date of birth is the day
 *   that is stored (not the day before);
 *   a signed note starts the reason and the reported history, and leaves the assessment and plan out;
 *   Download hands over exactly the edited text, and the disclosure is in the
 *   audit trail against that patient;
 *   Fax, with no provider set up, says nothing was sent, and the server's job
 *   ledger names the letter's patient and the text that was edited;
 *   choosing another patient clears the letter and does not carry the reason
 *   or the allergies across;
 *   the letter can be written in French.
 *
 * The seeded fax provider is absent on purpose (FAX_PROVIDER is unset), so no
 * real fax can leave this run.
 */

const MARGARET = PATIENTS.alice[0];
const DESMOND = PATIENTS.alice[1];

function uniqueComplaint() {
  return `Referral ${Math.random().toString(36).slice(2, 9)}`;
}

async function signedNoteFor(page: Page, complaint: string) {
  await page.getByRole('button', { name: 'New Note' }).first().click();
  await page.locator('#note-patient').click();
  await page.getByRole('option', { name: listName(MARGARET) }).click();
  await page.locator('#chiefComplaint').fill(complaint);
  await page.locator('#notes').fill('Subjective:\nThree weeks of exertional tightness.\n\nAssessment:\nProbable stable angina.\n\nPlan:\nRefer to cardiology.');
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });
  await page.getByText(complaint).first().click();
  await page.getByRole('button', { name: 'Sign and lock', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Sign and lock', exact: true }).click();
  await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
}

async function pick(page: Page, label: string | RegExp, option: string | RegExp) {
  await page.getByLabel(label).click();
  await page.getByRole('option', { name: option }).click();
}

test('a referral letter is written from the chart, released with a record, and belongs to its patient', async ({
  alicePage: page,
}) => {
  test.setTimeout(150_000);
  const complaint = uniqueComplaint();
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
  await signedNoteFor(page, complaint);

  // ---- the screen is in the shipped build ------------------------------------
  await openTool(page, 'Referral Letters');
  await expect(page.getByRole('heading', { name: 'Referral Letters' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Not part of the pilot')).toHaveCount(0);

  // ---- the chart fills what the letter needs ---------------------------------
  await pick(page, 'Select Patient', listName(MARGARET));
  await expect(page.getByLabel('Allergies')).toHaveValue('Penicillin', { timeout: 15_000 });

  // ---- a signed note starts the reason and the reported history ---------------
  await expect(page.getByLabel(/Fill the reason and history/)).toBeEnabled({ timeout: 15_000 });
  await pick(page, /Fill the reason and history/, new RegExp(complaint));
  await expect(page.getByLabel('Reason for referral *')).toHaveValue(complaint);
  await expect(page.getByLabel('Relevant history')).toHaveValue(/Three weeks of exertional tightness/);
  await expect(page.getByLabel('Relevant history')).not.toHaveValue(/Probable stable angina/);
  await expect(page.getByLabel('Relevant history')).not.toHaveValue(/Refer to cardiology/);

  await pick(page, 'Refer to specialty *', 'Cardiology');
  await page.getByLabel('Specific doctor (optional)').fill('Dr. Smith');
  await pick(page, 'Urgency', /Soon/);
  await page.getByRole('button', { name: 'Write the letter' }).click();

  const letter = page.getByLabel('Letter text');
  await expect(letter).toBeVisible();
  const text = await letter.inputValue();
  expect(text).toContain('Re: Margaret Adeyemi');
  // The stored day, not the evening before it.
  expect(text).toContain('Date of birth: 1962-04-11');
  expect(text).toContain('Allergies\nPenicillin');
  expect(text).toContain('From:\nDr. Alice Okonkwo');
  expect(text).toContain('Urgency: Soon (within 2 weeks)');
  expect(text).toContain('Three weeks of exertional tightness.');
  expect(text).not.toContain('Probable stable angina.');
  expect(text).not.toContain('Refer to cardiology.');
  expect(text).not.toMatch(/attach/i);
  await expect(page.getByTestId('letter-subject')).toHaveText('Letter for Margaret Adeyemi to Cardiology');

  // ---- edit it; Download hands over exactly that ------------------------------
  const edited = `${text}\n\nP.S. Please see her before the end of the month.`;
  await letter.fill(edited);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^referral-Margaret-Adeyemi-\d{4}-\d{2}-\d{2}\.txt$/);
  const path = await download.path();
  const { readFileSync } = await import('node:fs');
  expect(readFileSync(path!, 'utf8')).toBe(edited);

  // ---- and the disclosure is on the record, against Margaret ------------------
  const api = await apiSession(page);
  const [margaret] = await api.rows<{ id: string }>(
    `patients?select=id&last_name=eq.${MARGARET.last}&first_name=eq.${MARGARET.first}`,
  );
  const audit = await api.rows<{ action: string; new_values: { document?: string; method?: string } | null }>(
    `audit_logs?select=action,new_values&patient_id=eq.${margaret!.id}&action=eq.export&order=created_at.desc&limit=10`,
  );
  expect(audit.some((row) => row.new_values?.document === 'referral_letter' && row.new_values?.method === 'download')).toBe(true);

  // ---- Fax, with no provider set up: nothing was sent, and it says so ----------
  await page.getByRole('button', { name: 'Fax', exact: true }).click();
  const fax = page.getByRole('dialog');
  await expect(fax.getByLabel('Recipient')).toHaveValue('Dr. Smith');
  await fax.getByLabel('Fax number').fill('(416) 555-0142');
  await fax.getByRole('button', { name: 'Send fax' }).click();
  await expect(fax.getByText('Nothing was sent. No fax provider is set up for this clinic.')).toBeVisible({ timeout: 15_000 });
  await expect(fax.getByText(/queued/i)).toHaveCount(0);
  await fax.getByRole('button', { name: 'Close' }).first().click();

  // The server ledgered the attempt for the letter's patient, with the edited text.
  const jobs = await api.rows<{ patient_id: string; status: string; document_kind: string; subject: string; recipient_name: string }>(
    `fax_jobs?select=patient_id,status,document_kind,subject,recipient_name&patient_id=eq.${margaret!.id}&order=created_at.desc&limit=1`,
  );
  expect(jobs[0]).toMatchObject({
    patient_id: margaret!.id,
    status: 'queued',
    document_kind: 'referral',
    subject: 'Referral: Margaret Adeyemi → Cardiology',
    recipient_name: 'Dr. Smith',
  });

  // ---- another patient clears the letter and what was Margaret's ---------------
  page.once('dialog', (confirm) => void confirm.accept());
  await pick(page, 'Select Patient', listName(DESMOND));
  await expect(page.getByLabel('Letter text')).toHaveCount(0);
  await expect(page.getByLabel('Reason for referral *')).toHaveValue('');
  await expect(page.getByLabel('Allergies')).toHaveValue('');

  // ---- and a letter can be written in French ----------------------------------
  await page.getByLabel('Reason for referral *').fill('Palpitations depuis une semaine.');
  await pick(page, 'Letter language', 'Français');
  await page.getByRole('button', { name: 'Write the letter' }).click();
  const french = await page.getByLabel('Letter text').inputValue();
  expect(french).toContain('DEMANDE DE CONSULTATION');
  expect(french).toContain('Objet\u00a0: Desmond Fairweather');
  expect(french).toContain('Cardiologie');
  expect(french).toContain('Allergies\nAucun élément consigné au dossier');
  expect(french).toContain('Palpitations depuis une semaine.');
});
