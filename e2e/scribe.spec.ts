import { type Page, type Response } from '@playwright/test';
import { test, expect, openApp, listName } from './fixtures';

/**
 * The workflow this product sells: record an encounter, have a note drafted
 * from it, review and approve it, export it.
 *
 * It had no end-to-end coverage at all. The existing notes spec proves a
 * hand-TYPED note reaches Postgres, which is a different claim — it exercises
 * none of the drafting, none of the review state machine, and none of the
 * export. Having gated the product down to this one workflow, three of its four
 * steps were unverified.
 *
 * WHAT IS REAL HERE AND WHAT IS NOT. Everything except the model. A stub
 * gateway (e2e/stub-gateway.mjs) answers in the model's place, so the API's own
 * /ai route runs, the PHI disclosure is written before anything is transmitted,
 * and the note is inserted by the real code into real Postgres under RLS as a
 * non-BYPASSRLS role. The stub echoes a marker out of the transcript into the
 * note it returns, which is the point: a canned reply would only prove that a
 * note appeared, while the marker proves THIS transcript travelled from the
 * browser, through the API, into the generated note, and into the row that
 * survives a reload.
 *
 * No assertion here depends on note quality. Whether the drafted note is
 * clinically good is what server/src/ai/evals measures; this asks only whether
 * the pipe carries what was put in it.
 *
 * MICROPHONE CAPTURE is exercised by the recording test, through Chromium's
 * synthetic audio device: getUserMedia is answered with a generated tone, so
 * MediaRecorder produces real frames that are encoded, uploaded and sent for
 * transcription by the real code. What the audio CONTAINS is not the point and
 * nothing asserts on it — the stub returns fixed text, and the claim under test
 * is that a recording made in the browser reaches the transcript box at all.
 *
 * The drafting tests type into the transcript box instead, deliberately: they
 * are about what happens to a transcript, and routing them through the
 * recorder would make them slower and would fail for two unrelated reasons.
 */

/**
 * Screenshots for the docs, written only when asked for. Same convention as
 * finish-day.spec.ts: the spec asserts either way, so an image can never be
 * the thing that makes a test pass.
 */
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR;

async function shot(page: Page, name: string) {
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
}

