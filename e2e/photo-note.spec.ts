import type { Page } from '@playwright/test';
import { test, expect, beginWrittenNote, caseMarker, expectCleanNoteOnOpen, nav, noteRow, openApp, startConsultation } from './fixtures';

test('reads an oriented phone photo, structures the corrected text, and reopens a saved draft', async ({ alicePage: page }) => {
  await openApp(page);
  await importWrittenNote(page, true);
});

test('admin staff can import written pages and save an unsigned draft on their trial', async ({ carolPage: page }) => {
  await page.goto('/app');
  await importWrittenNote(page, false);
  await expect(page.getByRole('button', { name: /approve and save|dictate/i })).toHaveCount(0);
});

async function importWrittenNote(page: Page, scribe: boolean) {
  const reference = caseMarker();
  await nav(page, 'Notes').click();
  await beginWrittenNote(page, reference);

  const corrected = await readAndStructurePages(page, reference, scribe);
  await expect(page.getByRole('heading', { name: 'Review generated note' })).toBeFocused();
  await page.getByRole('button', { name: 'Edit original' }).click();
  await expect(page.getByRole('textbox', { name: 'Original text' })).toHaveValue(corrected);
  const notes = page.getByRole('textbox', { name: 'SOAP note', exact: true });
  await expect(notes).toHaveValue(new RegExp(corrected.replace('[illegible]', '\\[illegible\\]')));
  await expect(notes).toHaveValue(/Suggested OHIP diagnostic codes \(physician to confirm\):\n401 — Hypertensive Disease: Essential, benign hypertension/);
  await expect(notes).not.toHaveValue(/UNKNOWN-SYNTHETIC/);
  const edited = (await notes.inputValue()) + '\nReviewed.';
  await notes.fill(edited);
  const insert = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/data/patient_notes'));
  await page.getByRole('button', { name: 'Save draft' }).click();
  const stored = (await insert).postDataJSON();
  if (scribe) expect(stored).toMatchObject({ ai_consent_notice_version: 'written-note-v1', ai_consent_confirmed_at: expect.any(String) });
  else expect(stored).not.toHaveProperty('ai_consent_notice_version');
  await expect(noteRow(page, reference)).toContainText('Draft');
  await page.reload();
  await expectCleanNoteOnOpen(page, () => noteRow(page, reference).click());
  await expect(page.getByText(/Draft from a photo or file/)).toBeVisible();
  const saved = page.getByRole('textbox', { name: 'Notes', exact: true });
  await expect(saved).toBeEditable();
  await expect(saved).toHaveValue(edited);
  if (scribe) await expect(page.getByRole('textbox', { name: 'Source transcript' })).toHaveValue(corrected);
}

test('imports a written page from a consultation without granting recording consent', async ({ alicePage: page }) => {
  const ref = caseMarker();
  await openApp(page);
  await startConsultation(page, ref);
  await expect(page.getByRole('button', { name: 'Start Recording' })).toBeDisabled();
  const corrected = await readAndStructurePages(page, ref, true);
  const editor = page.getByLabel('Generated clinical note');
  await expect(editor).toHaveValue(new RegExp(ref));
  const original = await editor.inputValue();
  const reviewed = original + '\nClinician reviewed the written page.';
  await editor.fill(reviewed);
  const inserted = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/data/patient_notes'));
  await page.getByRole('button', { name: 'Save consultation' }).click();
  expect((await inserted).postDataJSON()).toMatchObject({
    note_source: 'image/upload', ai_consent_notice_version: 'written-note-v1', transcript: corrected, audio_path: null,
    notes: reviewed, ai_draft: original,
  });
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();
});

async function readAndStructurePages(page: Page, reference: string, scribe: boolean) {
  // A sideways synthetic handwritten page, as a phone might store it.
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 2800; canvas.height = 1400;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(0, canvas.height); ctx.rotate(-Math.PI / 2);
    ctx.font = 'italic 70px cursive'; ctx.fillStyle = '#263850';
    ctx.fillText('Written page 1 [?reading]', 80, 160);
    return canvas.toDataURL('image/jpeg').split(',')[1];
  });
  const original = Buffer.from(jpeg, 'base64');
  // EXIF orientation 6 makes the 2800 x 1400 stored pixels a portrait page.
  const orientation = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex');
  await page.getByRole('button', { name: 'From a photo or file' }).click();
  const dialog = page.getByRole('dialog', { name: 'From a photo or file' });
  await dialog.getByLabel('Upload pages').setInputFiles({ name: 'synthetic.jpg', mimeType: 'image/jpeg',
    buffer: Buffer.concat([original.subarray(0, 2), orientation, original.subarray(2)]) });
  const thumbnail = dialog.getByRole('button', { name: 'View page 1' }).locator('img');
  await expect.poll(() => thumbnail.evaluate(img => [img.naturalWidth, img.naturalHeight])).toEqual([1000, 2000]);
  if (scribe) await dialog.getByRole('checkbox', { name: /send this note's content/i }).check();
  await dialog.getByLabel(/I confirm permission/).check();
  await dialog.getByRole('button', { name: 'Read pages' }).click();
  const transcription = dialog.getByRole('textbox', { name: 'Transcription' });
  await expect(transcription).toHaveValue('Written page 1 [?reading]');
  const corrected = reference + ' checked [illegible]. Documented essential hypertension.';
  await transcription.fill(corrected);
  await dialog.getByLabel(/I have checked/).check();
  await dialog.getByRole('button', { name: 'Structure note' }).click();
  return corrected;
}
