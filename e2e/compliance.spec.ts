import { execFileSync } from 'node:child_process';
import { type Page } from '@playwright/test';
import { test, expect, openApp } from './fixtures';

/**
 * The Ontario AI-scribe compliance controls, end to end, on the V1 build.
 *
 * Each test maps to a step of the compliance guide (PHIPA/IPC, CPSO, CMPA):
 *   - express consent before the microphone, charted on the note (step 5)
 *   - human-in-the-loop review before anything leaves the app (step 6)
 *   - transcripts purged on signing or within 48 hours, including from the
 *     audit trail, and no scribed audio kept (step 3)
 *   - the public AI-partner notice (step 4, transparency)
 *
 * Database assertions read Postgres directly through psql as the admin role,
 * because "the screen no longer shows it" is not the same claim as "it is gone".
 * Synthetic data only.
 */

const API = process.env.E2E_API_URL ?? 'http://localhost:8080';

function sql(query: string): string {
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url) throw new Error('DATABASE_ADMIN_URL must be set for the compliance spec');
  return execFileSync('psql', [url, '-v', 'ON_ERROR_STOP=1', '-At', '-c', query], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function sqlFails(query: string): string {
  try {
    sql(query);
    return '';
  } catch (err) {
    return String((err as { stderr?: string }).stderr ?? err);
  }
}

function caseMarker() {
  return `CASE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

const consentBox = (page: Page) => page.getByRole('checkbox', { name: /express verbal consent/i });
const nav = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name, exact: true });

async function home(page: Page) {
  await openApp(page);
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.isVisible().catch(() => false)) await skip.click();
}

/** V1: a consultation is opened against a clinic identifier, not a chart. */
async function startConsultation(page: Page, reference: string) {
  await nav(page, 'Consultations').click();
  await page.getByRole('tabpanel').getByRole('button', { name: 'Start Consultation' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').first().fill(reference);
  await dialog.getByRole('button', { name: 'Start Consultation' }).click();
  await expect(dialog).toBeHidden();
}

async function generate(page: Page, id: string, transcript?: string) {
  await page
    .getByRole('textbox', { name: 'Transcript' })
    .fill(transcript ?? `Doctor: any chest pain. Patient: none at all. Cough, ${id}.`);
  await page.getByRole('button', { name: 'Approve speaker draft' }).click();
  await expect(page.getByRole('textbox', { name: 'Generated clinical note' })).toHaveValue(
    new RegExp(`Working impression for ${id}`),
    { timeout: 30_000 },
  );
}

/** Draft and save; returns the stored note id. */
async function draftAndSave(page: Page, id: string) {
  await startConsultation(page, `MRN-${id}`);
  await consentBox(page).check();
  await generate(page, id);
  await page.getByRole('button', { name: 'Save consultation' }).click();
  await expect
    .poll(() => sql(`SELECT count(*) FROM public.patient_notes WHERE notes LIKE '%${id}%'`), { timeout: 20_000 })
    .toBe('1');
  return sql(`SELECT id FROM public.patient_notes WHERE notes LIKE '%${id}%'`);
}

async function openNote(page: Page, id: string) {
  await nav(page, 'Notes').click();
  await page.getByText(id).first().click();
  await expect(page.getByRole('button', { name: 'Download' })).toBeVisible({ timeout: 20_000 });
}

test.describe('Ontario AI-scribe compliance (V1)', () => {
  test.beforeEach(({}, testInfo) => testInfo.setTimeout(120_000));

  test('step 5: no consultation, no consent box; no consent, no microphone', async ({ alicePage: page }) => {
    await home(page);
    await nav(page, 'Consultations').click();
    // Before a patient reference exists the consent tick cannot be given.
    await expect(consentBox(page)).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Start Recording' })).toBeDisabled();

    await startConsultation(page, `MRN-${caseMarker()}`);
    const record = page.getByRole('button', { name: 'Start Recording' });
    await expect(consentBox(page)).not.toBeChecked();
    await expect(record).toBeDisabled();

    await consentBox(page).check();
    await expect(record).toBeEnabled({ timeout: 10_000 });

    // A patient who declines: unticking turns the tool off again.
    await consentBox(page).uncheck();
    await expect(record).toBeDisabled();
  });

  test('step 5: consent disclosure names what is sent and that it leaves Canada', async ({ alicePage: page }) => {
    await home(page);
    await nav(page, 'Consultations').click();
    await expect(consentBox(page)).toHaveAccessibleName(/patient's voice/i);
    await expect(consentBox(page)).toHaveAccessibleName(/outside Canada/i);
  });

  test('step 5: drafting typed notes without the tick asks for consent, and declining sends nothing', async ({
    alicePage: page,
  }) => {
    const id = caseMarker();
    await home(page);
    await startConsultation(page, `MRN-${id}`);

    const prompts: string[] = [];
    page.on('dialog', (d) => {
      prompts.push(d.message());
      void d.dismiss();
    });
    const aiCalls: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && /:8090\/ai|\/ai\//.test(r.url())) aiCalls.push(r.url());
    });
    await page.getByRole('textbox', { name: 'Transcript' }).fill(`Doctor: routine review, ${id}.`);
    await page.getByRole('button', { name: 'Approve speaker draft' }).click();
    await expect.poll(() => prompts.join('\n')).toMatch(/express consent/i);
    await page.waitForTimeout(2_000);
    expect(aiCalls, 'declining consent must not reach the model').toHaveLength(0);
    await expect(page.getByRole('textbox', { name: 'Generated clinical note' })).toHaveCount(0);
    expect(sql(`SELECT count(*) FROM public.patient_notes WHERE notes LIKE '%${id}%'`)).toBe('0');
  });

  test('step 5: consent is charted on the note, recorded for the patient, and cannot be rewritten', async ({
    alicePage: page,
  }) => {
    const id = caseMarker();
    await home(page);
    const noteId = await draftAndSave(page, id);

    expect(
      sql(`SELECT ai_consent_confirmed_at IS NOT NULL, coalesce(ai_consent_notice_version,'') <> '',
              notes LIKE '%AI scribe consent: Patient informed%express verbal consent%'
             FROM public.patient_notes WHERE id = '${noteId}'`),
    ).toBe('t|t|t');

    const granted = sql(`SELECT count(*) FROM public.patient_ai_consent_events e
       JOIN public.patient_notes n ON n.patient_id = e.patient_id
      WHERE n.id = '${noteId}' AND e.action = 'granted'`);
    expect(Number(granted)).toBeGreaterThan(0);

    expect(
      sqlFails(`UPDATE public.patient_notes SET ai_consent_confirmed_at = now() - interval '1 day' WHERE id = '${noteId}'`),
    ).not.toBe('');
  });

  test('step 5: the database refuses an AI note with no consent on it', async () => {
    const [physician, patientId] = sql(`SELECT physician_id || '|' || id FROM public.patients
      WHERE physician_id = (SELECT id FROM public.users WHERE email = 'e2e.alice@example.test') LIMIT 1`).split('|');
    const err = sqlFails(
      `INSERT INTO public.patient_notes (physician_id, patient_id, patient_name, status, notes, ai_draft)
       VALUES ('${physician}', '${patientId}', 'Synthetic', 'pending_review', 'x', 'x')`,
    );
    expect(err).toMatch(/consent/i);
  });

  test('step 6: copying an unsigned AI draft requires the review attestation', async ({ alicePage: page }) => {
    const id = caseMarker();
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write', 'microphone']);
    await home(page);
    await startConsultation(page, `MRN-${id}`);
    await consentBox(page).check();
    await generate(page, id);
    await expect(page.getByText(/verify before billing/i).first()).toBeVisible();

    await page.evaluate(() => navigator.clipboard.writeText('untouched'));
    let message = '';
    page.once('dialog', (d) => {
      message = d.message();
      void d.dismiss();
    });
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect.poll(() => message).toMatch(/reviewed this AI draft/i);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('untouched');

    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain(`Working impression for ${id}`);
    expect(copied).toContain('AI scribe consent:');
  });

  test('steps 3 and 6: export of a draft asks for review; finalizing purges the transcript everywhere', async ({
    alicePage: page,
  }) => {
    test.setTimeout(150_000);
    const id = caseMarker();
    await home(page);
    const noteId = await draftAndSave(page, id);
    expect(sql(`SELECT transcript IS NOT NULL FROM public.patient_notes WHERE id = '${noteId}'`)).toBe('t');

    await page.reload();
    await home(page);
    await openNote(page, id);
    await expect(page.getByText(/verify before billing/i).first()).toBeVisible();

    // Download of an unsigned AI draft sits behind the attestation.
    let prompt = '';
    page.once('dialog', (d) => {
      prompt = d.message();
      void d.dismiss();
    });
    let downloaded = false;
    page.once('download', () => (downloaded = true));
    await page.getByRole('button', { name: 'Download' }).click();
    await page.getByRole('dialog').getByRole('button').filter({ hasText: /Clinical Note|SOAP|Summary/i }).first().click();
    await expect.poll(() => prompt).toMatch(/reviewed this AI draft/i);
    await page.waitForTimeout(1_500);
    expect(downloaded, 'declined attestation must not produce a file').toBe(false);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Finalize Note' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(/Approving finalizes this note/i)).toBeVisible();
    // The attestation is the clinician's to give: it starts unticked.
    const attest = dialog.getByRole('checkbox', { name: /reviewed this clinical note/i });
    if (await attest.isChecked()) await attest.uncheck();
    await expect(dialog.getByRole('button', { name: 'Approve and save' })).toBeDisabled();
    await attest.check();
    await dialog.getByRole('button', { name: 'Approve and save' }).click();
    await expect
      .poll(() => sql(`SELECT signed_at IS NOT NULL OR status = 'approved' FROM public.patient_notes WHERE id = '${noteId}'`), {
        timeout: 20_000,
      })
      .toBe('t');

    expect(
      sql(`SELECT transcript IS NULL AND transcript_turns IS NULL FROM public.patient_notes WHERE id = '${noteId}'`),
    ).toBe('t');
    expect(sql(`SELECT count(*) FROM public.note_drafts WHERE note_id = '${noteId}' AND transcript IS NOT NULL`)).toBe('0');
    expect(
      sql(`SELECT count(*) FROM public.audit_logs
            WHERE (coalesce(old_values,'{}'::jsonb) || coalesce(new_values,'{}'::jsonb))::text LIKE '%any chest pain%'
              AND (old_values->>'id' = '${noteId}' OR new_values->>'id' = '${noteId}')`),
    ).toBe('0');
    expect(
      sql(`SELECT count(*) FROM public.note_revisions WHERE note_id = '${noteId}' AND snapshot::text LIKE '%any chest pain%'`),
    ).toBe('0');
    // The clinical record itself survives.
    expect(sql(`SELECT notes LIKE '%Working impression for ${id}%' FROM public.patient_notes WHERE id = '${noteId}'`)).toBe('t');

    await page.reload();
    await home(page);
    await openNote(page, id);
    await expect(page.getByText(/any chest pain/)).toHaveCount(0);
  });

  test('step 3: an unsigned transcript is purged after the 48-hour window', async ({ alicePage: page, request }) => {
    const id = caseMarker();
    await home(page);
    const noteId = await draftAndSave(page, id);

    const secret = process.env.CRON_SECRET ?? '';
    const run = (q = '') =>
      request.post(`${API}/cron/purge-transcripts${q}`, { headers: { 'x-cron-secret': secret } });

    // Inside the window the job leaves it alone.
    expect((await run()).ok()).toBeTruthy();
    expect(sql(`SELECT transcript IS NOT NULL FROM public.patient_notes WHERE id = '${noteId}'`)).toBe('t');

    // Unreachable without the secret.
    expect((await request.post(`${API}/cron/purge-transcripts`)).status()).toBeGreaterThanOrEqual(401);

    // Age the synthetic note past 48 hours. The trigger would clear it on this
    // very write, so it is bypassed for the back-dating only.
    sql(`BEGIN; ALTER TABLE public.patient_notes DISABLE TRIGGER aaa_scribe_retention_and_consent;
         UPDATE public.patient_notes SET created_at = now() - interval '49 hours' WHERE id = '${noteId}';
         ALTER TABLE public.patient_notes ENABLE TRIGGER aaa_scribe_retention_and_consent; COMMIT;`);
    expect(sql(`SELECT transcript IS NOT NULL FROM public.patient_notes WHERE id = '${noteId}'`)).toBe('t');

    const dry = await (await run('?dryRun=true')).json();
    expect(dry.dryRun).toBe(true);
    expect(dry.purged).toBeGreaterThanOrEqual(1);
    expect(sql(`SELECT transcript IS NOT NULL FROM public.patient_notes WHERE id = '${noteId}'`)).toBe('t');

    const real = await (await run()).json();
    expect(real.purged).toBeGreaterThanOrEqual(1);
    expect(sql(`SELECT transcript IS NULL FROM public.patient_notes WHERE id = '${noteId}'`)).toBe('t');
    expect(sql(`SELECT notes LIKE '%Working impression for ${id}%' FROM public.patient_notes WHERE id = '${noteId}'`)).toBe('t');
  });

  test('step 3: a recorded encounter is transcribed and no audio is kept', async ({ alicePage: page }) => {
    const id = caseMarker();
    await home(page);
    await startConsultation(page, `MRN-${id}`);
    await consentBox(page).check();
    await page.getByRole('button', { name: 'Start Recording' }).click();
    await expect(page.getByRole('button', { name: 'Stop Recording' })).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(3_000);
    await page.getByRole('button', { name: 'Stop Recording' }).click();
    await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue(/stub transcription/i, {
      timeout: 45_000,
    });
    expect(sql(`SELECT count(*) FROM public.patient_notes WHERE audio_path IS NOT NULL`)).toBe('0');
  });

  test('audit chain still verifies after all of the above', async () => {
    expect(sql(`SELECT count(*) FROM public.verify_audit_chain() WHERE broken_links > 0 OR forked_rows > 0`)).toBe('0');
  });

  test('step 4: the public site names the AI partners and never DeepSeek', async ({ page }) => {
    for (const path of ['/', '/features', '/how-it-works', '/faq']) {
      await page.goto(path);
      await expect(page.getByText(/powered by our AI partners, OpenAI and Anthropic/i)).toBeVisible();
      await expect(page.getByText(/DeepSeek/i)).toHaveCount(0);
    }
    // The privacy policy explains AI scribe use, cross-border processing and consent.
    await page.goto('/privacy');
    await expect(page.getByText(/We use AI services to transcribe recordings/i)).toBeVisible();
    await expect(page.getByText(/Processing is therefore not limited to Canada/i)).toBeVisible();
    await expect(page.getByText(/DeepSeek/i)).toHaveCount(0);
    await page.goto('/terms');
    await expect(page.getByText(/DeepSeek/i)).toHaveCount(0);
  });
});
