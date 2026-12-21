import { test, expect, openApp, listName, openTool } from './fixtures';

/**
 * A letter draft left open today shows on Finish my day.
 * Opening it does not save or send the letter, and the reason stays off the list.
 */
test('finish my day lists today’s unsaved work note and opening it does not send it', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const patient = { first: 'Unsent', last: `NOTE-${Date.now()}` };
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
  await page.getByRole('checkbox', { name: 'Excuse the patient for a period' }).uncheck();
  await page.getByLabel('Anything else to include (optional)').fill(reason);
  // Acknowledging the form must not acknowledge the letter generated afterwards.
  const saved = page.getByRole('status').filter({ hasText: 'Draft saved' });
  await expect(saved).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Write the note', exact: true }).click();
  await expect(saved).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'End of Day', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Finish my day', level: 1 })).toBeVisible();
  await expect(page.getByText('Opening one does not save or send it.')).toBeVisible();
  const item = page.locator('li').filter({ hasText: patient.last }).filter({ hasText: 'Northwind Logistics' });
  await expect(item).toBeVisible({ timeout: 15_000 });
  await expect(item).toContainText('For school');
  await expect(item).not.toContainText(reason);
  await item.getByRole('button', { name: 'Open draft' }).click();
  await expect(page.getByLabel('Letter text')).toHaveValue(new RegExp(reason), { timeout: 15_000 });
  await expect(page.getByLabel('Addressed to (optional)')).toHaveValue('Northwind Logistics');
  await expect(page.getByText('Referral recorded on the chart')).toHaveCount(0);
});
