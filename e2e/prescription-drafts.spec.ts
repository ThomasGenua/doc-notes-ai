import { test, expect, PATIENTS, listName, openApp } from './fixtures';

/**
 * A signed note's plan offers its prescriptions, word for word, to copy into
 * the clinic's prescribing system.
 *
 * Drafted in the browser from the signed text: nothing is sent or saved, a
 * drug the plan stops is not drafted, and what a prescription needs that the
 * plan leaves out is named rather than filled in.
 */
test('the signed plan lists its prescriptions and copies one exactly', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  const complaint = `Prescriptions ${Math.random().toString(36).slice(2, 9)}`;
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);

  await openApp(page);
  await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
  await page.getByRole('button', { name: 'New Note' }).first().click();
  await page.locator('#note-patient').click();
  await page.getByRole('option', { name: listName(PATIENTS.alice[0]) }).click();
  await page.locator('#chiefComplaint').fill(complaint);
  await page.locator('#notes').fill([
    'Cough for five days. Takes amlodipine 5 mg daily.',
    'Plan:',
    'Start amoxicillin 500 mg PO TID x 7 days, dispense 21, no refills',
    'Stop amlodipine 5 mg',
    'Start ramipril 2.5 mg daily',
  ].join('\n'));
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });

  // Nothing is drafted from a note that can still change.
  await page.getByText(complaint).first().click();
  await expect(page.getByRole('button', { name: 'Sign and lock', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('prescription-drafts')).toHaveCount(0);

  await page.getByRole('button', { name: 'Sign and lock', exact: true }).click();
  const signDialog = page.getByRole('dialog');
  await signDialog.getByRole('checkbox').check();
  await signDialog.getByRole('button', { name: 'Sign and lock', exact: true }).click();
  await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });

  const card = page.getByTestId('prescription-drafts');
  await expect(card.getByRole('heading', { name: 'Prescriptions in the plan' })).toBeVisible({ timeout: 15_000 });
  const amoxicillin = 'amoxicillin 500 mg — PO TID — for 7 days — Dispense: 21 — Refills: 0';
  await expect(card.getByText(amoxicillin, { exact: true })).toBeVisible();
  await expect(card.getByText('ramipril 2.5 mg — daily', { exact: true })).toBeVisible();
  await expect(card.getByText('Not stated in the plan: quantity or duration, refills')).toBeVisible();
  // Stopped, and already taken: neither is a prescription.
  await expect(card.getByText(/amlodipine/)).toHaveCount(0);

  await card.getByRole('button', { name: 'Copy', exact: true }).first().click();
  await expect(page.getByText('Prescription copied', { exact: true })).toBeVisible({ timeout: 15_000 });
  const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
  if (copied !== null) expect(copied).toBe(amoxicillin);
  await expect(card.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
});
