import { type Page } from '@playwright/test';
import { test, expect, PATIENTS, listName, openApp } from './fixtures';

/**
 * The whole workflow, through real Postgres, on a synthetic encounter:
 *
 *   write a note with a documented plan
 *     → review the follow-up actions
 *     → check a proposal against the passage it came from
 *     → confirm a calculated date
 *     → select, and create
 *     → reload
 *     → open the original source
 *
 * The reload is the assertion that matters. A task that renders after Create
 * proves the dialog updated its own state; a task that survives a reload, still
 * linked to the note it came from, proves the row and its provenance reached
 * Postgres under RLS as a non-BYPASSRLS role — which is the claim the whole
 * feature rests on.
 *
 * WHAT IS REAL HERE AND WHAT IS NOT. Everything except the model. The stub
 * gateway (e2e/stub-gateway.mjs) answers the extraction by quoting the note
 * back verbatim, because the client looks every quote up and refuses to display
 * one it cannot find — a canned quote would render as "source could not be
 * verified", which is a real state but not the one a success path asserts.
 *
 * No assertion here depends on the model classifying well. Whether it does is
 * measured separately by `npm run eval:follow-up`, against a real gateway.
 */

const PLAN = [
  'ASSESSMENT: Atypical chest pain, likely musculoskeletal.',
  '',
  'PLAN:',
  '- I will refer him to cardiology to rule out an ischaemic cause.',
  '- Consider an exercise stress test if the cardiology opinion is inconclusive.',
  '- Return immediately if the pain becomes crushing or radiates to the jaw.',
  '- Review in two weeks.',
].join('\n');

/** Screenshots for the docs, written only when asked for. */
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR;

async function shot(page: Page, name: string) {
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
}

