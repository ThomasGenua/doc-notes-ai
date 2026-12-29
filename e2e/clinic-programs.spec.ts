import { randomUUID } from 'node:crypto';
import { test, expect, signInAs, FRONT_DESK_ACCOUNTS } from './fixtures';

test('a clinic owner previews a recall, queues one review and checks tomorrow without sending', async ({
  page,
}) => {
  await signInAs(page, FRONT_DESK_ACCOUNTS.clinician);
  const inbox = page.getByRole('button', { name: 'Clinical safety inbox' });
  await inbox.click();
  const safety = page.locator('section').filter({ has: inbox }).last();
  await expect(safety.getByRole('checkbox', { name: 'Overdue only' })).toBeVisible();
  await expect(safety.getByText(/Checked at/)).toBeVisible();
  await inbox.click();
  await page.getByRole('button', { name: 'Review clinic outcomes' }).click();
  await expect(
    page.getByText('Last 30 days', { exact: false }).filter({ hasText: FRONT_DESK_ACCOUNTS.practice }),
  ).toBeVisible();
  await page.getByText('My last two complete weeks', { exact: true }).click();
  await expect(page.getByRole('columnheader', { name: 'Week ending' })).toBeVisible();
  await expect(page.getByRole('rowheader', { name: 'Signed without billing decision' })).toBeVisible();
  await page.getByRole('button', { name: 'Review billing', exact: true }).click();
  await expect(page.getByLabel(/Share my named billing/)).not.toBeChecked();
  await expect(page.getByRole('columnheader', { name: 'Open audit cases' })).toBeVisible();
  await page.getByText('Preventive recalls and office workflows', { exact: true }).click();
  await page.getByRole('button', { name: 'Load clinic protocols' }).click();
  await page.getByText('Approve a new clinic protocol', { exact: true }).click();
  const name = 'Synthetic monitoring ' + randomUUID().slice(0, 8);
  const form = page.locator('form').filter({ hasText: 'Clinic approval reference' });
  await form.getByLabel('Protocol name').fill(name);
  await form.getByLabel('Exact test, vaccine or form name').fill(name);
  await form.getByLabel('Minimum age').fill('18');
  await form.getByLabel('Maximum age').fill('85');
  await form.getByLabel('Interval in days').fill('365');
  await form.getByLabel('Include charts with no matching record').check();
  await form.getByLabel('Days until review is due').fill('4');
  await form.getByLabel('Clinic approval reference').fill('Synthetic browser protocol');
  await form.getByLabel('Draft wording').fill('Please review the chart before scheduling.');
  await form.getByLabel('I approve this protocol').check();
  await form.getByRole('button', { name: 'Approve protocol' }).click();
  await page.getByRole('button', { name: 'Preview matching charts' }).click();
  await page.getByRole('checkbox', { name: /Marisol Ortega/ }).check();
  const add = page.getByRole('button', { name: /Create review tasks/ });
  await expect(add).toBeDisabled();
  await page.getByLabel('I reviewed the selected charts').check();
  await add.click();
  await expect(page.getByText('Drafts added to Tasks for review · 1. Nothing was sent.')).toBeVisible();
  await page.getByRole('button', { name: 'Preview matching charts' }).click();
  await expect(page.getByText('No matching items', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Retire protocol' }).click();
  await page.getByRole('button', { name: 'Confirm retirement' }).click();
  await expect(page.getByRole('button', { name: 'Preview matching charts' })).toHaveCount(0);
  await page.getByRole('button', { name: 'End of Day', exact: true }).first().click();
  const billing = page
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: 'Visit billing and reconciliation' }) })
    .last();
  await billing.locator('summary').first().click();
  await billing.getByRole('button', { name: 'Check tomorrow’s appointments' }).click();
  await expect(billing.getByText(/Direct validation is unavailable/)).toBeVisible();
  await expect(billing.getByRole('button', { name: 'Validate selected cards' })).toHaveCount(0);
});