function caseMarker() {
  return `CASE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

const SOAP_HEADINGS = ['Subjective', 'Objective', 'Assessment', 'Plan'];

/** Each row in the note list is a button; click the row, not the text inside it. */
async function openNote(page: import('@playwright/test').Page, id: string) {
  await page.getByRole('button').filter({ hasText: id }).first().click();
}

/**
 * Opens the scribe — now a main-nav entry, as the pilot's central screen should be.
 *
 * The patient is chosen first when one is given. The session binds to whoever
 * is named before the first word is captured, and the picker is fixed from
 * then on, so choosing at attach time is no longer possible: the transcript
 * and the retained audio already belong to somebody.
 */
async function openScribe(page: Page, patient: { first: string; last: string }) {
  let refusedNotice: { response: Response; receivedAt: number } | undefined;
  const observeNotice = (response: Response) => {
    if (response.url().endsWith('/ai/boundary') && !response.ok()) {
      refusedNotice = { response, receivedAt: Date.now() };
    }
  };
  page.on('response', observeNotice);
  try {
    await page.getByRole('button', { name: 'Consultations' }).first().click();
    await expect(page.getByRole('button', { name: /Generate .* Note/ })).toBeVisible({ timeout: 15_000 });
    await page.locator('#scribe-patient').click();
    await page.getByRole('option', { name: listName(patient) }).click();
    await expect(page.getByRole('status').filter({ hasText: /Visit workspace: (Ready to autosave|An unfinished visit is available|Visit saved on server)/ })).toBeVisible();
    const resume = page.getByRole('button', { name: 'Confirm patient and resume here' });
    if (await resume.isVisible()) {
      page.once('dialog', dialog => dialog.accept());
      await resume.click();
    }
    const consent = page.getByRole('checkbox', { name: /I have obtained/i });
    const retryNotice = page.getByRole('button', { name: 'Retry processing notice', exact: true });
    await expect.poll(async () => await consent.isEnabled() || await retryNotice.isVisible()).toBe(true);
    if (await retryNotice.isVisible()) {
      // Repeated synthetic visits can exhaust the genuine notice-read allowance.
      // Exercise the explicit recovery control, not a higher CI/production limit,
      // automatic request replay, or a retry of the whole test. Other errors fail.
      expect(refusedNotice?.response.status()).toBe(429);
      expect((await refusedNotice!.response.json()).code).toBe('rate_limited');
      const seconds = Number(refusedNotice!.response.headers()['retry-after']);
      expect(Number.isFinite(seconds) && seconds >= 0 && seconds <= 60).toBe(true);
      const remaining = Math.max(0, refusedNotice!.receivedAt + seconds * 1000 - Date.now());
      test.setTimeout(test.info().timeout + remaining + 1000);
      await page.waitForTimeout(remaining + 100);
      await retryNotice.click();
    }
    // One explicit notice retry at most, then normal acknowledged consent.
    await expect(consent).toBeEnabled();
    await consent.check();
    await expect(page.getByText('Consent saved for this patient.', { exact: true })).toBeVisible();
  } finally {
    page.off('response', observeNotice);
  }
}

async function createPatient(page: Page, p: { first: string; last: string }) {
  await page.getByRole('button', { name: 'Patients' }).first().click();
  await page.getByRole('button', { name: 'Add Patient' }).first().click();
  await page.locator('#firstName').fill(p.first);
  await page.locator('#lastName').fill(p.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(p)).first()).toBeVisible({ timeout: 15_000 });
}

async function draftFrom(page: Page, transcript: string) {
  await page.locator('#transcript').fill(transcript);
  await page.getByRole('button', { name: /Generate .* Note/ }).click();
}

function savedRecordingTranscript(page: Page) {
  return page.waitForResponse(response => {
    if (!response.url().endsWith('/scribe/workspace/save') || response.status() !== 200) return false;
    const body = response.request().postDataJSON() as { payload?: { transcript?: string; includedSegments?: Record<string, number> } };
    return body.payload?.transcript === 'stub transcription' && Object.values(body.payload.includedSegments ?? {}).some(count => count >= 1);
  });
}

test.describe('the scribe workflow', () => {
  test('clinic check verifies synthetic storage and exports a previewed identifier-free report', async ({ alicePage: page }) => {
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await openApp(page);
    await page.getByRole('button', { name: 'Consultations' }).first().click();
    await page.getByText('Ready for clinic', { exact: true }).click();
    const response = page.waitForResponse(r => r.url().endsWith('/scribe/clinic-check') && r.request().method() === 'POST');
    const upload = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/gptdoc-diagnostics/browser/'));
    const completion = page.waitForResponse(r => r.url().endsWith('/scribe/clinic-upload/complete'));
    await page.getByRole('button', { name: 'Check connections', exact: true }).click();
    const result = await response;
    expect(result.request().postDataJSON()).toEqual({}); expect(result.ok()).toBe(true);
    expect(await result.json()).toEqual({ schemaVersion: 1, storage: 'passed' });
    const stored = await upload;
    expect(stored.ok()).toBe(true);
    expect(stored.request().headers()['x-amz-checksum-sha256']).toBe('2RMc6vE6ApNca8+PniACidZeAaAxMqMkNoss5PXdNWI=');
    expect(new URL(stored.url()).searchParams.has('x-amz-checksum-sha256')).toBe(false);
    expect(await (await completion).json()).toEqual({ schemaVersion: 1, storage: 'passed' });
    await expect(page.getByText('Synthetic write, verification and cleanup passed', { exact: true })).toHaveCount(2);
    await page.getByRole('button', { name: 'Report a problem', exact: true }).click();
    await page.getByRole('button', { name: 'Preview technical report', exact: true }).click();
    const preview = await page.getByLabel('Technical report preview', { exact: true }).innerText();
    const report = JSON.parse(preview);
    expect(report.schemaVersion).toBe(1); expect(report.clinicCheck.storage).toBe('passed');
    expect(report.clinicCheck.browserUpload).toBe('passed');
    expect(preview).not.toMatch(/access_token|patientId|noteId|sessionId|https?:|Bearer /);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download technical report', exact: true }).click();
    expect((await download).suggestedFilename()).toBe('gptdoc-technical-report.json');
  });
  test('a failed recovery link retries the same upload and survives reload', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await openApp(page);
    const patient = { first: 'Synthetic', last: `Flush-${caseMarker()}` };
    await createPatient(page, patient);
    await openScribe(page, patient);

    // Real local MinIO: the API must HEAD and validate the exact stored bytes.
    // Only the first completion acknowledgement is refused by this test.
    let uploads = 0;
    const endpoint = process.env.S3_ENDPOINT ?? 'http://localhost:9000';
    page.on('request', request => {
      if (request.url().startsWith(`${endpoint}/`) && request.method() === 'PUT') uploads++;
    });
    let linkAttempts = 0;
    const completedIds: string[] = [];
    await page.route('**/scribe/recordings/complete', async route => {
      if (route.request().method() === 'POST') {
        completedIds.push(route.request().postDataJSON().uploadId);
        if (++linkAttempts === 1) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Synthetic completion failure' }) });
      }
      return route.continue();
    });

    const persistedTranscript = savedRecordingTranscript(page);
    await page.getByRole('button', { name: 'Start Recording' }).click();
    await expect(page.getByText('Recording…')).toBeVisible();
    await page.waitForTimeout(2_000);
    await page.getByRole('button', { name: 'Finish Recording' }).click();
    await expect(page.locator('#transcript')).toHaveValue('stub transcription');
    await expect(page.getByText(/Some recovery audio is only in this tab/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start Recording' })).toBeDisabled();
    expect(uploads).toBe(1);
    await page.getByRole('button', { name: 'Retry recovery save' }).click();
    await expect(page.getByText(/Some recovery audio is only in this tab/)).toBeHidden();
    expect(linkAttempts).toBe(2);
    expect(new Set(completedIds).size).toBe(1);
    expect(uploads).toBe(1);
    await persistedTranscript;

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible();
    await openScribe(page, patient);
    await expect(page.locator('#transcript')).toHaveValue('stub transcription');
    await expect(page.getByText(/Recovered text is not saved yet/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Recover it' })).toHaveCount(0);
    expect(uploads).toBe(1);
  });

  for (const persistTranscript of [false, true]) test(`lost PUT acknowledgement restores ${persistTranscript ? 'saved text without duplicating it' : 'audio when no transcript was saved'}`, async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await openApp(page);
    const patient = { first: 'Synthetic', last: `LostAck-${caseMarker()}` };
    await createPatient(page, patient);
    await openScribe(page, patient);
    const persistedTranscript = persistTranscript ? savedRecordingTranscript(page) : null;
    if (!persistTranscript) await page.route('**/transcribe-audio', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Synthetic unavailable transcription' }) }));
    const endpoint = process.env.S3_ENDPOINT ?? 'http://localhost:9000';
    let uploads = 0;
    await page.route(`${endpoint}/**`, async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      uploads++;
      // Store the actual encrypted, checksummed object, then lose the reply.
      const response = await route.fetch();
      expect(response.ok()).toBeTruthy();
      await route.abort('failed');
    });
    await page.getByRole('button', { name: 'Start Recording' }).click();
    await expect(page.getByText('Recording…')).toBeVisible();
    await page.waitForTimeout(2_000);
    await page.getByRole('button', { name: 'Finish Recording' }).click();
    await expect(page.getByText(/Some recovery audio is only in this tab/)).toBeVisible();
    expect(uploads).toBe(1);
    if (persistedTranscript) await persistedTranscript;
    await page.reload();
    if (!persistTranscript) await page.unroute('**/transcribe-audio');
    await expect(page.getByText('Welcome back')).toBeVisible();
    await openScribe(page, patient);
    if (!persistTranscript) await page.getByRole('button', { name: 'Recover it' }).click();
    await expect(page.locator('#transcript')).toHaveValue('stub transcription');
    if (persistTranscript) {
      await expect(page.getByText(/Recovered text is not saved yet/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Recover it' })).toHaveCount(0);
    }
    expect(uploads).toBe(1);
  });

  test('recovered audio remains available after a failed note save and reload', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await openApp(page);
    const patient = { first: 'Synthetic', last: `Recovery-${caseMarker()}` };
    await createPatient(page, patient);

    const api = process.env.VITE_API_URL ?? 'http://localhost:8080';
    const http = page.context().request;
    const refreshed = await http.post(`${api}/auth/refresh`);
    expect(refreshed.ok()).toBeTruthy();
    const session = await refreshed.json() as { accessToken: string; user: { id: string } };
    const headers = { Authorization: `Bearer ${session.accessToken}` };
    const patients = await http.get(`${api}/data/patients?last_name=eq.${patient.last}`, { headers });
    expect(patients.ok()).toBeTruthy();
    const [savedPatient] = await patients.json() as { id: string }[];
    expect(savedPatient?.id).toBeTruthy();
    const key = `${session.user.id}/synthetic-recovery-${patient.last}.wav`;
    const created = await http.post(`${api}/data/encounter_recordings`, { headers, data: {
      physician_id: session.user.id, patient_id: savedPatient.id,
      segment_keys: [key], duration_seconds: 1, status: 'recording',
    } });
    expect(created.ok()).toBeTruthy();
    const [recording] = await created.json() as { id: string }[];

    // The recovery lookup, URL signer, consent/disclosure, transcription API
    // and database are real. Only the object bytes and model are synthetic.
    // This proves the handoff/reload contract, NOT an S3 storage round trip.
    const wav = Buffer.alloc(44 + 32_000);
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16_000, 24); wav.writeUInt32LE(32_000, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36);
    wav.writeUInt32LE(32_000, 40);
    await page.route(`**/${key}?*`, route => route.fulfill({ status: 200, contentType: 'audio/wav', body: wav }));
    let attemptedDeletes = 0;
    await page.route('**/scribe/recordings/close', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      attemptedDeletes++;
      // Never contact real storage, even if the premature-delete bug regresses.
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Synthetic cleanup failure' }) });
    });
    await openScribe(page, patient);
    await page.getByRole('button', { name: 'Recover it' }).click();
    await expect(page.locator('#transcript')).toHaveValue('stub transcription');
    await expect(page.getByText(/Recovered text is not saved yet/)).toBeVisible();
    await page.getByRole('button', { name: /Generate .* Note/ }).click();
    const attach = page.getByRole('button', { name: 'Attach to encounter' });
    await expect(attach).toBeEnabled();

    await page.route('**/scribe/workspace/attach', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Synthetic note save failure' }) });
    });
    await attach.click();
    await expect(page.getByText('Could not attach', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry unconfirmed workspace action' })).toBeVisible();
    expect(attemptedDeletes).toBe(0);
    const read = await http.get(`${api}/data/encounter_recordings?id=eq.${recording.id}`, { headers });
    expect(read.ok()).toBeTruthy();
    const [source] = await read.json() as { status: string; segment_keys: string[] }[];
    expect(source.status).toBe('recording');
    expect(source.segment_keys).toEqual([key]);

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await openScribe(page, patient);
    // The workspace restores already-transcribed text, without transcribing
    // and appending the same retained recording a second time.
    await expect(page.getByText('An unfinished recording is waiting')).toHaveCount(0);
    await expect(page.locator('#transcript')).toHaveValue('stub transcription');
    expect(attemptedDeletes).toBe(0);
  });

  /**
   * One journey rather than four tests.
   *
   * Each scribe test costs a sign-in, a generation and several authenticated
   * reads, and splitting the assertions across separate tests re-pays that cost
   * to assert one more thing about the same note. It is also how a clinician
   * actually uses this: they do not draft a note, leave, and come back to
   * approve a different one. Splitting it was making the suite slower and less
   * like the thing it models, for no extra coverage.
   */
  test('a transcript becomes a note that is stored, reviewable and approvable', async ({
    alicePage: page,
  }) => {
    // The whole workflow in one test: generate, attach, two reloads, approve,
    // export. It runs well past the 45s the rest of the suite is held to, and
    // that ceiling is right for the others — a single-screen assertion taking
    // 45 seconds is a hang, not a slow test. Raised here rather than globally
    // so the loose bound applies only to the test that has earned it.
    //
    // It was previously finishing in ~43s, which is a fragile place to sit: the
    // export step pushed it over and the whole suite went red, including two
    // tests with nothing wrong with them.
    test.setTimeout(150_000);

    const id = caseMarker();
    const spoken = `Doctor: any chest pain. Patient: none at all. Ongoing cough, ${id}.`;

    await openApp(page);
    const patient = { first: 'Scribe', last: `Visit-${id}` };
    await createPatient(page, patient);
    await openScribe(page, patient);
    await draftFrom(page, spoken);

    // The marker came out of the transcript, so its presence here means the
    // text reached the model path rather than a default note being rendered.
    await expect(page.getByText(`Working impression for ${id}`)).toBeVisible({ timeout: 30_000 });

    // Every heading the default template asked for. A note missing these is
    // the failure the next test covers, and it must not pass silently here.
    for (const heading of SOAP_HEADINGS) {
      await expect(page.getByText(heading, { exact: false }).first()).toBeVisible();
    }

    await page.getByRole('button', { name: 'Attach to encounter' }).click();
    await expect(page.getByRole('button', { name: 'Attached' })).toBeVisible({ timeout: 20_000 });

    // The reload is the assertion, as it is in the notes spec: rendering after
    // a save proves component state, surviving a reload proves Postgres.
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await expect(page.getByText(id).first()).toBeVisible({ timeout: 20_000 });

    await openNote(page, id);

    // A drafted note that cannot be checked against what was said is not
    // reviewable — the clinician would be attesting to a summary with no
    // source. The transcript is stored with the note for exactly that reason.
    // It renders in a textarea, so it is a VALUE, not text content.
    await expect(page.getByPlaceholder(/visit transcript/i)).toHaveValue(/any chest pain/, {
      timeout: 20_000,
    });

    // Exact, because the Approve BUTTON satisfies a substring match for
    // "Approve" and the assertion would pass without the status ever changing.
    await page.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    // Signing is a confirmed act now: the dialog reads back who is being signed
    // for, and its button stays disabled until the clinician attests. Scoped to
    // the dialog because the trigger behind it carries the same name.
    const signDialog = page.getByRole('dialog');
    await expect(signDialog.getByText(/locks this note permanently/i)).toBeVisible();
    await signDialog.getByRole('checkbox').check();
    await signDialog.getByRole('button', { name: 'Sign and lock', exact: true }).click();
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // Approval is a clinical attestation. Held only in React state it would
    // read as approved to whoever clicked and as a draft to everyone else.
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await openNote(page, id);
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // Export, the last step of the workflow and the one that puts a chart on
    // somebody's disk. The download event is the assertion: the dialog closing
    // and a history row appearing would both happen if the file were never
    // produced.
    //
    // It also exercises the ordering the export now depends on — the
    // disclosure is recorded first and the file is only generated if that
    // succeeded, so a download arriving at all means the audit row was written.
    await page.getByRole('button', { name: 'Download Note PDF' }).click();
    await expect(page.getByText('Choose PDF format')).toBeVisible({ timeout: 10_000 });

    const download = await Promise.all([
      page.waitForEvent('download', { timeout: 30_000 }),
      page.getByRole('button').filter({ hasText: /Clinical Note Summary/ }).first().click(),
    ]).then(([d]) => d);

    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  });

  test('a grounding result does not outlive the note it described', async ({ alicePage: page }) => {
    // The panel's most dangerous state is a reassuring result left on screen
    // after the clinician edited the note — they edit BECAUSE of the result,
    // so the stale version of it is exactly the one that says "no issues".
    test.setTimeout(120_000);

    const id = caseMarker();
    await openApp(page);
    const patient = { first: 'Ground', last: `Check-${id}` };
    await createPatient(page, patient);
    await openScribe(page, patient);
    await draftFrom(page, `Doctor: ongoing cough, ${id}.`);
    await expect(page.getByText(`Working impression for ${id}`)).toBeVisible({ timeout: 30_000 });

    await page.getByRole('button', { name: 'Attach to encounter' }).click();
    await expect(page.getByRole('button', { name: 'Attached' })).toBeVisible({ timeout: 20_000 });

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await openNote(page, id);

    await page.getByRole('button', { name: /Check note/i }).click();
    // The stub answers the audit shape, so a real result renders rather than
    // the inconclusive state.
    await expect(page.getByText(/No issues flagged across \d+ assertions/i)).toBeVisible({
      timeout: 30_000,
    });

    // Edit the note. The result described the previous text and must go.
    const noteBox = page.getByPlaceholder(/clinical note/i).first();
    await noteBox.click();
    await noteBox.press('End');
    await noteBox.pressSequentially(' Added after the check.');

    await expect(page.getByText(/No issues flagged across \d+ assertions/i)).toBeHidden({
      timeout: 10_000,
    });
    // It used to empty itself entirely here, and this asserted that the button
    // had gone back to offering a first check. Emptying threw away findings
    // about lines the clinician had not touched, which made the panel unusable
    // on the notes it is useful on — so the result is now KEPT and marked as
    // describing an earlier version. The safety property above is unchanged and
    // is the one that matters: no reassurance survives the edit. What is
    // asserted here now is that the panel says why, rather than going quiet.
    await expect(page.getByText(/These findings describe an earlier version/i)).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
  });

  test('warns when the model ignores the template it was given', async ({ alicePage: page }) => {
    const id = caseMarker();
    const patient = { first: 'Scribe', last: `Template-${id}` };

    await openApp(page);
    // Consent is cross-border processing consent for a named patient, so a
    // session with nobody in it cannot reach the model at all.
    await createPatient(page, patient);
    await openScribe(page, patient);
    // The stub answers this marker with prose carrying none of the headings.
    await draftFrom(page, `NO-HEADINGS. Doctor: routine review. Patient: no change, ${id}.`);

    // Presenting unstructured prose as though it were the clinician's chosen
    // template is the quiet failure worth guarding: they would file it
    // believing it has the sections they asked for. The toast puts the phrase
    // in both its title and its body, hence first().
    await expect(page.getByText(/without its sections/i).first()).toBeVisible({ timeout: 30_000 });
  });

  test('changing the patient withdraws the consent given for the last one', async ({
    alicePage: page,
  }) => {
    test.setTimeout(90_000);
    const ada = { first: 'Scribe', last: `Ada-${caseMarker()}` };
    const ben = { first: 'Scribe', last: `Ben-${caseMarker()}` };

    await openApp(page);
    await createPatient(page, ada);
    await createPatient(page, ben);

    // Consent for Ada. It is written to Ada's chart, which is what makes
    // carrying it to anyone else a record of consent they never gave.
    await openScribe(page, ada);
    await expect(page.getByRole('button', { name: 'Start Recording' })).toBeEnabled();

    // The same session, pointed at Ben before anything is captured.
    await page.locator('#scribe-patient').click();
    await page.getByRole('option', { name: listName(ben) }).click();

    // Consent does not follow him, so the microphone closes again.
    await expect(page.getByRole('button', { name: 'Start Recording' })).toBeDisabled();
    await expect(page.getByRole('checkbox', { name: /I have obtained/i })).not.toBeChecked();
  });

  test('a recorded encounter is stored with its audio and plays back', async ({
    alicePage: page,
  }) => {
    test.setTimeout(120_000);
    const patient = { first: 'Scribe', last: `Audio-${caseMarker()}` };

    await openApp(page);
    await createPatient(page, patient);
    await openScribe(page, patient);

    await page.getByRole('button', { name: 'Start Recording' }).click();
    await expect(page.getByRole('button', { name: 'Finish Recording' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText('Recording…')).toBeVisible();
    await page.waitForTimeout(3_000);
    await page.getByRole('button', {name:/Mark this moment/}).click();
    const bookmark = page.getByRole('checkbox', {name:/Review · \d+:\d\d/});
    await expect(bookmark).toBeVisible();
    await page.getByRole('button', { name: 'Finish Recording' }).click();

    await expect(page.locator('#transcript')).toHaveValue(/stub transcription/i, {
      timeout: 45_000,
    });
    await page.getByRole('button', {name:'Play from here'}).click();
    await expect.poll(() => page.locator('audio').evaluate((player: HTMLAudioElement) => player.currentTime)).toBeGreaterThan(0);
    await bookmark.check();

    await page.getByRole('button', { name: /Generate .* Note/ }).click();
    await expect(page.getByRole('button', { name: 'Attach to encounter' })).toBeEnabled({
      timeout: 45_000,
    });
    await page.getByRole('button', { name: 'Attach to encounter' }).click();
    await expect(page.getByRole('button', { name: 'Attached' })).toBeVisible({ timeout: 30_000 });
    await expect(bookmark).toHaveCount(0);

    // The note carries the recording, and the recording comes back. Until the
    // end-to-end job had a bucket, uploadAudio() signed a PUT at AWS, got a
    // 301, and returned null — so the note was stored without its audio and
    // nothing said so. No spec had ever recorded *and* attached, which is why
    // that went unseen.
    // Reload before looking for it. The scribe inserts the note itself rather
    // than through Index's save path, so the note list it holds is stale until
    // the page is loaded again — the same reason the spec above reloads.
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });

    // The note list shows the chart's display name, which is "First Last" —
    // not `listName`, which is the "Last, First" the patient picker uses.
    const displayName = `${patient.first} ${patient.last}`;
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await page.getByRole('button').filter({ hasText: displayName }).first().click();
    await expect(page.getByText('Encounter recording')).toBeVisible({ timeout: 20_000 });

    const player = page.locator('audio');
    await expect(player).toHaveCount(1, { timeout: 20_000 });
    // readyState >= 1 is HAVE_METADATA: the browser fetched the object from
    // storage and parsed it. Not 4, which would additionally require the whole
    // clip to buffer — a stricter claim than "the audio came back", and one
    // that would make this test depend on how eagerly Chromium buffers.
    await expect
      .poll(async () => player.evaluate((el: HTMLAudioElement) => el.readyState), {
        timeout: 30_000,
      })
      .toBeGreaterThanOrEqual(1);
  });

  test('a recording is captured and transcribed into the transcript box', async ({
    alicePage: page,
  }) => {
    const patient = { first: 'Scribe', last: `Mic-${caseMarker()}` };

    await openApp(page);
    // A patient before a microphone: recording is refused until the encounter
    // is bound, so that captured audio belongs to a named chart from the first
    // frame rather than being assigned to one afterwards.
    await createPatient(page, patient);
    await openScribe(page, patient);

    // Nothing typed: whatever ends up in the box has to have come from the
    // recorder, or this test proves nothing.
    await expect(page.locator('#transcript')).toHaveValue('');

    await page.getByRole('button', { name: 'Start Recording' }).click();
    // The button flipping is the app's own confirmation that getUserMedia was
    // answered — without the fake device it would still be asking, or refused.
    await expect(page.getByRole('button', { name: 'Finish Recording' })).toBeVisible({
      timeout: 20_000,
    });

    // Long enough for MediaRecorder to emit frames worth encoding. An empty
    // recording would upload and transcribe just as happily and assert nothing.
    await expect(page.getByText('Recording…')).toBeVisible();
    await page.waitForTimeout(3_000);

    await page.getByRole('button', { name: 'Finish Recording' }).click();

    // Server-side transcription is the authoritative path — see
    // useVoiceDictation, where browser recognition is a preview that is
    // discarded when the server transcript arrives. The stub gateway answers
    // /audio/transcriptions with fixed text, so this asserts the round trip:
    // captured in the browser, uploaded, transcribed, rendered.
    await expect(page.locator('#transcript')).toHaveValue(/stub transcription/i, {
      timeout: 45_000,
    });
  });

  /**
   * The recording controls, end to end, through a real capture graph.
   *
   * Chromium's fake device answers getUserMedia with a generated tone, so the
   * whole path is the real one: a MediaStream, an AudioContext, the
   * ScriptProcessor the scribe actually uses, the downsample, the durable
   * flush, the upload and the transcription. What the audio CONTAINS is not
   * the point and nothing asserts on it — the stub gateway returns fixed text.
   * The claim is that a recording paused in the middle still arrives whole.
   *
   * WHAT THIS DOES NOT COVER. The fake device is one synthetic input; it
   * cannot exercise choosing between two real microphones, unplugging one, or
   * an operating system taking the device away. Those are in the manual matrix
   * (docs/scribe-recording-test-matrix.md) and are marked there as hardware
   * checks, not simulated ones.
   */
  test('an encounter paused mid-recording is resumed and transcribed whole', async ({
    alicePage: page,
  }) => {
    const patient = { first: 'Scribe', last: `Pause-${caseMarker()}` };

    await openApp(page);
    await createPatient(page, patient);
    await openScribe(page, patient);

    // The picker names a device before anything is recorded. With the fake
    // device there is one input, so this asserts the control exists and is
    // usable rather than that a particular headset was chosen.
    await expect(page.getByLabel('Microphone')).toBeVisible();
    await shot(page, '1-microphone-setup');

    // The local input test: a meter, and copy that does not overclaim.
    await page.getByText('Ready for clinic', { exact: true }).click();
    await page.getByRole('checkbox', { name: /Everyone present agrees to this local audio check/ }).check();
    await page.getByRole('button', { name: 'Test microphone' }).click();
    await expect(page.getByRole('meter', { name: 'Test microphone level', exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(/Sound detected does not verify speaker identity or transcription accuracy/)).toBeVisible();
    await shot(page, '2-microphone-test');
    await page.getByRole('button', { name: 'Stop audio check' }).click();

    await expect(page.locator('#transcript')).toHaveValue('');

    await page.getByRole('button', { name: 'Start Recording' }).click();
    await expect(page.getByText('Recording…')).toBeVisible({ timeout: 20_000 });
    await shot(page, '3-recording');

    // First half of the encounter.
    await page.waitForTimeout(2_000);

    await page.getByRole('button', { name: 'Pause' }).click();

    // "Recording" must be gone the moment capture stops — the whole point of
    // the state machine. Paused says so in its own words.
    await expect(page.getByText('Paused — not recording')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Recording…')).toBeHidden();
    // The fixture's "Patient Created" toast otherwise sits over the status
    // line in the captured image. Bounded and ignored: a screenshot must not
    // be able to fail a spec.
    await page
      .getByText('Patient Created')
      .waitFor({ state: 'hidden', timeout: 8_000 })
      .catch(() => undefined);
    await shot(page, '4-paused');

    // The patient stays locked while paused: the audio already captured
    // belongs to this chart.
    await expect(page.getByRole('button', { name: /different patient/i })).toHaveCount(0);

    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByText('Recording…')).toBeVisible({ timeout: 20_000 });

    // Second half, into the same encounter.
    await page.waitForTimeout(2_000);

    await page.getByRole('button', { name: 'Finish Recording' }).click();

    // Captured across two graphs, uploaded and transcribed as one encounter.
    await expect(page.locator('#transcript')).toHaveValue(/stub transcription/i, {
      timeout: 45_000,
    });
  });

  /**
   * House style has to follow the clinician, not the browser.
   *
   * That is the entire reason it sits on `profiles` rather than in
   * localStorage, and it is a claim only a reload can settle: component state
   * and a browser key both survive a re-render, and neither proves the value
   * reached Postgres under RLS as the non-BYPASSRLS API role.
   *
   * Written as two round trips to *different* styles rather than one, and it
   * asserts nothing about what the profile held on arrival. The first draft did
   * — it opened by checking the shipped default was selected — and passed alone
   * and failed in the suite, because by then it had already saved a style to
   * this physician's profile on an earlier run. A single round trip has the
   * same hole more quietly: if the profile already held the target style, the
   * assertion passes without any write happening. Two round trips to opposite
   * styles cannot both be satisfied by stale state.
   *
   * Bob rather than Alice: every other scribe spec drafts as Alice, and a
   * heading order left reordered on the physician they share is a change to
   * their fixture for no reason.
   *
   * No gateway call. The preview is the one part of this panel that needs a
   * model, and the component test covers it; what is asserted here is the write
   * and the read-back.
   *
   * The radios are addressed by id rather than by accessible name. Each option's
   * explanatory hint is part of its name, so `{ name: /Prose/ }` matched the
   * Mixed option as well — the same substring trap that made three earlier specs
   * click the wrong element.
   */
  test('a note style is saved to the profile and survives a reload', async ({ bobPage: page }) => {
    const openStylePanel = async () => {
      await page.getByRole('button', { name: 'Consultations' }).first().click();
      await expect(page.getByRole('button', { name: /Generate .* Note/ })).toBeVisible({
        timeout: 15_000,
      });
      await page.getByRole('button', { name: 'Note style' }).click();
      await expect(page.getByText('How your notes are written')).toBeVisible();
    };

    // The panel closes only on a successful write, so waiting for it to go is
    // the assertion that the profile accepted the row.
    const save = async () => {
      await page.getByRole('button', { name: 'Save note style' }).click();
      await expect(page.getByText('How your notes are written')).toBeHidden({ timeout: 20_000 });
    };

    await openApp(page);

    // First round trip. Whatever the profile held, it holds this afterwards.
    await openStylePanel();
    await page.locator('#note-style-length-detailed').click();
    await page.locator('#note-style-format-prose').click();
    await save();

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await openStylePanel();
    await expect(page.locator('#note-style-length-detailed')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.locator('#note-style-format-prose')).toHaveAttribute('aria-checked', 'true');

    // Second round trip, to the opposite style. This one cannot pass on state
    // left by an earlier run: the assertion above just proved the profile held
    // the other value a moment ago.
    await page.locator('#note-style-length-brief').click();
    await page.locator('#note-style-format-bullets').click();

    // Reordering writes the text[] column — the one most likely to be refused
    // by its own CHECK, and the one a clinician would lose silently. Moved to
    // the top rather than up once, so the expected order is the same whatever
    // order this physician's profile was already in.
    const up = page.getByRole('button', { name: 'Move Plan up' });
    while (await up.isEnabled()) await up.click();
    await save();

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await openStylePanel();

    await expect(page.locator('#note-style-length-brief')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.locator('#note-style-format-bullets')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByRole('dialog').getByRole('listitem').first()).toContainText('Plan');
  });
});