function uniqueComplaint() {
  return `E2E plan ${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Records the patient's consent for AI processing, through the screen that
 * records it.
 *
 * Required, and deliberately not worked around. Reading a plan sends the note
 * to the gateway, so it is gated on the same append-only consent the scribe
 * writes — and a patient whose chart was never opened in the scribe has none.
 * Going through ScribeConsent here rather than inserting a row is the point:
 * it is the same path a clinician takes, and a fixture that bypassed it could
 * pass while the real gate was broken.
 */
async function recordConsent(page: Page) {
  await page.getByRole('button', { name: 'Voice Notes' }).first().click();
  await expect(page.getByRole('button', { name: /Generate .* Note/ })).toBeVisible({
    timeout: 15_000,
  });
  await page.locator('#scribe-patient').click();
  await page.getByRole('option', { name: listName(PATIENTS.alice[0]) }).click();
  const box = page.getByRole('checkbox', { name: /I have obtained/i });
  await expect(box).toBeEnabled({ timeout: 15_000 });
  await box.check();
  await expect(box).toBeChecked();
}

async function writeNote(page: Page, complaint: string, body: string) {
  await page.getByRole('button', { name: 'Patient Notes' }).first().click();
  await page.getByRole('button', { name: 'New Note' }).first().click();
  await page.locator('#note-patient').click();
  await page.getByRole('option', { name: listName(PATIENTS.alice[0]) }).click();
  await page.locator('#chiefComplaint').fill(complaint);
  await page.locator('#notes').fill(body);
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });
}

/**
 * Closes the review dialog and waits for it to be gone.
 *
 * Pressing Escape and carrying on is a race: the note underneath is behind an
 * overlay until the dialog has actually unmounted, and the next click lands on
 * nothing with no error to say so.
 *
 * The confirm handler is load-bearing rather than defensive. Closing a review
 * that has selections the clinician has not created yet asks them to confirm,
 * and Playwright dismisses browser dialogs by default — so without this the
 * Escape is refused, correctly, and the test hangs on a screen that is behaving
 * exactly as designed.
 */
async function closeDialog(page: Page) {
  page.once('dialog', (d) => void d.accept());
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 10_000 });
}

async function openNoteByComplaint(page: Page, complaint: string) {
  await page.getByRole('button', { name: 'Patient Notes' }).first().click();
  await page.getByRole('button').filter({ hasText: complaint }).first().click();
  await expect(page.getByRole('button', { name: 'Review follow-up actions' })).toBeVisible({
    timeout: 15_000,
  });
}

test.describe('follow-up tasks from a documented plan', () => {
  test('reviews a plan, creates the selected task, and it survives a reload', async ({
    alicePage: page,
  }) => {
    const complaint = uniqueComplaint();

    await openApp(page);
    await recordConsent(page);
    await writeNote(page, complaint, PLAN);
    await openNoteByComplaint(page, complaint);

    await page.getByRole('button', { name: 'Review follow-up actions' }).click();
    await expect(page.getByText(/Nothing is created until you select it/i)).toBeVisible();

    await page.getByRole('button', { name: /Read follow-up actions/ }).click();

    // Four documented lines come back, and only the two commitments are ticked.
    const boxes = page.getByRole('checkbox', { name: /^Create task:/ });
    await expect(boxes).toHaveCount(4, { timeout: 30_000 });
    await expect(page.getByRole('checkbox', { name: /Refer to cardiology/ })).toBeChecked();
    // A consideration is offered but not selected, and a return precaution
    // cannot be selected at all.
    await expect(page.getByRole('checkbox', { name: /Exercise stress test/ })).not.toBeChecked();
    await expect(
      page.getByRole('checkbox', { name: /Return if pain becomes crushing/ }),
    ).toBeDisabled();

    // The passage each proposal came from, looked up in the note rather than
    // taken from the model.
    await expect(page.getByText(/These words are in this source/).first()).toBeVisible();
    await shot(page, '1-proposals');

    // A calculated date shows the documented wording beside it and blocks
    // creation until it is confirmed.
    await expect(page.getByText('“in two weeks”')).toBeVisible();
    await expect(page.getByRole('button', { name: /Create selected/ })).toBeDisabled();
    // Scrolled into view first: the confirmation sits below the fold on the
    // second proposal, and a screenshot of the top of the dialog would show
    // the one thing this image exists to show.
    await page.getByRole('checkbox', { name: /This date is right/ }).scrollIntoViewIfNeeded();
    await shot(page, '2-date-confirmation');
    await page.getByRole('checkbox', { name: /This date is right/ }).check();

    await page.getByRole('button', { name: /Create selected/ }).click();
    await expect(page.getByText(/Already created from this note/i)).toBeVisible({ timeout: 20_000 });

    // Re-reading the plan does not offer the same actions again.
    await page.getByRole('button', { name: /Read again/ }).click();
    await expect(page.getByText('Already created').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('checkbox', { name: /Refer to cardiology/ })).toBeDisabled();

    await closeDialog(page);

    // On the note itself, which is the surface the pilot actually ships — the
    // task screen is `unreviewed` in viewReadiness.ts and is not in this build.
    await expect(page.getByTestId('note-follow-up-tasks')).toBeVisible({ timeout: 15_000 });
    // Both tasks carry their own passage, so this is deliberately .first().
    await expect(
      page.getByTestId('note-follow-up-tasks').getByText(/From the plan/).first(),
    ).toBeVisible();

    // The reload. Everything above could be component state; this is the part
    // that says it reached the database.
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });

    // Back to the source: the note the tasks were read from is still there,
    // still carrying the plan they were justified by, and still listing them.
    await openNoteByComplaint(page, complaint);
    await expect(page.locator('#notes')).toHaveValue(/I will refer him to cardiology/);
    // Scoped to the list. The note's own text is on the same screen and
    // contains every phrase below, so an unscoped assertion would be reading
    // the plan back rather than the tasks.
    const list = page.getByTestId('note-follow-up-tasks');
    await expect(list).toBeVisible({ timeout: 15_000 });
    await expect(list.getByText('Refer to cardiology')).toBeVisible();
    await expect(list.getByText('Review appointment')).toBeVisible();
    // Neither the consideration nor the return precaution became work.
    await expect(list.getByText('Exercise stress test')).toHaveCount(0);
    await expect(list.getByText('Return if pain becomes crushing')).toHaveCount(0);
    await shot(page, '3-tasks-on-the-note');

    await page.getByRole('button', { name: 'Review follow-up actions' }).click();
    await expect(page.getByText(/Already created from this note/i)).toBeVisible({ timeout: 15_000 });
  });

  /**
   * The task list screen, which is NOT in the pilot surface.
   *
   * Tagged so it runs against the build with VITE_ENABLE_ALL_VIEWS set, the
   * same way prescribing-safety and form-drafting are. Tasks created from a
   * note have to appear on the existing task list as well as on the note; that
   * screen simply is not shipped yet, and promoting it here would be claiming
   * a readiness nothing has verified.
   */
  test('created tasks appear on the task list @full-surface', async ({ alicePage: page }) => {
    const complaint = uniqueComplaint();

    await openApp(page);
    await recordConsent(page);
    await writeNote(page, complaint, PLAN);
    await openNoteByComplaint(page, complaint);

    await page.getByRole('button', { name: 'Review follow-up actions' }).click();
    await page.getByRole('button', { name: /Read follow-up actions/ }).click();
    await expect(page.getByRole('checkbox', { name: /Refer to cardiology/ })).toBeChecked({
      timeout: 30_000,
    });
    await page.getByRole('checkbox', { name: /This date is right/ }).check();
    await page.getByRole('button', { name: /Create selected/ }).click();
    await expect(page.getByText(/Already created from this note/i)).toBeVisible({ timeout: 20_000 });
    await closeDialog(page);

    await page.getByRole('button', { name: 'Tasks' }).first().click();
    await expect(page.getByText('Refer to cardiology').first()).toBeVisible({ timeout: 15_000 });
    // The due date the review resolved, on the day it resolved to — not the
    // day before, which is what parsing a `date` column through Date produces.
    await expect(page.getByText(/Sep|September/).first()).toBeVisible();
    // The note is not on this screen, so nothing else can supply these words.
    await expect(page.getByText('Exercise stress test')).toHaveCount(0);
  });

  /**
   * The other half of requirement 6: a note revised AFTER its tasks exist.
   *
   * The guard for a note changing DURING a review is covered by the dialog's
   * own tests, which drive the version change while the dialog stays mounted.
   * It cannot be driven here, because editing the note means closing the
   * dialog and the review goes with it — which is itself the correct
   * behaviour, and is why the discard is confirmed rather than silent.
   *
   * What this covers instead is the part that outlives the session: the task
   * stays exactly as it was, and the screen says its source moved.
   */
  test('flags a task whose source note was revised, and changes nothing else', async ({
    alicePage: page,
  }) => {
    const complaint = uniqueComplaint();

    await openApp(page);
    await recordConsent(page);
    await writeNote(page, complaint, PLAN);
    await openNoteByComplaint(page, complaint);

    await page.getByRole('button', { name: 'Review follow-up actions' }).click();
    await page.getByRole('button', { name: /Read follow-up actions/ }).click();
    await expect(page.getByRole('checkbox', { name: /Refer to cardiology/ })).toBeChecked({
      timeout: 30_000,
    });
    await page.getByRole('checkbox', { name: /This date is right/ }).check();
    await page.getByRole('button', { name: /Create selected/ }).click();
    await expect(page.getByText(/Already created from this note/i)).toBeVisible({ timeout: 20_000 });
    await closeDialog(page);

    const list = page.getByTestId('note-follow-up-tasks');
    await expect(list).toBeVisible({ timeout: 15_000 });
    await expect(list.getByText(/edited since this task was created/i)).toHaveCount(0);

    // The plan is revised after the tasks exist.
    await page.locator('#notes').fill(`${PLAN}\n- Added after the tasks were created.`);
    await page.getByRole('button', { name: 'Save Note' }).click();
    await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });
    await openNoteByComplaint(page, complaint);

    const revised = page.getByTestId('note-follow-up-tasks');
    await expect(revised.getByText(/edited since this task was created/i).first()).toBeVisible({
      timeout: 15_000,
    });
    // Flagged, and nothing else. The task is not cancelled, not completed, not
    // rewritten — a note being edited says nothing about whether the referral
    // it promised should still be sent.
    await expect(revised.getByText('Refer to cardiology')).toBeVisible();
    await expect(revised.getByText('pending').first()).toBeVisible();

    // Both tasks came from this note, so both are flagged.
    await expect(revised.getByText(/edited since this task was created/i)).toHaveCount(2);
    await shot(page, '4-source-changed');

    // Reconciling records that the clinician looked at ONE of them. The other
    // stays flagged — the flag is per task, because checking a referral still
    // stands says nothing about whether the review interval does.
    await revised.getByRole('button', { name: /I have checked this/ }).first().click();
    await expect(revised.getByText(/edited since this task was created/i)).toHaveCount(1, {
      timeout: 15_000,
    });
    await expect(revised.getByText('Refer to cardiology')).toBeVisible();
  });
});
