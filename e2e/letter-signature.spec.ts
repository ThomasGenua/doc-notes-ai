import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { test, expect, PATIENTS, listName, openApp, openTool } from './fixtures';

/**
 * The signature on a saved letter is an image the clinician chose to place.
 * The PDF says so, and it is not a verified digital signature.
 */
const MARGARET = PATIENTS.alice[0];
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('an applied signature stays on the saved letter and is labeled as an image', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  writeFileSync('/tmp/gptdoc-signature.png', PNG);
  await openApp(page);
  await openTool(page, 'Referral Letters');
  await page.getByLabel('Select Patient').click();
  await page.getByRole('option', { name: listName(MARGARET) }).click();
  await page.getByLabel('Refer to specialty *').click();
  await page.getByRole('option', { name: 'Cardiology' }).click();
  await page.getByLabel('Reason for referral *').fill('Synthetic signature check.');
  await page.getByRole('button', { name: 'Write the letter' }).click();
  await expect(page.getByLabel('Letter text')).toHaveValue(/Margaret Adeyemi/);

  await page.getByRole('button', { name: 'Clinic letterhead' }).click();
  await page.getByRole('dialog').locator('input[type="file"]').first().setInputFiles('/tmp/gptdoc-signature.png');
  await expect(page.getByRole('dialog').getByRole('status')).toHaveText('Letterhead saved');
  await page.keyboard.press('Escape');

  await page.getByRole('checkbox', { name: /Apply signature image/ }).check();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click();
  const download = await downloading;
  const file = await download.path();
  const text = execFileSync('pdftotext', ['-layout', file!, '-'], { encoding: 'utf8' });
  expect(text).toContain('Signature image applied by the clinician. This is not a verified digital signature.');
  expect(text).toContain('Margaret Adeyemi');
  expect(text).not.toContain('DRAFT — NOT A SAVED CHART COPY');
});
