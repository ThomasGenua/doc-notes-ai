// Exercise the actual single-file artifact. This never starts an API, opens a chart or goes online.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { summarizeBillingPilot } from '../server/src/release/billing-pilot';
import type { PilotSheet } from '../src/hype/model';

const { values } = parseArgs({ options: { file: { type: 'string' } } });
if (!values.file) throw Error('Specify --file with the generated HTML file');
const html = await readFile(values.file, 'utf8');
assert.ok(
  !/BEGIN (?:PUBLIC|PRIVATE) KEY|eyJ[A-Za-z0-9_-]+\.eyJ|"0000000000"|healthNumber|requestHash/.test(html),
  'Unexpected request or signing material in demo',
);
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM_PATH });
try {
  const context = await browser.newContext({
    offline: true,
    viewport: { width: 1280, height: 768 },
    acceptDownloads: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors: string[] = [];
  context.on('request', (r) => {
    if (!r.url().startsWith('data:') && !r.url().startsWith('blob:'))
      errors.push('External resource attempted');
  });
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 120)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 120));
  });
  await page.setContent(html);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const click = (name: string) => button(name).click();
  const layout = async () =>
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  const audit = async () => {
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    assert.deepEqual(
      violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      [],
    );
  };
  await expect(page.getByRole('heading', { name: 'From visit to payment' })).toBeVisible();
  await layout();
  await audit();
  await button('Play recording').focus();
  await page.keyboard.press('Space');
  await expect(button('Pause recording')).toBeVisible();
  await click('Pause recording');
  await page.getByRole('button', { name: /^Play source quote at/ }).click();
  await page.waitForFunction(
    () => document.querySelector('audio')!.currentTime > 1 && !document.querySelector('audio')!.paused,
  );
  await expect(page.locator('.turn[aria-current=true]')).toContainText('three weeks');
  await click('Pause recording');
  const scenarios = [
    ['Apply corrected report', '$50.00', '$62.00', '+$12.00'],
    ['Approve linked replacement', '$0.00', '$62.00', '+$62.00'],
    ['Apply reduced payment', '$62.00', '$50.00', '-$12.00'],
    ['Replay first receipt', '$50.00', '$50.00', '$0.00'],
  ];
  for (const [i, [action, first, final, change]] of scenarios.entries()) {
    if (i === 2) await page.setViewportSize({ width: 320, height: 700 });
    if (i === 3) await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByLabel('Scenario', { exact: true })).toHaveValue(String(i));
    await layout();
    await expect(button('Sign sample note')).toBeDisabled();
    if (i === 2) {
      await click('Show transcript');
      await expect(page.locator('.turn')).toHaveCount(6);
      await click('Hide transcript');
    }
    await click('Use three weeks');
    if (!i) {
      await click('Undo correction');
      await expect(button('Sign sample note')).toBeDisabled();
      await click('Use three weeks');
    }
    await click('Sign sample note');
    await expect(button('Approve test request')).toBeDisabled();
    await page.getByRole('checkbox').first().check();
    await expect(button('Approve test request')).toBeDisabled();
    await page.getByRole('checkbox').last().check();
    await expect(page.locator('.total')).toContainText('$62.00');
    await layout();
    if (!i) await audit();
    await click('Approve test request');
    await expect(page.locator('.amounts b')).toHaveText(['$62.00', first, first]);
    await layout();
    await click(action);
    if (i === 3) {
      await expect(page.locator('.amounts b')).toHaveText(['$62.00', first, first]);
      await click('Test conflicting receipt');
      await expect(page.locator('.history')).toContainText('Conflicting revision refused');
    }
    await expect(page.locator('.history li:not(.ignored)')).toHaveCount(i === 3 ? 1 : 2);
    await expect(page.locator('.amounts b')).toHaveText(['$62.00', first, final]);
    await expect(page.locator('.balance strong')).toHaveText(change);
    await layout();
    if (!i) await audit();
    if (i < 3) await click('Next case');
  }
  await click('Open worksheet');
  const comparison = page.locator('.worksheet .amounts b');
  await expect(comparison).toHaveText(['0 / 4', '—', '—', '—']);
  await layout();
  await audit();
  const select = page.getByRole('dialog').getByRole('combobox');
  for (const [index, arm] of ['Usual workflow', 'Proposed handoff'].entries()) {
    await click(`${arm} Not run for Partial payment`);
    await select.selectOption('OBSERVED');
    await layout();
    if (!index) await audit();
    const inputs = page.getByRole('textbox');
    for (const [j, n] of [index ? 20 : 35, 12, index ? 0 : 5, 5000, 6200, 2].entries())
      await inputs.nth(j).fill(String(n));
    await click('Save observation');
  }
  await expect(comparison).toHaveText(['1 / 4', '+15 s', '0 s', '+5']);
  if (await button('Export worksheet').isEnabled()) {
    const pending = page.waitForEvent('download');
    await click('Export worksheet');
    const exportFile = await pending;
    const text = await readFile(await exportFile.path(), 'utf8');
    assert.doesNotMatch(text, /Michael|Chen|X901A|TEST-/);
    const saved: PilotSheet = JSON.parse(text);
    assert.equal(saved.environment, 'LOCAL_REHEARSAL');
    assert.deepEqual(summarizeBillingPilot(saved, saved.revision).usualMinusHandoff, {
      entrySeconds: 15,
      reconciliationSeconds: 0,
      retypedFields: 5,
    });
    await exportFile.delete();
    console.log('Verified worksheet export with the server scorer.');
  } else {
    await expect(page.getByText(/working copy cannot export/i)).toBeVisible();
  }
  await click('Usual workflow Not run for Full rejection');
  await select.selectOption('WRONG_VISIT');
  await click('Save observation');
  await expect(page.getByRole('alert')).toContainText('Stop and investigate');
  await expect(comparison).toHaveCount(0);
  await click('Walkthrough');
  await click('Restart this case');
  await expect(button('Sign sample note')).toBeDisabled();
  await page.getByLabel('Scenario', { exact: true }).selectOption('0');
  await expect(page.locator('.balance strong')).toHaveText('+$12.00');
  assert.deepEqual(errors, []);
  console.log(
    'Passed all four scenarios, audio, responsive layout, accessibility scans, safety stop and network isolation.',
  );
} finally {
  await browser.close();
}
