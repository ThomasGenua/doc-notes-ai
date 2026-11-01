import { test, expect, listName, openApp, openTool } from './fixtures';

/**
 * A visit packet names a saved letter it cannot include, before download.
 * The letter is real: the clinician wrote it, and a character the font cannot
 * draw is why that one letter is left out. The plain letter is included.
 */
test('a packet names the letter it cannot draw before the download', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const patient = { first: 'Packet', last: `CASE-${Date.now()}` };
  const complaint = `Packet note ${patient.last}`;

  await openApp(page);
  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add Patient', exact: true }).first().click();
  await page.locator('#firstName').fill(patient.first);
  await page.locator('#lastName').fill(patient.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(patient)).first()).toBeVisible();

  await openTool(page, 'Referral Letters');
  await page.getByLabel('Select Patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await page.getByLabel('Refer to specialty *').click();
  await page.getByRole('option', { name: 'Cardiology', exact: true }).click();
  await page.getByLabel('Reason for referral *').fill('Synthetic packet letter.');
  await page.getByRole('button', { name: 'Write the letter' }).click();
  const letter = page.getByLabel('Letter text');
  await expect(letter).toHaveValue(new RegExp(patient.last));
  await letter.fill(`${await letter.inputValue()}\n\u{1F600}`);
  await page.getByRole('button', { name: 'Save to chart' }).click();
  await expect(page.getByText('Exact text saved to chart', { exact: true })).toBeVisible({ timeout: 15_000 });

  await page.getByLabel('Refer to specialty *').click();
  await page.getByRole('option', { name: 'Dermatology', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Write the letter again' }).click();
  await expect(letter).toHaveValue(/Dermatology|dermatology/i);
  await page.getByRole('button', { name: 'Save to chart' }).click();
  await expect(page.getByText('Exact text saved to chart', { exact: true })).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
  await page.getByRole('button', { name: 'New Note' }).first().click();
  await page.locator('#note-patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await page.locator('#chiefComplaint').fill(complaint);
  await page.locator('#notes').fill('Subjective:\nPacket visit.\n\nPlan:\nNo change.');
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
  await page.getByRole('button').filter({ hasText: complaint }).first().click();
  await page.getByRole('button', { name: 'Visit packet' }).click();

  const cardiology = page.getByRole('checkbox', { name: /to Cardiology/ });
  const dermatology = page.getByRole('checkbox', { name: /to Dermatology/ });
  await expect(cardiology).toBeVisible({ timeout: 15_000 });
  await expect(dermatology).toBeVisible();
  await cardiology.check();
  await dermatology.check();
  await page.getByRole('button', { name: 'Build packet' }).click();

  const leftOut = page.getByRole('list', { name: 'Not included' });
  await expect(leftOut).toBeVisible({ timeout: 20_000 });
  await expect(leftOut).toContainText('to Cardiology');
  await expect(leftOut).toContainText('cannot render a character');
  await expect(leftOut).not.toContainText('to Dermatology');
  await expect(page.getByText('These were left out. The packet has not been downloaded.')).toBeVisible();
  await expect(page.getByText(/Included/).locator('xpath=..')).toContainText('to Dermatology');

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Download packet/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^visit-packet-.*\.zip$/);
});
