import { test, expect, signInAs, OHIP_ACCOUNTS, API_URL } from './fixtures';

test('Ontario owner checks the clinic, reviews weekly totals and rehearses synthetic HYPE receipts', async ({
  page,
}) => {
  test.setTimeout(120000);
  if (!['127.0.0.1', 'localhost'].includes(new URL(API_URL).hostname))
    throw Error('Requires the synthetic local API.');
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await signInAs(page, OHIP_ACCOUNTS.clinician);
  const open = (title: string) => page.locator('summary').filter({ hasText: title }).first().click();
  const text = (label: string) => page.getByText(label, { exact: true }).first();
  await open('Clinic reviews');
  await open('Documentation quality');
  await expect(
    text('Rates use reviewed drafts only. Wording differences require clinical review.'),
  ).toBeVisible();
  await expect(page.getByRole('combobox', {name: 'Days', exact: true})).toHaveValue('30');
  await open('Evidence updates');
  await expect(
    text('Open protocol alerts and explicit PubMed citations. Review affected content before reuse.'),
  ).toBeVisible();
  await open('Team workload');
  await expect(text('Unacknowledged after 24 hours')).toBeVisible();
  await open('Production readiness');
  await expect(text('Successful restore drill within 30 days')).toBeVisible();
  await expect(text('HYPE live filing is disabled.')).toBeVisible();
  await page.getByRole('button', { name: 'End of Day', exact: true }).first().click();
  await open('Visit billing and reconciliation');
  await open('Weekly OHIP recovery');
  const totals = page.getByRole('region', { name: 'Weekly OHIP recovery', exact: true });
  await expect(totals.locator('tbody tr')).toHaveCount(4);
  const download = page.waitForEvent('download');
  const weekly = page.locator('details').filter({has: totals}).last();
  await weekly.getByRole('button', {name: 'Download CSV', exact: true}).click();
  expect((await download).suggestedFilename()).toMatch(/^ohip-\d{4}-\d{2}-\d{2}\.csv$/);
  await totals.getByRole('button').first().click();
  await expect(page.getByRole('button', { name: 'Review visits', exact: true })).toBeEnabled();
  await open('HYPE setup and reconciliation');
  const run = page.getByRole('button', { name: 'Save and run rehearsal' });
  await expect(run).toBeDisabled();
  await page.getByLabel('I checked the mapping and used no patient data or credentials.').check();
  await run.click();
  await expect(page.getByText(/Synthetic payments.*Passed 4/)).toBeVisible();
  await expect(run).toBeDisabled();
  await open('Synthetic example');
  await expect(page.getByText(/SYNTHETIC-ONLY/).first()).toBeVisible();
  const setup = page.locator('details').filter({ has: run }).last();
  if (process.env.E2E_SCREENSHOT_DIR) {
    await open('Synthetic example');
    await page.setViewportSize({width:1280, height:1900});
    await setup.scrollIntoViewIfNeeded();
    await setup.screenshot({ path: process.env.E2E_SCREENSHOT_DIR + '/hype.png' });
  }
  await page.setViewportSize({ width: 390, height: 850 });
  await expect(run).toBeVisible();
  expect(await setup.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
});
