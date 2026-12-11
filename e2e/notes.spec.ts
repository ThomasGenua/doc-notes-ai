import { test, expect, beginWrittenNote, caseMarker, nav, noteRow, openApp, writeNote } from './fixtures';

test('a manual note survives a reload with its patient reference and text', async ({ alicePage: page }) => {
  const reference = caseMarker();
  const body = 'Synthetic manual note for follow-up.';
  await openApp(page);
  await writeNote(page, reference, body);
  await page.reload();
  await noteRow(page, reference).click();
  await expect(page.getByRole('textbox', { name: 'Notes', exact: true })).toHaveValue(body);
  await expect(page.getByLabel('Chief complaint')).toHaveValue(body);
  await expect(page.getByRole('heading', { name: 'Transcript' })).toHaveCount(0);
});

for (const width of [1440, 375]) {
  test('generates, reviews and signs a written note at ' + width + 'px', async ({ alicePage: page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 960 });
    const reference = caseMarker();
    await openApp(page);
    await beginWrittenNote(page, reference);
    const dismissNudge = page.getByRole('alert').filter({ hasText: 'Two-factor authentication' }).getByRole('button', { name: 'Dismiss' });
    if (await dismissNudge.isVisible()) await dismissNudge.click();
    const generate = page.getByRole('button', { name: 'Generate note' });
    await expect(generate).toBeDisabled();
    await page.getByLabel('Your note').fill('Synthetic follow-up ' + reference + '\n- Review home readings at the next visit.');
    await expect(page.getByRole('button', { name: 'From a photo or file' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Dictate' })).toBeVisible();
    await expect(page.getByRole('button', { name: /approve and save|reject|save changes|regenerate|speaker labels/i })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('stage-1-' + width + '.png'), animations: 'disabled' });
    await generate.click();
    const consent = page.getByRole('dialog', { name: 'Consent for AI processing' });
    await consent.getByRole('checkbox').check();
    await consent.getByRole('button', { name: 'Generate note' }).click();
    const review = page.getByRole('region', { name: 'Review generated note' });
    await expect(review.getByRole('heading')).toBeFocused();
    await expect(review.getByLabel('SOAP note')).toHaveValue(new RegExp(reference));
    expect(await review.evaluate(card => card.scrollWidth <= card.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('stage-2-' + width + '.png'), animations: 'disabled' });
    await review.getByRole('button', { name: 'Edit original' }).click();
    const editedReference = caseMarker();
    await review.getByLabel('Original text').fill('Corrected synthetic follow-up ' + editedReference);
    await review.getByRole('button', { name: 'Regenerate' }).click();
    await expect(review.getByLabel('SOAP note')).toHaveValue(new RegExp(editedReference));
    await review.getByRole('button', { name: 'Approve and save' }).click();
    const signing = page.getByRole('dialog', { name: 'Approve and save this note' });
    await expect(signing.getByText(reference, { exact: false })).toBeVisible();
    const approve = signing.getByRole('button', { name: 'Approve and save' });
    await expect(approve).toBeDisabled();
    await signing.getByRole('checkbox').check();
    await approve.click();
    await expect(page.getByRole('heading', { name: 'Finalized Note' })).toBeVisible();
    await expect(page.getByLabel('Notes', { exact: true })).toHaveValue(new RegExp(editedReference));
  });
}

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
