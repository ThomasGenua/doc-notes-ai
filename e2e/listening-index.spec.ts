import { type Page } from '@playwright/test';
import { test, expect, listName, openApp } from './fixtures';

/**
 * The listening index, end to end: record, attach, open the note, read the
 * estimate, build, reload, and find the index reused without a request.
 *
 * Needs object storage behind the API (the CI job's MinIO), because the
 * recording has to be uploaded before anything can index it — the same
 * requirement as the recorded-encounter test in scribe.spec.ts, whose steps
 * this mirrors. Only the model is stubbed: e2e/stub-gateway.mjs answers
 * /audio/transcriptions with fixed text, so the assertions are about the
 * round trip — the estimate shown before any request, the build reaching the
 * server and back, the claim about timing matching the default model, and the
 * reuse on reload — never about what the audio contains.
 */

function caseMarker() {
  return `CASE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

async function createPatient(page: Page, p: { first: string; last: string }) {
  await page.getByRole('button', { name: 'Patients' }).first().click();
  await page.getByRole('button', { name: 'Add Patient' }).first().click();
  await page.locator('#firstName').fill(p.first);
  await page.locator('#lastName').fill(p.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(p)).first()).toBeVisible({ timeout: 15_000 });
}

async function openScribe(page: Page, patient: { first: string; last: string }) {
  await page.getByRole('button', { name: 'Consultations' }).first().click();
  await expect(page.getByRole('button', { name: /Generate .* Note/ })).toBeVisible({ timeout: 15_000 });
  await page.locator('#scribe-patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await page.getByRole('checkbox', { name: /I have obtained/i }).check();
}

async function openRecordedNote(page: Page, patient: { first: string; last: string }) {
  await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
  await page.getByRole('button').filter({ hasText: `${patient.first} ${patient.last}` }).first().click();
  await expect(page.getByText('Encounter recording')).toBeVisible({ timeout: 20_000 });
}

test.describe('recording listening index', () => {
  test('estimates before sending, builds on the server, and is reused after a reload', async ({
    alicePage: page,
  }) => {
    test.setTimeout(150_000);
    const patient = { first: 'Index', last: `Audio-${caseMarker()}` };

    await openApp(page);
    await createPatient(page, patient);
    await openScribe(page, patient);

    await page.getByRole('button', { name: 'Start Recording' }).click();
    await expect(page.getByRole('button', { name: 'Finish Recording' })).toBeVisible({ timeout: 20_000 });
    // "0.1 min" below covers 3 to 9 seconds of audio. Three seconds of waiting
    // sat on the lower edge and sometimes came out as "0 min"; five is mid-range.
    await page.waitForTimeout(5_000);
    await page.getByRole('button', { name: 'Finish Recording' }).click();
    await expect(page.locator('#transcript')).toHaveValue(/stub transcription/i, { timeout: 45_000 });

    await page.getByRole('button', { name: /Generate .* Note/ }).click();
    await expect(page.getByRole('button', { name: 'Attach to encounter' })).toBeEnabled({ timeout: 45_000 });
    await page.getByRole('button', { name: 'Attach to encounter' }).click();
    await expect(page.getByRole('button', { name: 'Attached' })).toBeVisible({ timeout: 30_000 });

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await openRecordedNote(page, patient);

    // The estimate is on screen before the button is, and says the cost is
    // not shown rather than showing nothing: no rate is configured here.
    const panel = page.getByTestId('listening-index');
    await expect(panel.getByTestId('listening-index-estimate')).toContainText(/1 request\(s\) for 0\.1 min of audio/, { timeout: 20_000 });
    await expect(panel.getByTestId('listening-index-estimate')).toContainText(/not free/);

    await panel.getByRole('button', { name: 'Build listening index' }).click();
    await expect(panel.getByTestId('listening-index-ready')).toContainText(/Listening index ready \(1 request\(s\)/, { timeout: 60_000 });
    // The default model supplies no timing, and the screen says so.
    await expect(panel.getByTestId('listening-index-ready')).toContainText(/not sentence timestamps/);

    // Same recording, same transcript, no requests: the reload finds the index
    // on the server and says it was reused.
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await openRecordedNote(page, patient);
    await expect(page.getByTestId('listening-index').getByTestId('listening-index-ready')).toContainText(/reused — no new requests/, { timeout: 20_000 });
    await expect(page.getByTestId('listening-index').getByRole('button', { name: 'Build listening index' })).toHaveCount(0);
  });
});
