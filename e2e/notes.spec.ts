import { test, expect, beginWrittenNote, caseMarker, expectCleanNoteOnOpen, nav, noteRow, openApp, writeNote } from './fixtures';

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
    await consent.getByRole('checkbox', { name: /send this note's content/i }).check();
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

test('opens a clean titled draft, adapts its actions, and filters fees by setting', async ({ alicePage: page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await openApp(page);
  const reference = caseMarker();
  await beginWrittenNote(page, reference);
  const title = 'Productive cough and fever, 3 days';
  await page.getByLabel('Your note').fill('45-year-old male presents with 3 days of productive cough and fever. Office visit. Follow-up in 48 hours.');
  await page.getByRole('button', { name: 'Generate note' }).click();
  const consent = page.getByRole('dialog', { name: 'Consent for AI processing' });
  const recorded = page.waitForResponse(response => response.url().endsWith('/ai-consent') && response.request().method() === 'POST');
  await consent.getByRole('checkbox', { name: /send this note's content/i }).check();
  const event = await (await recorded).json();
  expect(event.notice_version).toBe('written-note-v1');
  expect(event.notice_text).toContain('outside Canada');
  expect(event.notice_text).not.toMatch(/record this encounter|patient's voice/i);
  await consent.getByRole('button', { name: 'Generate note' }).click();
  const insert = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/data/patient_notes'));
  await page.getByRole('button', { name: 'Save draft' }).click();
  expect((await insert).postDataJSON()).toMatchObject({ ai_consent_notice_version: event.notice_version, ai_consent_confirmed_at: event.occurred_at });
  const row = noteRow(page, reference);
  await expect(row.getByText(title, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Search consultations, notes, and schedule' }).click();
  const search = page.getByRole('dialog');
  await search.getByRole('combobox').fill('Productive cough');
  await expect(search.getByRole('option').getByText(title, { exact: true }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.reload();
  await expectCleanNoteOnOpen(page, () => row.click());
  const dismiss = page.getByRole('alert').filter({ hasText: 'Two-factor authentication' }).getByRole('button', { name: 'Dismiss' });
  if (await dismiss.isVisible()) await dismiss.click();
  await expect(page.getByLabel('Chief complaint')).toHaveValue(title);
  const header = page.locator('header[aria-label="Note header"]');
  await expect(header.getByRole('button', { name: 'AI actions' })).toBeVisible();
  await expect(header).toContainText(reference);
  await expect(header.getByRole('button', { name: 'Finalize', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('header-1440.png'), animations: 'disabled' });
  await header.getByRole('button', { name: 'AI actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Treatment suggestions' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Ask AI' })).toBeVisible();
  await page.keyboard.press('Escape');

  const widget = page.getByRole('region', { name: 'OHIP coding suggestions' });
  const setting = widget.getByRole('combobox', { name: 'Setting' });
  await expect(setting).toHaveValue('office');
  await widget.getByRole('button', { name: 'Suggest OHIP diagnostic and fee codes' }).click();
  await expect(widget.getByText('A007', { exact: true })).toBeVisible();
  await expect(widget.getByText('C473', { exact: true })).toHaveCount(0);
  await widget.screenshot({ path: testInfo.outputPath('ohip-setting.png'), animations: 'disabled' });
  await setting.selectOption('inpatient');
  await expect(widget.getByText('A007', { exact: true })).toHaveCount(0);
  await widget.getByRole('button', { name: 'Suggest OHIP diagnostic and fee codes' }).click();
  await expect(widget.getByText('C473', { exact: true })).toBeVisible();

  for (const width of [641, 640]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(header.getByRole('button', { name: 'More' })).toBeVisible({ visible: width <= 640 });
    await expect(header.getByRole('button', { name: 'AI actions' })).toBeVisible({ visible: width > 640 });
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByLabel('Chief complaint').evaluate(element => element.closest('.overflow-y-auto')?.scrollTo(0, 0));
  const more = header.getByRole('button', { name: 'More' });
  await expect(more).toBeVisible();
  await expect(header.getByRole('button', { name: 'Download' })).toBeHidden();
  await expect(header.getByRole('button', { name: 'Finalize', exact: true })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Save changes' })).toBeVisible();
  for (const button of await header.getByRole('button').all()) {
    const target = await button.boundingBox();
    expect(target!.width).toBeGreaterThanOrEqual(44);
    expect(target!.height).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: testInfo.outputPath('header-375.png'), animations: 'disabled' });
  await more.click();
  for (const name of ['View note', 'Download', 'Send to email', 'Treatment suggestions', 'Ask AI', 'Delete note']) {
    await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('menuitem', { name: 'View note' }).click();
  await expect(page.getByRole('dialog', { name: 'Clinical Note' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByLabel('Chief complaint').fill('Cough with fever');
  await expect(header.getByRole('button', { name: 'Save changes' })).toBeEnabled();
  await more.click();
  await page.getByRole('menuitem', { name: 'Delete note' }).click();
  await expect(page.getByRole('dialog', { name: /delete/i })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
});

test('dictates into a written note under the clinician-dictation notice', async ({ alicePage: page }) => {
  await openApp(page);
  await beginWrittenNote(page, caseMarker());
  await page.getByRole('button', { name: 'Dictate', exact: true }).click();
  const consent = page.getByRole('dialog', { name: 'Consent for note dictation' });
  await consent.getByRole('checkbox', { name: /the service also transcribes my dictation/i }).check();
  await consent.getByRole('button', { name: 'Start dictation' }).click();
  const stop = page.getByRole('button', { name: 'Stop dictation' });
  await expect(stop).toBeVisible();
  await page.waitForTimeout(1500); // Collect real frames from Chromium's synthetic microphone.
  await stop.click();
  await expect(page.getByLabel('Your note')).toHaveValue(/stub transcription/i);
  await page.getByRole('button', { name: 'Generate note' }).click();
  await expect(page.getByLabel('SOAP note')).toHaveValue(/stub transcription/i);
});
