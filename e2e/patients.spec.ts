import { test, expect, caseMarker, nav, noteRow, openApp, startConsultation, writeNote } from './fixtures';

test('a clinic reference reopens the existing patient and their notes after reload', async ({ alicePage: page }) => {
  const ref = caseMarker();
  await openApp(page);
  await writeNote(page, ref, 'Synthetic reference lookup.');
  await openApp(page);
  await startConsultation(page, ref);
  await page.reload();
  await page.getByRole('button', { name: 'Search consultations, notes, and schedule' }).click();
  const search = page.getByRole('dialog');
  await search.getByRole('combobox').fill(ref);
  await search.getByRole('option').filter({ hasText: 'View patient notes' }).filter({ hasText: ref }).click();
  await expect(page.getByRole('button', { name: 'Show all notes' })).toBeVisible();
  await expect(noteRow(page, ref)).toBeVisible();
  await expect(page.getByRole('listitem').getByRole('button').filter({ hasText: 'Synthetic reference lookup.' })).toHaveCount(1);
});

test('the same clinic reference in two practices opens separate histories', async ({ alicePage, bobPage }) => {
  const ref = caseMarker();
  for (const [page, body] of [[alicePage, 'Synthetic practice A.'], [bobPage, 'Synthetic practice B.']] as const) {
    await openApp(page);
    await writeNote(page, ref, body);
    await nav(page, 'Notes').click();
    await expect(noteRow(page, ref)).toHaveCount(1);
    await noteRow(page, ref).click();
    await expect(page.getByLabel('Notes', { exact: true })).toHaveValue(body);
  }
});
