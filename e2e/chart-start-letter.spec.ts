import { test, expect, openApp, listName, PATIENTS } from './fixtures';

/**
 * Saved letters on a chart can start a new referral for that patient.
 * The chart's allergies come across. No note is copied, and nothing is saved
 * or sent.
 */
test('a chart starts a referral for that patient without copying a note', async ({ alicePage: page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const margaret = PATIENTS.alice[0];
  await openApp(page);
  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByText(listName(margaret), { exact: true }).first().click();
  await page.getByRole('tab', { name: 'Saved letters' }).click();
  const letters = page.getByRole('region', { name: 'Saved letters' });
  await expect(letters.getByText(/does not copy a note/)).toBeVisible();
  await letters.getByRole('button', { name: 'Write a referral for this patient' }).click();
  await expect(page.getByRole('heading', { name: 'Referral Letters' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Select Patient')).toContainText('Adeyemi, Margaret');
  await expect(page.getByLabel('Allergies')).toHaveValue('Penicillin', { timeout: 15_000 });
  await expect(page.getByLabel('Reason for referral *')).toHaveValue('');
  await expect(page.getByText(/The plan is not copied/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save to chart' })).toHaveCount(0);
});
