import { type Page } from '@playwright/test';
import { test, expect, openApp, listName } from './fixtures';

/**
 * Reviewing a draft against its sources, and correcting it from the finding.
 *
 * The one journey the feature exists for, driven end to end: a note is drafted,
 * checked, a finding is opened, the passage behind it is read in the transcript
 * it came from, the section is corrected, the diff is approved, the change is
 * taken back, and the check is run again.
 *
 * WHAT IS REAL AND WHAT IS NOT. Everything except the model. The stub gateway
 * answers both calls — the grounding audit and the scoped refinement — and both
 * answers are derived from the request rather than canned: the audit quotes the
 * real transcript back, and the refinement appends one fixed line to the
 * section the instruction named and returns every other character unchanged.
 * That is what lets this assert the property the flow depends on, which is that
 * the sections nobody asked about came back untouched.
 *
 * No assertion depends on the quality of anything a model wrote. Whether the
 * audit finds the right problems is what server/scripts/eval-note-review.ts
 * measures; this asks whether the screen connects a finding to its source and
 * whether a correction made from it does what the diff said it would.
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
  await page.getByRole('button', { name: 'Voice Notes' }).first().click();
  await expect(page.getByRole('button', { name: /Generate .* Note/ })).toBeVisible({ timeout: 15_000 });
  await page.locator('#scribe-patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await page.getByRole('checkbox', { name: /I have obtained/i }).check();
}

const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR;

/**
 * A screenshot of the panel, scrolled to.
 *
 * The app scrolls inside its own container rather than the document, so
 * `fullPage` captures the viewport and nothing else — every shot came back
 * showing the header. Scrolling the subject into view first is what makes the
 * image about the thing it is named after.
 */
async function shot(page: Page, name: string, subject?: ReturnType<Page['locator']>) {
  if (!SHOT_DIR) return;
  if (subject) await subject.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
}

test.describe('review with sources', () => {
  test('opens a finding, reads its source, corrects a section, undoes it, and re-checks', async ({
    alicePage: page,
  }) => {
    // The whole journey in one test. Each step costs an authenticated round
    // trip and a model call, and splitting them would re-pay the sign-in and
    // the drafting to assert one more thing about the same note — which is
    // also not how a clinician uses this.
    test.setTimeout(150_000);

    const id = caseMarker();
    // FABRICATED is what makes the stub return findings rather than a clean
    // audit: one unsupported claim with no quote, and one contradicted claim
    // quoting this transcript back. Both shapes are needed — they render
    // completely differently and only one of them has a source to open.
    const spoken = `Doctor: any chest pain. Patient: none at all. Ongoing cough for three weeks, FABRICATED, ${id}.`;

    await openApp(page);
    const patient = { first: 'Review', last: `Sources-${id}` };
    await createPatient(page, patient);
    await openScribe(page, patient);

    await page.locator('#transcript').fill(spoken);
    await page.getByRole('button', { name: /Generate .* Note/ }).click();
    await expect(page.getByText(`Working impression for ${id}`)).toBeVisible({ timeout: 30_000 });

    // ---- the review panel, before anything has been checked -----------------
    const panel = page.locator('div').filter({ hasText: /^Review with sources/ }).last();
    await expect(page.getByText('Review with sources')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Advisory only; read the note yourself/)).toBeVisible();
    await shot(page, '1-not-checked', page.getByText('Review with sources'));

    // ---- run the check ------------------------------------------------------
    await page.getByRole('button', { name: 'Check note' }).click();

    // Two findings, worst first: the contradiction above the unsupported line.
    await expect(page.getByText('2 to review')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('of 2 findings')).toBeVisible();
    await expect(page.getByText('1 of 2')).toBeVisible();
    await shot(page, '2-findings', page.getByText('of 2 findings'));

    // ---- open the finding that has a source ---------------------------------
    const contradicted = page.getByRole('button').filter({ hasText: 'Encounter summarised.' }).first();
    await contradicted.click();

    // The passage is shown in the source it is actually in, with the quote
    // marked inside its surrounding context.
    await expect(page.getByText('Encounter transcript').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/These words are in this source/)).toBeVisible();
    await expect(page.locator('mark')).toContainText('Doctor: any chest pain');
    await shot(page, '3-source-open', page.getByText(/These words are in this source/));

    // ---- an unsupported line says plainly that there is nothing to show -----
    await page.getByRole('button').filter({ hasText: 'Fabricated finding.' }).first().click();
    await expect(page.getByText(/That is the finding, not a problem loading it/)).toBeVisible();
    await shot(page, '4-no-source', page.getByText(/That is the finding, not a problem loading it/));

    // ---- correct the section it is in ---------------------------------------
    await page.getByRole('button', { name: 'Correct this' }).click();
    await expect(page.getByRole('heading', { name: /Correct this section/ })).toBeVisible();

    await page.locator('#revision-scope').selectOption('Plan');
    await page.getByRole('button', { name: 'Propose a revision' }).click();

    // The diff names what moved, and the stub only ever touches the named
    // section — so anything else here would be a real regression.
    await expect(page.getByText('Changes in: Plan')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('+ Corrected on review.')).toBeVisible();
    await expect(page.getByText(/which you did not ask for/)).toHaveCount(0);
    await shot(page, '5-diff', page.getByText('Changes in: Plan'));

    await page.getByRole('button', { name: 'Accept revision' }).click();

    // Applied to the draft on screen.
    await expect(page.getByText('Corrected on review.')).toBeVisible({ timeout: 15_000 });
    // And the other sections are still exactly as drafted.
    await expect(page.getByText(`Working impression for ${id}`)).toBeVisible();

    // ---- take it back -------------------------------------------------------
    await page.getByRole('button', { name: 'Undo the last revision' }).click();
    await expect(page.getByText('Corrected on review.')).toHaveCount(0);
    await expect(page.getByText(`Working impression for ${id}`)).toBeVisible();

    // ---- re-check -----------------------------------------------------------
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(page.getByText('2 to review')).toBeVisible({ timeout: 60_000 });
    await shot(page, '6-rechecked', page.getByText('of 2 findings'));

    // Nothing here ever gated signing, and the panel is only advisory: the
    // attach control is available throughout.
    await expect(page.getByRole('button', { name: 'Attach to encounter' })).toBeEnabled();
    expect(await panel.count()).toBeGreaterThan(0);
  });
});
