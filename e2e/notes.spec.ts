import { test, expect, caseMarker, nav, noteRow, openApp, writeNote } from './fixtures';

test('a manual note survives a reload with its patient reference and text', async ({ alicePage: page }) => {
  const reference = caseMarker();
  const body = 'Synthetic manual note for follow-up.';
  await openApp(page);
  await writeNote(page, reference, body);
  await page.reload();
  await noteRow(page, reference).click();
  await expect(page.getByRole('textbox', { name: 'Notes', exact: true })).toHaveValue(body);
  await expect(page.getByLabel('Chief complaint')).toHaveValue(`Follow-up ${reference}`);
});

test("another doctor's saved note stays out of the list", async ({ alicePage, bobPage }) => {
  const aliceRef = caseMarker();
  const bobRef = caseMarker();
  await openApp(alicePage);
  await writeNote(alicePage, aliceRef, 'Synthetic private note A.');
  await openApp(bobPage);
  await writeNote(bobPage, bobRef, 'Synthetic private note B.');
  await bobPage.reload();
  // A visible owned row establishes that the list finished loading.
  await expect(noteRow(bobPage, bobRef)).toBeVisible();
  await expect(noteRow(bobPage, aliceRef)).toHaveCount(0);
  await nav(alicePage, 'Notes').click();
  await expect(noteRow(alicePage, bobRef)).toHaveCount(0);
});
