import { test, expect, openApp, listName, openTool } from './fixtures';

/**
 * An unsaved work-note draft shows the seen-on day the clinician is using.
 * The draft list does not include the letter text.
 */
test('a work note draft shows its seen-on day and not the letter text', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const patient = { first: 'Draft', last: `DAY-${Date.now()}` };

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
  await expect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByText(listName(patient), { exact: true }).first().click();
  await page.getByRole('tab', { name: 'Saved letters' }).click();
  const history = page.getByRole('region', { name: 'Saved letters' });
  const draft = history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: /Seen September 20, 2026/ });
  await expect(draft).toBeVisible({ timeout: 15_000 });
  await expect(draft).toContainText('Resume draft');
  await expect(draft).not.toContainText('Patient asked to include this');

  await history.getByLabel('From date').fill('2026-09-20');
  await history.getByLabel('To date').fill('2026-09-20');
  await history.getByRole('button', { name: 'Search letters' }).click();
  await expect(history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: /Seen September 20, 2026/ })).toBeVisible();

  await history.getByLabel('From date').fill('2026-01-01');
  await history.getByLabel('To date').fill('2026-01-02');
  await history.getByRole('button', { name: 'Search letters' }).click();
  await expect(history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: /Resume draft/ })).toHaveCount(0);

  await history.getByLabel('From date').fill('');
  await history.getByLabel('To date').fill('');
  await history.getByLabel('Document type').selectOption('work_note');
  await history.getByLabel('Search letters').fill(patient.last);
  await history.getByRole('button', { name: 'Search letters' }).click();
  const found = history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: /Resume draft/ });
  await expect(found).toBeVisible();
  await expect(found).not.toContainText('Patient asked to include this');
  await history.getByLabel('Search letters').fill('zzzz-not-a-title');
  await history.getByRole('button', { name: 'Search letters' }).click();
  await expect(history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: /Resume draft/ })).toHaveCount(0);
  await history.getByLabel('Search letters').fill('');
  await history.getByLabel('Document type').selectOption('referral_letter');
  await history.getByRole('button', { name: 'Search letters' }).click();
  await expect(history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: /Resume draft/ })).toHaveCount(0);
});
