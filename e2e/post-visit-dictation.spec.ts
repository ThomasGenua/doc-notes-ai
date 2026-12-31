import { type Page } from '@playwright/test';
import { test, expect, listName, openApp } from './fixtures';

/**
 * Post-visit dictation, end to end: a finding dictated after the patient left
 * reaches the saved note only through a diff the clinician accepted, and a
 * change to a section they did not aim at is named before they can accept it.
 *
 * docs/post-visit-dictation.md listed this as untested past component tests,
 * because the stub gateway did not answer the apply-supplement prompt. It does
 * now (e2e/stub-gateway.mjs, supplementedNote): the dictated words go verbatim
 * into the section the request names, and a dictation containing STRAY also
 * touches Plan, the way a model overrunning its section would.
 *
 * The typed box is used rather than the microphone. What is under test is what
 * happens to a dictation once it is text; recording is the scribe spec's.
 */

function caseMarker() {
  return `CASE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

async function draftAndAttach(page: Page, patient: { first: string; last: string }, id: string) {
  await page.getByRole('button', { name: 'Patients' }).first().click();
  await page.getByRole('button', { name: 'Add Patient' }).first().click();
  await page.locator('#firstName').fill(patient.first);
  await page.locator('#lastName').fill(patient.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(patient)).first()).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Consultations' }).first().click();
  await expect(page.getByRole('button', { name: /Generate .* Note/ })).toBeVisible({ timeout: 15_000 });
  await page.locator('#scribe-patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await page.getByRole('checkbox', { name: /I have obtained/i }).check();
  await page.locator('#transcript').fill(`Doctor: which ankle. Patient: the right one, since Saturday. ${id}.`);
  await page.getByRole('button', { name: /Generate .* Note/ }).click();
  await expect(page.getByText(`Working impression for ${id}`)).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Attach to encounter' }).click();
  await expect(page.getByRole('button', { name: 'Attached' })).toBeVisible({ timeout: 20_000 });
}

async function openNote(page: Page, id: string) {
  await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
  await page.getByRole('button').filter({ hasText: id }).first().click();
  await expect(page.getByRole('button', { name: 'Dictate an addition' })).toBeVisible({ timeout: 20_000 });
}

async function dictate(page: Page, words: string, section: string) {
  await page.getByRole('button', { name: 'Dictate an addition' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('What do you want to add?').fill(words);
  await dialog.getByLabel('Where should it go?').click();
  await page.getByRole('option', { name: section, exact: true }).click();
  await dialog.getByRole('button', { name: 'Add to the note' }).click();
  await expect(dialog.getByText('Review the addition')).toBeVisible({ timeout: 30_000 });
  return dialog;
}

test('a dictated finding reaches the saved note only through the accepted diff', async ({ alicePage: page }) => {
  test.setTimeout(150_000);
  const id = caseMarker();
  const patient = { first: 'Dictation', last: `Ankle-${id}` };
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  await draftAndAttach(page, patient, id);
  await openNote(page, id);

  // ---- a change that strays is named, and discarding it changes nothing ----
  const noteBox = page.locator('textarea').filter({ hasText: `Working impression for ${id}` }).first();
  const original = await noteBox.inputValue();
  let dialog = await dictate(page, `STRAY tenderness at the base of the fifth metatarsal ${id}`, 'Objective');
  await expect(dialog.getByRole('alert')).toContainText('Requested section: Objective. Other changed sections: Plan.');
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await expect(dialog).toBeHidden();
  await expect(noteBox).toHaveValue(original);

  // ---- a change that stays in its section is not flagged ------------------
  const finding = `Swelling over the lateral malleolus, ${id}.`;
  dialog = await dictate(page, finding, 'Objective');
  await expect(dialog.getByText(/Other changed sections/)).toHaveCount(0);
  await expect(dialog.getByText(`+ ${finding}`)).toBeVisible();
  // Nothing has reached the note yet: the diff is a proposal.
  await expect(noteBox).toHaveValue(original);
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(dialog).toBeHidden();

  // In the Objective section, after what was there, and nowhere else.
  const applied = await noteBox.inputValue();
  const objective = applied.slice(applied.indexOf('Objective'), applied.indexOf('Assessment'));
  expect(objective).toContain(finding);
  expect(applied.replace(`\n${finding}`, '')).toBe(original);

  // ---- held in the form until saved, then in Postgres ----------------------
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText(/saved|updated/i).first()).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
  await openNote(page, id);
  await expect(page.locator('textarea').filter({ hasText: finding }).first()).toBeVisible({ timeout: 15_000 });
});

test('medication changes require review and signing returns to the selected direction', async ({ alicePage: page }) => {
  test.setTimeout(150_000);
  const id = caseMarker();
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  await draftAndAttach(page, { first: 'Direction', last: `Review-${id}` }, id);
  await openNote(page, id);
  const editor = page.locator('textarea#notes');
  const previous = 'Continue ramipril 5 mg daily';
  const addition = 'Hold ramipril 5 mg weekly';
  const before = `${await editor.inputValue()}\n${previous}.`;
  await editor.fill(before);
  const dialog = await dictate(page, `${addition}.`, 'Plan');
  const review = dialog.getByRole('region', { name: 'Review medication directions' });
  await expect(review.getByText('Multiple directions')).toBeVisible();
  await expect(review.getByText('Dosing frequency')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
  await expect(editor).toHaveValue(before);
  if (process.env.E2E_SCREENSHOT_DIR) {
    await review.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/medication-review.png` });
  }
  await dialog.getByRole('checkbox', { name: 'I checked these changes against the source.' }).check();
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(editor).toHaveValue(new RegExp(addition));
  const reviewed = await editor.inputValue();

  await page.getByRole('button', { name: 'Sign and lock', exact: true }).first().click();
  const signing = page.getByRole('dialog', { name: 'Sign and lock this note' });
  const active = signing.getByRole('region', { name: 'Review medication directions' });
  // The dictated finding is also shown in the reference column. Only draft excerpts have a button.
  const matches = active.getByRole('button', { name: 'Find in note' });
  await expect(matches).toHaveCount(2);
  const index = reviewed.indexOf(addition) < reviewed.indexOf(previous) ? 0 : 1;
  await matches.nth(index).click();
  await expect(signing).toBeHidden();
  await expect(editor).toBeFocused();
  await expect.poll(() => editor.evaluate(el => {
    const box = el as HTMLTextAreaElement;
    return box.value.slice(box.selectionStart, box.selectionEnd);
  })).toBe(addition);
  await expect(editor).toHaveValue(reviewed);
  await expect(page.getByRole('button', { name: 'Sign and lock', exact: true }).first()).toBeEnabled();
});
