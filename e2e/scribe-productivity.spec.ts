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
  await page.locator('#transcript').fill(`The patient reports cough today. ${marker}. Follow up was discussed.`);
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
  await expect(page.getByRole('checkbox', { name: 'Subjective', exact: true })).toBeChecked();
  const other = await page.context().newPage();
  try {
    await openApp(other); await openVisit(other, patient);
    other.once('dialog', dialog => dialog.accept());
    await other.getByRole('button', { name: 'Confirm patient and resume here' }).click();
    await expect(other.getByRole('textbox', { name: 'Edit generated note' })).toHaveValue(saved);
    await expect(page.getByText('Visit workspace: Another device changed this visit')).toBeVisible({ timeout: 20000 });
    await expect(editor).toBeDisabled();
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
