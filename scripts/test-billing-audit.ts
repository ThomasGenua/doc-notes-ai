import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { auditExample } from '../src/lib/ontarioAudit';
const { values } = parseArgs({ options: { file: { type: 'string' } } });
if (!values.file) throw Error('Choose --file');
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM_PATH });
try {
  const context = await browser.newContext({
    offline: true,
    acceptDownloads: true,
    viewport: { width: 1140, height: 800 },
  });
  const page = await context.newPage();
  const accessible = async () => {
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  };
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (!/^(file|blob|data):/.test(r.url())) errors.push('outbound request');
  });
  await page.setContent(await readFile(values.file, 'utf8'));
  const click = async (name: string) =>
    page.getByRole('button', { name, exact: true }).click({ timeout: 12000 });
  const end = page.getByLabel('Through', { exact: true });
  await end.fill('2026-03-31');
  await click('Try synthetic data');
  await expect(page.locator('.ha-tiles')).toContainText('75.00');
  await page
    .getByText(/V-0002\/1/)
    .first()
    .click();
  await page.getByLabel('Supporting reference').first().fill('private-reference');
  await page.getByLabel('Reason for review').first().fill('private-reason');
  await accessible();
  const draft = page.waitForEvent('download');
  await click('Download confidential draft');
  const text = await readFile(await (await draft).path(), 'utf8');
  expect(text).toContain('private-reference');
  expect(text).toContain('SYNTHETIC');
  expect(text).not.toContain('M-01AB');
  const summary = page.waitForEvent('download');
  await click('Export summary CSV');
  const csv = await readFile(await (await summary).path(), 'utf8');
  expect(csv).toContain('synthetic,2026-01-01');
  expect(csv).not.toMatch(/private-|V-0002|M-01AB|X100A/);
  await page.setViewportSize({ width: 375, height: 748 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await click('Clear');
  await expect(page.locator('.ha-tiles')).toHaveCount(0);
  const sample = auditExample('2026-03-31');
  const file = page.locator('input[type=file]').first();
  const upload = async (data: string) =>
    file.setInputFiles({ name: 'sample.csv', mimeType: 'text/csv', buffer: Buffer.from(data) });
  await upload(sample.services.replace('X100A', 'INVALID'));
  await click('Run local audit');
  await expect(page.getByRole('alert')).toBeVisible();
  await upload(sample.services);
  await click('Run local audit');
  await expect(page.locator('.ha-tiles')).toContainText('75.00');
  await page.getByText(/Compare remittances/).click();
  const payment = sample.services
    .replaceAll('\r', '')
    .split('\n')
    .find((s) => s.startsWith('V-0002,') && s.includes('X100A'))!
    .replace('FFS,1,1', 'FFS,1,2')
    .replace('adjusted,3500,AD', 'paid,4000,');
  await page.getByLabel('Later service export').setInputFiles({
    name: 'later.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(sample.services.split('\n')[0] + '\n' + payment),
  });
  await expect(page.getByText(/Matched 1 \/ 3/)).toContainText('5.00');
  await click('Clear');
  await page.getByText('Map a clinic export').first().click();
  await page
    .getByLabel('CSV / TSV')
    .first()
    .setInputFiles({
      name: 'office.tsv',
      mimeType: 'text/plain',
      buffer: Buffer.from(
        sample.services.replace('visit,member', 'encounter,membercode').replaceAll(',', '\t'),
      ),
    });
  await page.getByLabel('Amounts').selectOption('cents');
  await accessible();
  await click('Use mapped services');
  await click('Run local audit');
  await expect(page.locator('.ha-tiles')).toContainText('75.00');
  await end.fill('2026-04-01');
  await expect(page.locator('.ha-tiles')).toHaveCount(0);
  await page.getByLabel('Language').selectOption('fr');
  await expect(page.getByText('Vérification de la facturation sur 90 jours')).toBeVisible();
  await click('Essayer des données fictives');
  await expect(page.locator('.ha-tiles')).toContainText('75.00');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await accessible();
  expect(errors).toEqual([]);
  console.log('Offline audit, case privacy, mobile layout, file import, resets and local export passed.');
} finally {
  await browser.close();
}
