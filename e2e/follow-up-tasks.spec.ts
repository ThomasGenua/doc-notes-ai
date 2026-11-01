import { type Page } from '@playwright/test';
import { test, expect, PATIENTS, listName, openApp, openTool } from './fixtures';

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

/**
 * What "Review in two weeks" resolves to: the visit's day in the clinic's zone
 * (src/lib/clinicTime.ts reads VITE_CLINIC_TIME_ZONE, America/Toronto when
 * unset) plus fourteen days, written the way the task list writes a date.
 */
function dueInTwoWeeks(): string {
  const zone = process.env.VITE_CLINIC_TIME_ZONE || 'America/Toronto';
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date())
    .split('-')
    .map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + 14)).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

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
  await page.getByRole('button', { name: 'Consultations' }).first().click();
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
  await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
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
  await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
  await page.getByRole('button').filter({ hasText: complaint }).first().click();
  await expect(page.getByRole('button', { name: 'Review follow-up actions' })).toBeVisible({
    timeout: 15_000,
  });
}

/**
 * The whole create path, up to a note carrying two live commitments.
 *
 * Three specs need it and each one was doing it inline; the lifecycle specs
 * need it before they can begin at all, and a fourth copy would be the point
 * at which a change to the review dialog means editing four tests.
 */
async function createFollowUpTasks(page: Page, complaint: string) {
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
  await expect(page.getByTestId('note-follow-up-tasks')).toBeVisible({ timeout: 15_000 });
}

