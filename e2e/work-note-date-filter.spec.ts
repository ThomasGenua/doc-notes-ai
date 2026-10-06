import { test, expect, openApp, listName, openTool } from './fixtures';

/**
 * The chart list date range includes a work note by the day it was saved
 * and by the seen-on day stored with the copy. It does not read the letter text.
 */
test('a work note saved later still appears when the range is its seen-on day', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const patient = { first: 'Range', last: `DAY-${Date.now()}` };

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
  await page.getByRole('button', { name: 'Save to chart' }).click();
  await expect(page.getByText('Exact text saved to chart')).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByText(listName(patient), { exact: true }).first().click();
  await page.getByRole('tab', { name: 'Saved letters' }).click();
  const history = page.getByRole('region', { name: 'Saved letters' });
  await history.getByLabel('From date').fill('2026-09-20');
  await history.getByLabel('To date').fill('2026-09-20');
  await history.getByRole('button', { name: 'Search letters' }).click();
  const copy = history.getByRole('heading', { name: 'Saved copies' }).locator('..').getByRole('button', { name: /Seen September 20, 2026/ });
  await expect(copy).toBeVisible({ timeout: 15_000 });
  await expect(copy).not.toContainText('Patient asked to include this');

  await history.getByLabel('From date').fill('2026-01-01');
  await history.getByLabel('To date').fill('2026-01-02');
  await history.getByRole('button', { name: 'Search letters' }).click();
  await expect(history.getByRole('heading', { name: 'Saved copies' }).locator('..').getByRole('button', { name: /Seen September 20, 2026/ })).toHaveCount(0);
});
