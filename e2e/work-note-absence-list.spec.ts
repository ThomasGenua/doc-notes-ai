import { test, expect, openApp, listName, openTool } from './fixtures';

/**
 * The chart list shows the absence a work note attests, on the draft and on
 * the saved copy. A date range includes that absence and the return day.
 * It does not show the reason or the restrictions.
 */
test('a work note list line shows the absence and not the reason', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const patient = { first: 'Absence', last: `DAY-${Date.now()}` };
  const reason = 'Patient asked to include this.';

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
  await page.getByLabel('Addressed to (optional)').fill('Northwind Logistics');
  await page.getByLabel('Note for').click();
  await page.getByRole('option', { name: 'School', exact: true }).click();
  await page.locator('#worknote-seen').fill('2026-09-20');
  await page.locator('#worknote-from').fill('2026-09-20');
  await page.locator('#worknote-to').fill('2026-09-22');
  await page.locator('#worknote-return').fill('2026-09-23');
  await page.getByLabel('Anything else to include (optional)').fill(reason);
  await page.getByLabel('Restrictions or accommodations (optional)').fill('No ladders.');
  await page.getByRole('button', { name: 'Write the note', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Save to chart' }).click();
  await expect(page.getByText('Exact text saved to chart')).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByText(listName(patient), { exact: true }).first().click();
  await page.getByRole('tab', { name: 'Saved letters' }).click();
  const history = page.getByRole('region', { name: 'Saved letters' });
  const absence = /Excused September 20, 2026 to September 22, 2026/;
  const back = /Return September 23, 2026/;
  const draft = history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: absence });
  const copy = history.getByRole('heading', { name: 'Saved copies' }).locator('..').getByRole('button', { name: absence });
  await expect(draft).toBeVisible({ timeout: 15_000 });
  await expect(draft).toContainText('To Northwind Logistics');
  await expect(draft).toContainText('For school');
  await expect(draft).toContainText(back);
  await expect(draft).not.toContainText(reason);
  await expect(draft).not.toContainText('No ladders');
  await expect(copy).toBeVisible();
  await expect(copy).toContainText('To Northwind Logistics');
  await expect(copy).toContainText('For school');
  await expect(copy).toContainText(back);
  await expect(copy).not.toContainText(reason);
  await expect(copy).not.toContainText('No ladders');

  const search = async (from: string, to: string) => {
    await history.getByLabel('From date').fill(from);
    await history.getByLabel('To date').fill(to);
    await history.getByRole('button', { name: 'Search letters' }).click();
  };
  await search('2026-09-21', '2026-09-21');
  await expect(draft).toBeVisible();
  await expect(copy).toBeVisible();
  await expect(draft).not.toContainText(reason);
  await search('2026-09-23', '2026-09-23');
  await expect(draft).toBeVisible();
  await expect(copy).toBeVisible();
  await search('2026-08-15', '2026-08-15');
  await expect(history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: /Resume draft/ })).toHaveCount(0);
  await expect(history.getByRole('heading', { name: 'Saved copies' }).locator('..').getByRole('button')).toHaveCount(0);
});
