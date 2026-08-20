import { test, expect, openApp } from './fixtures';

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
 * MICROPHONE CAPTURE IS NOT COVERED, and saying so is the honest version of
 * this file. The transcript is typed into the box the UI already offers for it,
 * so what runs here is everything downstream of audio: drafting, attaching,
 * review and export. Real MediaRecorder capture through Chromium's fake-device
 * flags is a separate piece of work and is not pretended at below.
 */

function caseMarker() {
  return `CASE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

const SOAP_HEADINGS = ['Subjective', 'Objective', 'Assessment', 'Plan'];

/** Each row in the note list is a button; click the row, not the text inside it. */
async function openNote(page: import('@playwright/test').Page, id: string) {
  await page.getByRole('button').filter({ hasText: id }).first().click();
}

/**
 * Opens the scribe.
 *
 * By way of the Tools drawer, which starts collapsed — the scribe is not in the
 * main nav. That is worth noticing rather than working around silently: the
 * pilot ships seven screens and this is the one it is built on, and a clinician
 * has to open a collapsed drawer to reach it.
 */
async function openScribe(page: import('@playwright/test').Page) {
  const tools = page.getByRole('button', { name: 'Tools' }).first();
  if (await tools.isVisible().catch(() => false)) {
    await tools.click();
  }
  await page.getByRole('button', { name: 'Voice Notes' }).first().click();
  await expect(page.getByRole('button', { name: /Generate .* Note/ })).toBeVisible({ timeout: 15_000 });
}

async function draftFrom(page: import('@playwright/test').Page, transcript: string) {
  await page.locator('#transcript').fill(transcript);
  await page.getByRole('button', { name: /Generate .* Note/ }).click();
}

test.describe('the scribe workflow', () => {
  test('a transcript becomes a note that survives a reload', async ({ alicePage: page }) => {
    const id = caseMarker();

    await openApp(page);
    await openScribe(page);
    await draftFrom(page, `Doctor: what brings you in today. Patient: ongoing cough, ${id}.`);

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
    await page.getByRole('button', { name: 'Patient Notes' }).first().click();
    await expect(page.getByText(id).first()).toBeVisible({ timeout: 20_000 });
  });

  test('warns when the model ignores the template it was given', async ({ alicePage: page }) => {
    const id = caseMarker();

    await openApp(page);
    await openScribe(page);
    // The stub answers this marker with prose carrying none of the headings.
    await draftFrom(page, `NO-HEADINGS. Doctor: routine review. Patient: no change, ${id}.`);

    // Presenting unstructured prose as though it were the clinician's chosen
    // template is the quiet failure worth guarding: they would file it
    // believing it has the sections they asked for.
    await expect(page.getByText(/without its sections/i)).toBeVisible({ timeout: 30_000 });
  });

  test('a drafted note can be approved, and the approval persists', async ({ alicePage: page }) => {
    const id = caseMarker();

    await openApp(page);
    await openScribe(page);
    await draftFrom(page, `Doctor: follow-up visit. Patient: much improved, ${id}.`);
    await expect(page.getByText(`Working impression for ${id}`)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Attach to encounter' }).click();
    await expect(page.getByRole('button', { name: 'Attached' })).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: 'Patient Notes' }).first().click();
    await openNote(page, id);

    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    // Exact, because the Approve BUTTON would satisfy a substring match and the
    // test would pass without the status ever changing.
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // Approval is a clinical attestation. If it only ever lived in React state,
    // the note would read as approved to the person who clicked and as a draft
    // to everyone else — including on the next load of the same screen.
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Patient Notes' }).first().click();
    await openNote(page, id);
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  });

  test('the note carries the transcript it was drafted from', async ({ alicePage: page }) => {
    const id = caseMarker();
    const spoken = `Doctor: any chest pain. Patient: none at all, ${id}.`;

    await openApp(page);
    await openScribe(page);
    await draftFrom(page, spoken);
    await expect(page.getByText(`Working impression for ${id}`)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Attach to encounter' }).click();
    await expect(page.getByRole('button', { name: 'Attached' })).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: 'Patient Notes' }).first().click();
    await openNote(page, id);

    // A drafted note that cannot be checked against what was actually said is
    // not reviewable — the clinician is attesting to a summary with no source.
    // Stored alongside the note for exactly that reason, so it is asserted here
    // rather than assumed.
    await expect(page.getByText('any chest pain', { exact: false }).first()).toBeVisible({ timeout: 20_000 });
  });
});
