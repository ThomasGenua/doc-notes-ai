import { readFile } from 'node:fs/promises';
import type { Download } from '@playwright/test';
import { test, expect, openApp, PATIENTS, listName } from './fixtures';

test('visit preset is customized and saved without fictional example text', async ({ alicePage: page }) => {
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  await page.getByRole('button', { name: 'Consultations', exact: true }).first().click();
  await page.getByRole('button', { name: 'Manage templates', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Visit type', { exact: true }).selectOption('mental-health');
  await dialog.getByLabel('Safety discussion (optional)', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Customize this preset' }).click();
  const name = `Synthetic preset ${Date.now()}`;
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await expect(dialog.getByLabel('Sections', { exact: true })).toHaveValue(/Safety discussion/);
  expect(await dialog.getByLabel('Sections', { exact: true }).inputValue()).not.toContain('Patient reports that work stress');
  await dialog.getByRole('button', { name: 'Create template', exact: true }).click();
  await expect(dialog.getByRole('listitem').getByText(name, { exact: true })).toBeVisible();
});

test('patient export downloads a scoped JSON snapshot and readable summary', async ({ alicePage: page }) => {
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByText(listName(PATIENTS.alice[0]), { exact: true }).first().click();
  const downloads: Download[] = [];
  page.on('download', download => downloads.push(download));
  await page.getByRole('button', { name: 'Export record bundle', exact: true }).click();
  await expect.poll(() => downloads.length).toBe(2);
  const json = downloads.find(download => download.suggestedFilename().endsWith('.json'))!;
  const bundle = JSON.parse(await readFile((await json.path())!, 'utf8'));
  expect(bundle.schema_version).toBe('2.0');
  expect(bundle.patient.first_name).toBe('Margaret');
  expect(bundle.manifest.snapshot).toBe('repeatable-read');
  expect(bundle.manifest.included_tables).toContain('patient_instruction_versions');
  expect(bundle.manifest.counts.notes).toBe(bundle.notes.length);
  const summary = downloads.find(download => download.suggestedFilename().endsWith('.md'))!;
  expect(await readFile((await summary.path())!, 'utf8')).toContain('Not included: Attachment and audio file contents');
});

test('pilot day closeout reads the clinical commitments source successfully', async ({ alicePage: page }) => {
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  await page.getByRole('button', { name: 'End of Day', exact: true }).first().click();
  const panel = page.getByRole('region', { name: 'Clinical commitments' });
  await expect(panel).toBeVisible();
  await expect(panel.getByText('Checking commitments…')).toHaveCount(0);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByLabel('Show commitments')).toBeVisible();
  await page.getByText('Clinical inbox and follow-up', { exact: true }).click();
  await page.getByRole('button', { name: 'Load recent items' }).click();
  await expect(page.getByLabel('Filter by source', { exact: true })).toBeVisible();
});
