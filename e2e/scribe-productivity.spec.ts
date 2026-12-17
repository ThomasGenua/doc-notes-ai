import type { Page } from '@playwright/test';
import { test, expect, openApp, listName } from './fixtures';

async function openVisit(page: Page, patient: { first: string; last: string }) {
  await page.getByRole('button', { name: 'Consultations', exact: true }).first().click();
  await page.locator('#scribe-patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await expect(page.getByText(/Loading saved visit/)).toHaveCount(0);
}
test('saved visit, phrases and locks survive reload and explicit cross-tab takeover', async ({ alicePage: page }) => {
  test.setTimeout(100000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  const marker = `CASE-${Math.random().toString(36).slice(2,8).toUpperCase()}`;
  const patient = { first: 'Workspace', last: marker };
  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add Patient', exact: true }).first().click();
  await page.locator('#firstName').fill(patient.first); await page.locator('#lastName').fill(patient.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(patient)).first()).toBeVisible();
  await openVisit(page, patient);
  await page.getByRole('checkbox', { name: /I have obtained/ }).check();
  const transcript = page.locator('#transcript');
  await transcript.fill(`The patient reports cough today. ${marker}. Follow up was discussed.`);
  const find = page.getByLabel('Find in transcript');
  await find.fill('cough today');
  await find.press('Enter');
  await expect.poll(() => transcript.evaluate((el:HTMLTextAreaElement) => el.value.substring(el.selectionStart, el.selectionEnd))).toBe('cough today');
  await page.getByLabel('Bookmark type').selectOption('question');
  await page.getByRole('button',{name:'Pin selection'}).click();
  await expect(page.getByRole('button',{name:'cough today',exact:true})).toBeVisible();
  await page.getByRole('checkbox',{name:'Question',exact:true}).check();
  await page.getByRole('button', { name: /Generate .* Note/ }).click();
  const editor = page.getByRole('textbox', { name: 'Edit generated note' });
  await expect(editor).toBeVisible();
  const first = await editor.inputValue();
  await editor.fill(`${first}\nClinician reviewed wording.`);
  await editor.press('Control+End');
  await page.getByRole('button', { name: 'Reusable phrases' }).click();
  await page.getByRole('button', { name: 'New phrase' }).click();
  const shortcut = `.fu_${marker.toLowerCase().replace(/-/g, '_')}`;
  await page.getByLabel('Shortcut', { exact: true }).fill(shortcut);
  await page.getByLabel('Phrase text', { exact: true }).fill(' Follow up in {{interval}}.');
  await page.getByRole('button', { name: 'Save phrase' }).click();
  await page.getByRole('button', { name: shortcut, exact: true }).click();
  await page.getByLabel('interval', { exact: true }).fill('two weeks');
  await page.getByRole('button', { name: 'Confirm and insert phrase' }).click();
  await expect(editor).toHaveValue(/Follow up in two weeks\./);
  await page.getByRole('checkbox', { name: 'Subjective', exact: true }).check();
  const saved = await editor.inputValue();
  await expect(page.getByText('Visit workspace: Visit saved on server')).toBeVisible();
  await page.reload(); await expect(page.getByText('Welcome back')).toBeVisible();
  await openVisit(page, patient);
  await expect(page.getByRole('button', { name: 'Confirm patient and resume here' })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Confirm patient and resume here' }).click();
  await expect(editor).toHaveValue(saved);
  await expect(page.getByRole('button',{name:'cough today',exact:true})).toBeVisible();
  await expect(page.getByRole('checkbox',{name:'Question',exact:true})).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Subjective', exact: true })).toBeChecked();
  const other = await page.context().newPage();
  try {
    await openApp(other); await openVisit(other, patient);
    other.once('dialog', dialog => dialog.accept());
    await other.getByRole('button', { name: 'Confirm patient and resume here' }).click();
    await expect(other.getByRole('textbox', { name: 'Edit generated note' })).toHaveValue(saved);
    await expect(page.getByText('Visit workspace: Another device changed this visit')).toBeVisible({ timeout: 20000 });
    await expect(editor).toBeDisabled();
    await expect(page.getByRole('button',{name:'Pin selection'})).toBeDisabled();
    await expect(other.getByRole('checkbox',{name:'Question',exact:true})).toBeChecked();
    await other.getByRole('button', { name: 'Check live EMR readiness' }).click();
    await expect(other.getByText(/No live EMR connection is configured/)).toBeVisible();
    if (process.env.E2E_SCREENSHOT_DIR) await other.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/scribe-workspace.png`, fullPage: true });
  } finally { await other.close(); }
});

test('a voice command fills the review instruction without editing the note automatically', async ({ bobPage: page }) => {
  test.setTimeout(90000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  const patient = { first: 'Voice', last: `Command-${Date.now()}` };
  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add Patient', exact: true }).first().click();
  await page.locator('#firstName').fill(patient.first); await page.locator('#lastName').fill(patient.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(patient)).first()).toBeVisible();
  await openVisit(page, patient);
  await page.getByRole('checkbox', { name: /I have obtained/ }).check();
  await page.locator('#transcript').fill('Patient describes symptoms today. CASE-VOICE. Follow up discussed.');
  await page.getByRole('button', { name: /Generate .* Note/ }).click();
  const editor = page.getByRole('textbox', { name: 'Edit generated note' });
  await expect(editor).toBeVisible(); const original = await editor.inputValue();
  await page.getByRole('button', { name: 'Revise', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Voice editing command', exact: true }).click();
  await dialog.getByRole('checkbox', { name: /Consent covers/ }).check();
  await dialog.getByRole('button', { name: 'Record editing command' }).click();
  const stop = dialog.getByRole('button', { name: 'Stop command recording' });
  await expect(stop).toBeVisible();
  // The fake microphone must supply a non-empty buffer before stopping.
  await page.waitForTimeout(1200);
  await stop.click();
  await expect(dialog.getByPlaceholder('Describe the revision you want.')).toHaveValue('stub transcription', { timeout: 20000 });
  await expect(page.getByRole('textbox', { name: 'Edit generated note', includeHidden: true })).toHaveValue(original);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(editor).toHaveValue(original);
});

/**
 * Capture style and attached context are stored with the visit, so a clinician
 * who chooses dictation and pastes a prior consult is not asked to do it again
 * after a reload. The excerpt is presented as labelled background
 * (`[DOCUMENT] label`), never as a finding recorded today, and removing it
 * removes it from the saved workspace too.
 */
test('capture style and a manual visit context excerpt survive reload as labelled background until removed', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  const marker = `CTX-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const patient = { first: 'Context', last: marker };
  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add Patient', exact: true }).first().click();
  await page.locator('#firstName').fill(patient.first); await page.locator('#lastName').fill(patient.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(patient)).first()).toBeVisible();
  await openVisit(page, patient);

  const style = page.getByRole('group', { name: 'Capture style' });
  const ambient = style.getByRole('button', { name: 'Ambient conversation' });
  const dictate = style.getByRole('button', { name: 'Clinician dictation' });
  await expect(ambient).toHaveAttribute('aria-pressed', 'true');
  await expect(dictate).toHaveAttribute('aria-pressed', 'false');
  // The workspace is only created once there is text to keep (see
  // useScribeWorkspace's transcript/note guard), so the visit gets a synthetic
  // transcript first. That is also what makes the later mode change a real
  // server round trip rather than an in-memory preference.
  const save = () => page.waitForResponse(r => r.url().endsWith('/scribe/workspace/save') && r.request().method() === 'POST');
  await page.getByRole('checkbox', { name: /I have obtained/ }).check();
  let saved = save();
  await page.locator('#transcript').fill(`The patient reports a synthetic cough today. ${marker}.`);
  expect((await saved).ok()).toBeTruthy();
  await expect(page.getByText('Visit workspace: Visit saved on server')).toBeVisible({ timeout: 20_000 });

  saved = save();
  await dictate.click();
  expect((await saved).ok()).toBeTruthy();
  await expect(dictate).toHaveAttribute('aria-pressed', 'true');
  await expect(ambient).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText(/Direct single-speaker clinician dictation/)).toBeVisible();

  const label = `Synthetic prior consult ${marker}`;
  const excerpt = `Synthetic cardiology excerpt ${marker}: no procedure was performed.`;
  await page.getByText('Visit context (scratchpad and prior excerpts)', { exact: true }).click();
  await page.getByLabel('Excerpt label').fill(label);
  await page.getByLabel('Context excerpt').fill(excerpt);
  saved = save();
  await page.getByRole('button', { name: 'Attach excerpt to context' }).click();
  expect((await saved).ok()).toBeTruthy();
  await expect(page.getByText(`[DOCUMENT] ${label}`, { exact: true })).toBeVisible();
  await expect(page.getByText(excerpt, { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
  await openVisit(page, patient);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Confirm patient and resume here' }).click();
  await expect(page.getByRole('button', { name: 'Clinician dictation' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByText('Visit context (scratchpad and prior excerpts)', { exact: true }).click();
  await expect(page.getByText(`[DOCUMENT] ${label}`, { exact: true })).toBeVisible();
  await expect(page.getByText(excerpt, { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Remove context source' }).click();
  await expect(page.getByText(excerpt, { exact: true })).toHaveCount(0);
  await expect(page.getByText(`[DOCUMENT] ${label}`, { exact: true })).toHaveCount(0);
});

/**
 * "Build from an example note" is a heading extractor, not an importer. The
 * example's clinical sentences must be discarded before the template is even
 * named, so a real finding pasted by habit cannot end up in a template that
 * every later note is shaped by.
 */
test('building a template from an example note keeps the headings and discards the example clinical text', async ({ alicePage: page }) => {
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  await page.getByRole('button', { name: 'Consultations', exact: true }).first().click();
  await page.getByRole('button', { name: 'Manage templates', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Note templates', exact: true })).toBeVisible();
  await dialog.getByText('Build from an example note', { exact: true }).click();

  const sentence = 'The patient reports crushing chest pain radiating to the left arm.';
  const example = [
    '## Subjective',
    sentence,
    '## Objective',
    'Synthetic blood pressure was recorded in this example only.',
    '## Assessment',
    sentence,
    '## Plan',
    sentence,
  ].join('\n');
  await dialog.getByLabel('Example note text').fill(example);
  await dialog.getByRole('button', { name: 'Extract headings into template' }).click();

  const sections = dialog.locator('#template-sections');
  await expect(dialog.getByText('Preview — 4 sections', { exact: true })).toBeVisible();
  const body = await sections.inputValue();
  for (const heading of ['Subjective', 'Objective', 'Assessment', 'Plan']) expect(body).toContain(heading);
  expect(body).not.toContain(sentence);
  expect(body).not.toContain('Synthetic blood pressure');
  // The extraction view replaces the example pane, so the pasted note is no
  // longer on screen and nothing from it survives outside the headings.
  await expect(dialog.getByLabel('Example note text')).toHaveCount(0);

  // Nothing is saved: discard the extracted draft, then close the dialog.
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  const guard = page.getByRole('alertdialog', { name: 'Unsaved work' });
  await expect(guard).toBeVisible();
  await guard.getByRole('button', { name: 'Discard unsaved changes' }).click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
