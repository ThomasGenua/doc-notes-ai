import { test, expect, openApp, listName, openTool } from './fixtures';

/**
 * The saved-letter list shows the seen-on day stored with a work note.
 * It does not load the letter text to do that.
 */
test('the chart list shows the day a work note says the patient was seen', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const patient = { first: 'Seen', last: `DAY-${Date.now()}` };

  await openApp(page);
  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add Patient', exact: true }).first().click();
  await page.locator('#firstName').fill(patient.first);
  await page.locator('#lastName').fill(patient.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(patient)).first()).toBeVisible();

  await openTool(page, 'Work & School Notes');
  await page.getByLabel('Select Patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await page.locator('#worknote-seen').fill('2026-09-20');
  await page.getByRole('checkbox', { name: 'Excuse the patient for a period' }).uncheck();
  await page.getByLabel('Anything else to include (optional)').fill('Patient asked to include this.');
  await page.getByRole('button', { name: 'Write the note', exact: true }).click();
  await expect(page.getByLabel('Letter text')).toHaveValue(/September 20, 2026/);
  await page.getByRole('button', { name: 'Save to chart' }).click();
  await expect(page.getByText('Exact text saved to chart')).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByText(listName(patient), { exact: true }).first().click();
  await page.getByRole('tab', { name: 'Saved letters' }).click();
  const history = page.getByRole('region', { name: 'Saved letters' });
  // The saved copy, not the draft: since #201 the draft line shows the seen-on day too.
  const copy = history.getByRole('button', { name: /^Note for .*Seen September 20, 2026/ });
  await expect(copy).toBeVisible({ timeout: 15_000 });
  await expect(copy).not.toContainText('Patient asked to include this');
  await copy.click();
  await expect(history.getByLabel('Letter text')).toHaveValue(/September 20, 2026/);
  await expect(history.getByLabel('Letter text')).toHaveValue(/Patient asked to include this/);
});