/** The row for one commitment, by the title it was created with. */
function commitment(page: Page, title: string) {
  return page.getByTestId('note-follow-up-tasks').locator('li').filter({ hasText: title }).first();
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

    await openTool(page, 'Tasks');
    await expect(page.getByText('Refer to cardiology').first()).toBeVisible({ timeout: 15_000 });
    // The due date the review resolved, on the day it resolved to — not the
    // day before, which is what parsing a `date` column through Date produces.
    // Matching the month alone passed only while visit day + 14 stayed in it.
    await expect(page.getByText(dueInTwoWeeks()).first()).toBeVisible();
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
    await expect(revised.getByText('Pending').first()).toBeVisible();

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

/**
 * Closing a commitment, and what closing one is allowed to mean.
 *
 * The pilot ships the note, not the task screen, so this is the only place a
 * clinician can discharge what a visit committed the clinic to — and the thing
 * that must survive the round trip is not the status but the REASON. "Refer to
 * cardiology: completed", read six months later with nothing beside it, is
 * indistinguishable from a record that the referral was sent. It was not; this
 * application cannot send one and cannot see whether anybody did.
 *
 * So the assertions below are about words as much as state: the sentence that
 * says what completing does not mean has to be in front of the clinician
 * before they can confirm, and the closed row has to keep saying which of the
 * two possible closures it was.
 */
test.describe('acting on a follow-up commitment', () => {
  test('closes a commitment with a reason, and the reason survives a reload', async ({
    alicePage: page,
  }) => {
    const complaint = uniqueComplaint();
    await createFollowUpTasks(page, complaint);

    const referral = commitment(page, 'Refer to cardiology');
    await referral.getByRole('button', { name: 'Complete', exact: true }).click();

    // Before anything can be confirmed. This is the claim the feature rests
    // on, and it is on screen at the moment the decision is made rather than
    // in a footer somewhere.
    await expect(page.getByText(/does not send a referral, place an order/i)).toBeVisible();
    await expect(page.getByText(/cannot check whether they happened/i)).toBeVisible();

    // And there is no way to close it without saying which closure it is.
    await referral.getByRole('button', { name: 'Confirm' }).click();
    await expect(referral.getByRole('alert')).toContainText(
      /Choose what closing this reminder means/,
    );

    await referral.getByRole('radio', { name: /carried out elsewhere/i }).check();
    await referral.getByLabel(/Note \(optional\)/).fill('Referral sent from the EMR.');
    await shot(page, '5-closing-a-commitment');
    await referral.getByRole('button', { name: 'Confirm' }).click();

    await expect(commitment(page, 'Refer to cardiology')).toContainText(
      /Closed — The work was carried out elsewhere/,
      { timeout: 15_000 },
    );

    // The reload is the assertion that matters: everything above could be
    // component state.
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await openNoteByComplaint(page, complaint);

    const closed = commitment(page, 'Refer to cardiology');
    await expect(closed).toContainText(/Closed — The work was carried out elsewhere/);
    await expect(closed).toContainText('Referral sent from the EMR.');
    // Still attached to the plan it came from.
    await expect(closed).toContainText(/From the plan/);
    // The other commitment is untouched: closing one is not closing the visit.
    await expect(commitment(page, 'Review appointment')).toContainText('Pending');
    await expect(page.getByText(/neither does closing one/i)).toBeVisible();
  });

  test('reopens, reschedules and withdraws, keeping the history', async ({ alicePage: page }) => {
    const complaint = uniqueComplaint();
    await createFollowUpTasks(page, complaint);

    const title = 'Refer to cardiology';
    const row = () => commitment(page, title);

    // Close it, then put it back: the history has to show both, because a
    // commitment that was closed and reopened is not the same as one that was
    // never closed.
    await row().getByRole('button', { name: 'Complete', exact: true }).click();
    await row().getByRole('radio', { name: /Reviewed, and nothing was needed/i }).check();
    await row().getByRole('button', { name: 'Confirm' }).click();
    await expect(row()).toContainText(/Closed — Reviewed, and nothing was needed/, {
      timeout: 15_000,
    });

    await row().getByRole('button', { name: 'Reopen', exact: true }).click();
    await row().getByLabel(/Note \(optional\)/).fill('Cardiology asked for a formal referral.');
    await row().getByRole('button', { name: 'Confirm' }).click();
    await expect(row()).toContainText('Pending', { timeout: 15_000 });
    await expect(row()).not.toContainText(/Closed —/);

    // Moving the date changes the date and nothing else.
    await row().getByRole('button', { name: 'Reschedule', exact: true }).click();
    await row().getByLabel(/New due date/).fill('2027-03-01');
    await row().getByRole('button', { name: 'Confirm' }).click();
    await expect(row()).toContainText(/March 1, 2027/, { timeout: 15_000 });
    await expect(row()).toContainText('Pending');

    // Withdrawing is not completing, and the row says which.
    await row().getByRole('button', { name: 'Withdraw', exact: true }).click();
    await row().getByRole('radio', { name: /No longer indicated/i }).check();
    await row().getByRole('button', { name: 'Confirm' }).click();
    await expect(row()).toContainText(/Withdrawn — No longer indicated/, { timeout: 15_000 });

    await row().getByRole('button', { name: /History \(4\)/ }).click();
    const history = row().getByTestId('follow-up-history');
    await expect(history).toContainText('Closed');
    await expect(history).toContainText('Reopened');
    await expect(history).toContainText('Rescheduled');
    await expect(history).toContainText('Withdrawn');
    await expect(history).toContainText('Cardiology asked for a formal referral.');
    await shot(page, '6-commitment-history');

    // And it survives the round trip.
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await openNoteByComplaint(page, complaint);
    await expect(commitment(page, title)).toContainText(/Withdrawn — No longer indicated/);
  });

  test('refuses a second tab acting on a commitment the first one moved', async ({
    alicePage: page,
  }) => {
    // The case a single-tab test cannot reach, and the one that silently
    // corrupts the record: two screens open on the same note, one closes a
    // commitment, and the other is still holding the state from before. A
    // write from the second would reverse the first with nobody deciding to.
    const complaint = uniqueComplaint();
    await createFollowUpTasks(page, complaint);

    const second = await page.context().newPage();
    try {
      await openApp(second);
      await openNoteByComplaint(second, complaint);
      await expect(second.getByTestId('note-follow-up-tasks')).toBeVisible({ timeout: 15_000 });

      // The first tab closes it.
      // Select each tab like a clinician would. Desktop Chromium can suspend
      // a background renderer; that is not the stale-write race under test.
      await page.bringToFront();
      const first = commitment(page, 'Refer to cardiology');
      await first.getByRole('button', { name: 'Complete', exact: true }).click();
      await first.getByRole('radio', { name: /carried out elsewhere/i }).check();
      await first.getByRole('button', { name: 'Confirm' }).click();
      await expect(first).toContainText(/Closed —/, { timeout: 15_000 });

      // The second tab, which still shows it open, tries to withdraw it.
      await second.bringToFront();
      const stale = commitment(second, 'Refer to cardiology');
      await stale.getByRole('button', { name: 'Withdraw', exact: true }).click();
      await stale.getByRole('radio', { name: /No longer indicated/i }).check();
      await stale.getByRole('button', { name: 'Confirm' }).click();

      // Refused, said out loud, and the list is put right rather than left
      // showing a state that is no longer true.
      // Scoped to the list: the shell carries its own alerts (the
      // two-factor prompt, for one), and an unscoped role query matches those
      // too.
      await expect(
        second.getByTestId('note-follow-up-tasks').getByRole('alert'),
      ).toContainText(/changed somewhere else/i, { timeout: 15_000 });
      await expect(commitment(second, 'Refer to cardiology')).toContainText(
        /Closed — The work was carried out elsewhere/,
      );
      await expect(commitment(second, 'Refer to cardiology')).not.toContainText(/Withdrawn/);
    } finally {
      await second.close();
    }
  });
});
