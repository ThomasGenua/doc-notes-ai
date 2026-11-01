import type { Page } from '@playwright/test';
import { test, expect, openApp, openTool, listName } from './fixtures';

async function addPatient(page: Page, first: string) {
  const patient = { first, last: `CASE-${Date.now()}` };
  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add Patient', exact: true }).first().click();
  await page.locator('#firstName').fill(patient.first); await page.locator('#lastName').fill(patient.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(patient)).first()).toBeVisible();
  return patient;
}

test('edited work and referral letters survive navigation as exact read-only chart snapshots', async ({ bobPage: page }) => {
  test.setTimeout(120000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  const patient = await addPatient(page, 'Letters');
  const copies: string[] = [];
  for (const kind of ['Work & School Notes', 'Referral Letters']) {
    await openTool(page, kind);
    await page.getByLabel('Select Patient').click();
    await page.getByRole('option', { name: listName(patient) }).click();
    if (kind === 'Work & School Notes') {
      await page.getByRole('checkbox', { name: 'Excuse the patient for a period' }).uncheck();
      await page.getByRole('button', { name: 'Write the note', exact: true }).click();
    } else {
      await page.getByLabel('Refer to specialty *').click();
      await page.getByRole('option', { name: 'Cardiology', exact: true }).click();
      await page.getByLabel('Reason for referral *').fill('Synthetic referral workflow.');
      await page.getByRole('button', { name: 'Write the letter', exact: true }).click();
    }
    const text = `Exact edited ${kind}\n${patient.last}\n私人内容\nLast line.  `;
    copies.push(text);
    await page.getByLabel('Letter text').fill(text);
    if (kind === 'Work & School Notes') {
      await page.route('**/clinical/letters/save', route => route.abort());
      await page.getByRole('button', { name: 'Save to chart' }).click();
      await expect(page.getByRole('alert').first()).toBeVisible();
      await expect(page.getByText('Exact text saved to chart', { exact: true })).toHaveCount(0);
      await page.unroute('**/clinical/letters/save');
    }
    await page.getByRole('button', { name: 'Save to chart' }).click();
    await expect(page.getByText('Exact text saved to chart', { exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByText(listName(patient), { exact: true }).first().click();
  await page.getByRole('tab', { name: 'Saved letters' }).click();
  const history = page.getByRole('region', { name: 'Saved letters' });
  for (const [index, title] of ['Note for Letters', 'Letter for Letters'].entries()) {
    await history.getByRole('button', { name: new RegExp(`^${title}`) }).click();
    await expect(history.getByLabel('Letter text')).toHaveValue(copies[index]);
    await expect(history.getByLabel('Letter text')).toHaveAttribute('readonly', '');
    await expect(history.getByText('Saved snapshot · Read-only')).toBeVisible();
  }
  if (process.env.E2E_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/chart-letter-history.png`, fullPage: true });
});

test('per-problem section edits and reviewed locks survive reloading a saved visit', async ({ alicePage: page }) => {
  test.setTimeout(120000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  const patient = await addPatient(page, 'Problems');
  const openVisit = async () => {
    await page.getByRole('button', { name: 'Consultations', exact: true }).first().click();
    await page.locator('#scribe-patient').click();
    await page.getByRole('option', { name: listName(patient) }).click();
    await expect(page.getByText(/Loading saved visit/)).toHaveCount(0);
  };
  await openVisit();
  await page.getByRole('checkbox', { name: 'Per-problem visit sections' }).check();
  for (const name of ['Cough', 'Blood pressure review']) {
    await page.getByLabel('Problem label').fill(name);
    await page.getByRole('button', { name: 'Add problem', exact: true }).click();
  }
  await expect(page.getByLabel('Note template')).toHaveText('Per-problem visit sections');
  await expect(page.getByLabel('Spoken language')).toBeEnabled();
  await expect(page.getByLabel('Write the note in')).toBeEnabled();
  await page.getByRole('checkbox', { name: /I have obtained/ }).check();
  await page.locator('#transcript').fill(`Synthetic visit with two topics. ${patient.last}. Follow-up discussed.`);
  await page.getByRole('button', { name: /Generate .* Note/ }).click();
  const plan = page.getByLabel('P2 — Blood pressure review — Plan', { exact: true });
  await expect(plan).toBeVisible();
  await plan.fill('Clinician-reviewed plan, with no invented treatment.');
  const lock = page.getByRole('checkbox', { name: 'Lock section: P1 — Cough — Assessment', exact: true });
  await lock.check();
  await expect(page.getByLabel('P1 — Cough — Assessment', { exact: true })).toBeDisabled();
  const original = await page.getByRole('textbox', { name: 'Edit generated note' }).inputValue();
  await expect(page.getByText('Visit workspace: Visit saved on server')).toBeVisible();
  await page.reload(); await expect(page.getByText('Welcome back')).toBeVisible();
  await openVisit();
  await expect(page.getByRole('button', { name: 'Confirm patient and resume here' })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Confirm patient and resume here' }).click();
  await expect(plan).toHaveValue('Clinician-reviewed plan, with no invented treatment.');
  await expect(lock).toBeChecked();
  await expect(page.getByRole('textbox', { name: 'Edit generated note' })).toHaveValue(original);
  if (process.env.E2E_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/problem-visit-sections.png`, fullPage: true });
});
