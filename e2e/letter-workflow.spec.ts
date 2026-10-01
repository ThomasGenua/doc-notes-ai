import { test, expect, PATIENTS, listName, openApp, openTool, apiSession } from './fixtures';

/**
 * The chart-bound path added after the plain-text letter: a draft that
 * survives a reload, a PDF of the saved copy, and a referral that names the
 * patient id and is not marked sent.
 *
 * No fax provider and no real recipient. Margaret is a synthetic seed patient.
 */

const MARGARET = PATIENTS.alice[0];

test('a referral draft resumes, its PDF is the saved copy, and the referral is not sent', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  await openTool(page, 'Referral Letters');
  await page.getByLabel('Select Patient').click();
  await page.getByRole('option', { name: listName(MARGARET) }).click();
  await page.getByLabel('Refer to specialty *').click();
  await page.getByRole('option', { name: 'Cardiology' }).click();
  await page.getByLabel('Reason for referral *').fill('Synthetic exertional tightness.');
  await page.getByRole('button', { name: 'Write the letter' }).click();
  const letter = page.getByLabel('Letter text');
  await expect(letter).toHaveValue(/Margaret Adeyemi/);
  await expect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible({ timeout: 15_000 });

  await page.reload();
  await openTool(page, 'Referral Letters');
  await page.getByLabel('Select Patient').click();
  await page.getByRole('option', { name: listName(MARGARET) }).click();
  await page.getByRole('button', { name: /Resume draft/ }).first().click();
  await expect(page.getByLabel('Letter text')).toHaveValue(/Margaret Adeyemi/, { timeout: 15_000 });

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);

  await page.getByRole('button', { name: 'Start referral from this letter' }).click();
  await expect(page.getByText('Referral recorded on the chart. It has not been sent.')).toBeVisible({ timeout: 15_000 });

  const api = await apiSession(page);
  const [patient] = await api.rows<{ id: string }>(
    `patients?select=id&last_name=eq.${MARGARET.last}&first_name=eq.${MARGARET.first}`,
  );
  const referrals = await api.rows<{ patient_id: string; status: string; sent_at: string | null; chart_letter_id: string | null }>(
    `referrals?select=patient_id,status,sent_at,chart_letter_id&patient_id=eq.${patient!.id}&order=created_at.desc&limit=1`,
  );
  expect(referrals[0]?.patient_id).toBe(patient!.id);
  expect(referrals[0]?.status).toBe('pending');
  expect(referrals[0]?.sent_at).toBeNull();
  expect(referrals[0]?.chart_letter_id).toBeTruthy();
});
