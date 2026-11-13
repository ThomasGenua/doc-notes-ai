import { test, expect, type Page } from '@playwright/test';
import { uiMessage } from '../src/lib/uiMessages';

async function captureLanding(page: Page, name: string) {
  // A full-page screenshot does not itself trigger below-fold lazy images.
  const illustration = page.locator('#features img');
  await illustration.scrollIntoViewIfNeeded();
  await expect.poll(() => illustration.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: `test-results/${name}.png`, fullPage: true });
}

test('landing sample visit completes without auth, AI, clinical requests or a real export', async ({ page }) => {
  await page.goto('/');
  const hero = page.getByRole('region', { name: /Less documentation/ });
  await expect(hero.getByText(/No signup or microphone needed/)).toBeVisible();
  await expect(hero.getByRole('link').first()).toHaveText('Try a sample visit');
  await captureLanding(page, 'landing-desktop');
  const clinicalRequests: string[] = [];
  const errors: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.port === '8080' || /\/(ClinicalProviders|ScribeAppGate)-/.test(url.pathname)) clinicalRequests.push(request.url());
  });
  page.on('websocket', socket => clinicalRequests.push(socket.url()));
  page.on('pageerror', error => errors.push(error.message));
  await hero.getByRole('link', { name: 'Try a sample visit' }).click();
  await expect(page).toHaveURL(/\/practice$/);
  await expect(page).toHaveTitle('Sample visit — GPTDoc');
  await expect(page.getByText(/No recording, AI calls, notifications/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to homepage' })).toHaveAttribute('href', '/');
  for (const checkbox of await page.getByRole('checkbox').all()) await checkbox.check();
  await page.getByRole('button', { name: 'Load sample transcript and draft', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Continue to signing review', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Review correction diff', exact: true }).click();
  await page.getByRole('button', { name: 'Accept practice correction', exact: true }).click();
  await page.getByRole('button', { name: 'Continue to signing review', exact: true }).click();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Simulate signing — practice only', exact: true }).click();
  await page.getByRole('button', { name: 'Preview practice export', exact: true }).click();
  await page.getByRole('button', { name: 'Simulate copy/export', exact: true }).click();
  await expect(page.getByText('Export simulated. Still not confirmed in the EMR.', { exact: true })).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Simulate EMR filing confirmation', exact: true }).click();
  await expect(page.getByText('Practice complete', { exact: true })).toBeVisible();
  expect(clinicalRequests).toEqual([]);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('demo_mode'))).toBeNull();
  await page.getByRole('link', { name: 'Back to homepage' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Less documentation.');
});

for (const language of ['en', 'fr'] as const) {
  test(`${language} mobile landing opens the isolated sample visit in the chosen language`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(lang => localStorage.setItem('gptdoc-lang', lang), language);
    await page.goto('/');
    const hero = page.getByRole('region', { name: language === 'fr' ? /Moins de documentation/ : /Less documentation/ });
    const cta = hero.getByRole('link').first();
    await expect(cta).toHaveAttribute('href', '/practice');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await captureLanding(page, `landing-${language}-mobile`);
    await cta.click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(uiMessage(language, 'Confirm the fictional patient'));
    await expect(page).toHaveTitle(`${uiMessage(language, 'Sample visit')} — GPTDoc`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('pricing is directly reachable and marketing content is present without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Less documentation.');
  await expect(page.locator('a[href="/practice"]').first()).toHaveText('Try a sample visit');
  await page.goto('/pricing');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pricing');
  await expect(page.getByText('CAD $50/month or $500/year', { exact: true })).toBeVisible();
  await context.close();
});

for (const path of ['/', '/faq']) {
  test(`${path} FAQ answers stay in the DOM but collapse visually`, async ({ page }) => {
    await page.goto(path);
    const question = page.getByRole('button', { name: path === '/' ? 'What is GPTDoc?' : 'Who is GPTDoc for?', exact: true });
    // Radix only sets aria-controls while open. Resolve the same item's panel
    // structurally so this also survives replacement of the prerendered DOM.
    const answer = question.locator('xpath=../..').locator('[role="region"]');
    await expect(answer).toHaveCount(1);
    await expect(answer).toContainText(/Ontario/);
    await expect(answer).toBeHidden();
    await question.click();
    await expect(question).toHaveAttribute('aria-expanded', 'true');
    await expect(answer).toBeVisible();
    await question.click();
    await expect(question).toHaveAttribute('aria-expanded', 'false');
    await expect(answer).toBeHidden();
  });
}
