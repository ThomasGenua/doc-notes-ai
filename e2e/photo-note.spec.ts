import type { Page } from '@playwright/test';
import { test, expect, caseMarker, nav, noteRow, openApp } from './fixtures';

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
  await page.locator('header').getByRole('button', { name: 'New Note', exact: true }).click();
  await page.getByRole('button', { name: 'Link patient reference', exact: true }).click();
  const linkDialog = page.getByRole('dialog', { name: 'Link patient reference' });
  await linkDialog.getByLabel('Patient ID / MRN').fill(reference);
  await linkDialog.getByRole('button', { name: 'Link to note' }).click();
  await expect(linkDialog).toBeHidden();
  await page.getByLabel('Chief complaint').fill(reference);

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
  if (scribe) await dialog.locator('#scribe-ai-consent').check();
  await dialog.getByLabel(/I confirm permission/).check();
  await dialog.getByRole('button', { name: 'Read pages' }).click();
  const transcription = dialog.getByRole('textbox', { name: 'Transcription' });
  await expect(transcription).toHaveValue('Written page 1 [?reading]');
  const corrected = reference + ' checked [illegible]. Documented essential hypertension.';
  await transcription.fill(corrected);
  await dialog.getByLabel(/I have checked/).check();
  await dialog.getByRole('button', { name: 'Structure note' }).click();
  const notes = page.getByRole('textbox', { name: 'Notes', exact: true });
  await expect(notes).toHaveValue(new RegExp(corrected.replace('[illegible]', '\\[illegible\\]')));
  await expect(notes).toHaveValue(/Suggested OHIP diagnostic codes \(physician to confirm\):\n401 — Hypertensive Disease: Essential, benign hypertension/);
  await expect(notes).not.toHaveValue(/UNKNOWN-SYNTHETIC/);
  const edited = (await notes.inputValue()) + '\nReviewed.';
  await notes.fill(edited);
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(noteRow(page, reference)).toContainText('Draft');
  await page.reload();
  await noteRow(page, reference).click();
  await expect(page.getByText(/Draft from a photo or file/)).toBeVisible();
  await expect(notes).toBeEditable();
  await expect(notes).toHaveValue(edited);
}
