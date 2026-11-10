import { test, expect, openApp, apiSession, PATIENTS, listName } from './fixtures';

/**
 * "Write from this visit", in the build a clinician receives: a document asked
 * for in their own words, written from the note, shown as a draft, and saved
 * nowhere.
 *
 * The model is the stub gateway. It writes the request back with one fact from
 * the note and one blank, which is enough to see that the request and the note
 * arrived, that the blank is counted, and that the note itself is untouched.
 */
test('a document is drafted from the note, counted for blanks, and changes nothing in the chart', async ({ alicePage: page }) => {
  test.setTimeout(90_000);
  const patient = PATIENTS.alice[1];
  const complaint = `Work note ${Date.now()}`;
  const body = 'Assessment: Acute low back strain.\nPlan: Rest for three days. Naproxen 500 mg twice daily.';

  // The patient's consent to AI processing, recorded where it is asked for.
  await openApp(page);
  await page.getByRole('button', { name: 'Consultations' }).first().click();
  await page.locator('#scribe-patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  const consentSaved = page.waitForResponse((response) => /\/patients\/[^/]+\/ai-consent$/.test(new URL(response.url()).pathname) && response.request().method() === 'POST');
  await page.locator('#scribe-ai-consent').check();
  await consentSaved;

  await page.getByRole('button', { name: 'New Note' }).first().click();
  await page.locator('#note-patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await page.locator('#chiefComplaint').fill(complaint);
  await page.locator('#notes').fill(body);
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });
  await page.getByText(complaint).first().click();

  await expect(page.getByText('Write from this visit', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('This note is not signed yet. The draft is written from it as it stands now.')).toBeVisible();

  // A starting point fills the request and leaves it to be finished.
  const request = page.getByLabel('What should it write?');
  await page.getByRole('button', { name: 'Note for work or school' }).click();
  await expect(request).toHaveValue('Write a short note for work or school: what the patient needs and for how long. ');
  await request.pressSequentially('For her employer.');

  const sent: string[] = [];
  page.on('request', (outgoing) => { if (outgoing.url().endsWith('/ai/write-from-visit')) sent.push(outgoing.postData() ?? ''); });
  await page.getByRole('button', { name: 'Write draft' }).click();

  const draft = page.getByLabel('Draft', { exact: true });
  await expect(draft).toHaveValue(/Seen today for: Acute low back strain\./, { timeout: 20_000 });
  await expect(draft).toHaveValue(/Requested: Write a short note for work or school.*For her employer\./);
  await expect(page.getByText('A draft for you to read and correct. It is not saved in the chart and nothing is sent.')).toBeVisible();
  await expect(page.getByText('Blanks (***) left to fill: 1.')).toBeVisible();

  expect(sent).toHaveLength(1);
  const asked = JSON.parse(sent[0]!) as Record<string, unknown>;
  expect(asked).toMatchObject({ note: body, signed: false, aiConsent: true });
  expect(typeof asked.patientId).toBe('string');

  // The clinician fills the blank: the draft is theirs, and the count follows.
  await draft.fill('To the employer,\n\nSeen today for: Acute low back strain.');
  await expect(page.getByText(/Blanks \(\*\*\*\) left to fill/)).toHaveCount(0);

  // Nothing was written to the chart: the note is as it was saved, and no
  // document was stored for it.
  const api = await apiSession(page);
  const notes = await api.rows<{ notes: string; signed_at: string | null }>(`patient_notes?select=notes,signed_at&chief_complaint=eq.${encodeURIComponent(complaint)}`);
  expect(notes).toEqual([{ notes: body, signed_at: null }]);

  // And the draft is not kept: it is gone with the screen it was on.
  await page.reload();
  await openApp(page);
  await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
  await page.getByText(complaint).first().click();
  await expect(page.getByText('Write from this visit', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Draft', { exact: true })).toHaveCount(0);
});
