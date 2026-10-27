import { randomUUID } from 'node:crypto';
import { test, expect, openApp, PATIENTS, listName } from './fixtures';

// Real browser + API + restricted local database; no clinical data or external sends.
test('clinical workspaces save, reload, require review and create explicit tasks', async ({ alicePage: page }) => {
  test.setTimeout(180000);
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByText(listName(PATIENTS.alice[0]), { exact: true }).first().click();
  await page.getByRole('tab', { name: 'Clinical workflows', exact: true }).click();
  for (const label of ['Discharge follow-up','Renewal review','Condition history','Referral preparation']) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await page.getByRole('button', { name: 'New workspace', exact: true }).click();
    const editor = page.getByRole('article', { name: label, exact: true });
    const title = `Synthetic ${label} ${randomUUID()}`;
    await editor.getByLabel('Workspace title', { exact: true }).fill(title);
    await editor.getByLabel('Workspace follow-up date', { exact: true }).fill('2099-12-01');
    await editor.getByLabel('Clinician notes and overall outcome', { exact: true }).fill('Synthetic clinician-entered preparation; no treatment or external action claimed.');
    if (label === 'Renewal review') {
      await editor.getByLabel('Requested medication', { exact: true }).fill('Synthetic medication request');
      await editor.getByLabel('Renewal review decision', { exact: true }).selectOption('clarification');
      await editor.getByLabel('Reason and communication record', { exact: true }).fill('Synthetic request requires clarification; nothing prescribed.');
    }
    if (label === 'Discharge follow-up') {
      await editor.getByRole('button', { name: 'Add review item', exact: true }).click();
      await editor.getByLabel('Documented action or observation', { exact: true }).fill('Synthetic follow-up to verify receipt of the plan.');
      await editor.getByLabel('Responsible person or service', { exact: true }).fill('Ordering clinician');
      await editor.getByLabel('Due date', { exact: true }).fill('2099-01-01');
      await editor.getByLabel('Review decision', { exact: true }).selectOption('accept');
    }
    const save = editor.getByRole('button', { name: 'Save reviewed workspace', exact: true });
    await expect(save).toBeDisabled();
    await editor.getByRole('checkbox', { name: /I verified the patient, source links/ }).check();
    await save.click();
    await expect(editor.getByText('Workspace saved. No prescription, order, referral or message was sent.', { exact: true })).toBeVisible();
    if (label === 'Discharge follow-up') {
      page.once('dialog', dialog => dialog.accept());
      await editor.getByRole('button', { name: 'Create reviewed task', exact: true }).click();
      await expect(editor.getByRole('button', { name: 'Create reviewed task', exact: true })).toHaveCount(0);
    }
    await editor.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(editor.getByLabel('Workspace title', { exact: true })).toHaveValue(title);
    await expect(editor.getByLabel('Workspace follow-up date', { exact: true })).toHaveValue('2099-12-01');
    await editor.getByRole('button', { name: 'Prepare source-linked worksheet', exact: true }).click();
    await expect(editor.getByText('Unapproved worksheet — review before reuse', { exact: true })).toBeVisible();
    await editor.screenshot({ path: `test-results/clinical-completion-${label.split(' ')[0].toLowerCase()}.png` });
  }
  await page.getByRole('button', { name: 'Original PDF forms', exact: true }).click();
  await page.getByText('Canadian forms catalog', { exact: true }).click();
  await page.getByRole('button', { name: 'Browse catalog', exact: true }).click();
  await expect(page.getByRole('link', { name: /T2201.*English/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /4422-84.*Laboratory Requisition/ })).toBeVisible();
  await expect(page.getByText(/Reference only — not qualified for in-app filling/)).toHaveCount(5);
});
