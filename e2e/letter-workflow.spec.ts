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

  const beforeRelease = await apiSession(page);
  const [chartBefore] = await beforeRelease.rows<{ id: string }>(
    `patients?select=id&last_name=eq.${MARGARET.last}&first_name=eq.${MARGARET.first}`,
  );
  const referralsBefore = await beforeRelease.rows<{ id: string; sent_at: string | null }>(
    `referrals?select=id,sent_at&patient_id=eq.${chartBefore!.id}&order=id.asc`,
  );

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
  await page.context().addInitScript(() => { window.print = () => undefined; });
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByText('Letter copied', { exact: true })).toBeVisible({ timeout: 15_000 });
  const textDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await textDownload).suggestedFilename()).toMatch(/\.txt$/);
  const popupPromise = page.waitForEvent('popup', { timeout: 8_000 }).catch(() => null);
  await page.getByRole('button', { name: 'Print', exact: true }).click();
  const popup = await popupPromise;
  if (popup) await popup.close().catch(() => undefined);
  else await expect(page.getByText('Print window blocked', { exact: true })).toBeVisible();

  const afterRelease = await apiSession(page);
  const referralsAfter = await afterRelease.rows<{ id: string; sent_at: string | null }>(
    `referrals?select=id,sent_at&patient_id=eq.${chartBefore!.id}&order=id.asc`,
  );
  expect(referralsAfter).toEqual(referralsBefore);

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

  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByText(listName(MARGARET), { exact: true }).first().click();
  await page.getByRole('tab', { name: 'Saved letters' }).click();
  const history = page.getByRole('region', { name: 'Saved letters' });
  await history.getByLabel('Document type').selectOption('referral_letter');
  const listed = page.waitForResponse(response => response.url().includes('/clinical/letters/list') && response.request().method() === 'POST');
  await history.getByRole('button', { name: 'Search letters' }).click();
  await listed;
  const savedCopy = history.getByRole('heading', { name: 'Saved copies' }).locator('..').getByRole('button').first();
  await expect(savedCopy).toContainText('Not sent');
  await expect(savedCopy).not.toContainText('Report reviewed');
  await savedCopy.click();
  const linked = history.getByRole('region', { name: 'Linked referral' });
  await expect(linked.getByText('Not sent')).toBeVisible();
  await linked.getByRole('button', { name: 'Record that the recipient confirmed receipt' }).click();
  await expect(linked.getByText('Recipient confirmed receipt').first()).toBeVisible();
  await expect(savedCopy).toContainText('Recipient confirmed receipt');
  await expect(savedCopy).toContainText('Not sent');
  await linked.getByLabel('Report summary').fill('Synthetic consult arrived.');
  await linked.getByRole('button', { name: 'Record report received' }).click();
  await expect(linked.getByText('Synthetic consult arrived.')).toBeVisible();
  await expect(linked.getByText('Not sent')).toBeVisible();
  await expect(savedCopy).toContainText('Report arrived');
  await expect(savedCopy).not.toContainText('Report reviewed');
  await linked.getByRole('button', { name: 'Review the report' }).click();
  await expect(linked.getByText('Report reviewed').first()).toBeVisible();
  await expect(linked.getByText('Not sent')).toBeVisible();
  await expect(savedCopy).toContainText('Report reviewed');
  await expect(savedCopy).toContainText('Not sent');

  const followed = await api.rows<{ status: string; sent_at: string | null; report_received_at: string | null; acknowledged_at: string | null; recipient_confirmed_at: string | null; provider_confirmed_at: string | null }>(
    `referrals?select=status,sent_at,report_received_at,acknowledged_at,recipient_confirmed_at,provider_confirmed_at&patient_id=eq.${patient!.id}&order=created_at.desc&limit=1`,
  );
  expect(followed[0]?.sent_at).toBeNull();
  expect(followed[0]?.provider_confirmed_at).toBeNull();
  expect(followed[0]?.recipient_confirmed_at).toBeTruthy();
  expect(followed[0]?.report_received_at).toBeTruthy();
  expect(followed[0]?.acknowledged_at).toBeTruthy();
  expect(followed[0]?.status).toBe('completed');
  if (process.env.E2E_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/linked-referral-reviewed.png`, fullPage: true });
});
