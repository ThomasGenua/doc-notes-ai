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

function uniqueComplaint() {
  return `E2E plan ${Math.random().toString(36).slice(2, 9)}`;
}

async function writeNote(page: Page, complaint: string, body: string) {
  await page.getByRole('button', { name: 'New Note' }).first().click();
  await page.locator('#note-patient').click();
  await page.getByRole('option', { name: listName(PATIENTS.alice[0]) }).click();
  await page.locator('#chiefComplaint').fill(complaint);
  await page.locator('#notes').fill(body);
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });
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

    // A calculated date shows the documented wording beside it and blocks
    // creation until it is confirmed.
    await expect(page.getByText('“in two weeks”')).toBeVisible();
    await expect(page.getByRole('button', { name: /Create selected/ })).toBeDisabled();
    await page.getByRole('checkbox', { name: /This date is right/ }).check();

    await page.getByRole('button', { name: /Create selected/ }).click();
    await expect(page.getByText(/Already created from this note/i)).toBeVisible({ timeout: 20_000 });

    // Re-reading the plan does not offer the same actions again.
    await page.getByRole('button', { name: /Read again/ }).click();
    await expect(page.getByText('Already created').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('checkbox', { name: /Refer to cardiology/ })).toBeDisabled();

    await page.keyboard.press('Escape');

    // The reload. Everything above could be component state; this is the part
    // that says it reached the database.
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: 'Tasks' }).first().click();
    await expect(page.getByText('Refer to cardiology').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Review appointment').first()).toBeVisible();
    // Neither the consideration nor the return precaution became work.
    await expect(page.getByText('Exercise stress test')).toHaveCount(0);
    await expect(page.getByText('Return if pain becomes crushing')).toHaveCount(0);

    // And back to the source: the note the tasks were read from is still there,
    // still carrying the plan they were justified by.
    await openNoteByComplaint(page, complaint);
    await expect(page.locator('#notes')).toHaveValue(/I will refer him to cardiology/);

    await page.getByRole('button', { name: 'Review follow-up actions' }).click();
    await expect(page.getByText(/Already created from this note/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Refer to cardiology').first()).toBeVisible();
  });

  test('refuses a selection reviewed against a note that has since changed', async ({
    alicePage: page,
  }) => {
    const complaint = uniqueComplaint();

    await openApp(page);
    await writeNote(page, complaint, PLAN);
    await openNoteByComplaint(page, complaint);

    await page.getByRole('button', { name: 'Review follow-up actions' }).click();
    await page.getByRole('button', { name: /Read follow-up actions/ }).click();
    await expect(page.getByRole('checkbox', { name: /Refer to cardiology/ })).toBeChecked({
      timeout: 30_000,
    });
    await page.getByRole('checkbox', { name: /This date is right/ }).check();

    // The note is edited underneath the open review.
    await page.keyboard.press('Escape');
    await page.locator('#notes').fill(`${PLAN}\n- Added after the review started.`);
    await page.getByRole('button', { name: 'Save Note' }).click();

    await page.getByRole('button', { name: 'Review follow-up actions' }).click();
    await expect(page.getByText(/changed since these actions were read/i)).toBeVisible({
      timeout: 15_000,
    });
    // Blocked, and the clinician's selection is still on screen — losing it
    // would be a second penalty for an edit they made deliberately.
    await expect(page.getByRole('button', { name: /Create selected/ })).toBeDisabled();
    await expect(page.getByRole('checkbox', { name: /Refer to cardiology/ })).toBeChecked();
  });
});
