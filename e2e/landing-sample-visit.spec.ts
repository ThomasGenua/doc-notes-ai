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
  const hero = page.getByRole('region', { name: /Finish the note/ });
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
  await expect(page.getByText('three months', { exact: true })).toBeVisible();
  await expect(page.getByText('three weeks', { exact: true })).toBeVisible();
  // The assertions above also hold for the prerendered, non-interactive document,
  // so wait for the live checkbox rather than snapshotting whatever exists now.
  const confirmed = page.getByRole('checkbox');
  await expect(confirmed).toBeEnabled();
  await confirmed.check();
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
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Finish the note');
});

for (const language of ['en', 'fr'] as const) {
  test(`${language} mobile landing opens the isolated sample visit in the chosen language`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(lang => localStorage.setItem('gptdoc-lang', lang), language);
    await page.goto('/');
    const hero = page.getByRole('region', { name: language === 'fr' ? /Terminez votre note/ : /Finish the note/ });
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

test('comparing the fictional note by keyboard on a phone still starts a fresh guided review', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'fr'));
  await page.goto('/');
  const card = page.getByRole('figure');
  const correction = card.getByRole('radio', { name: /Correction à vérifier/ });
  await expect(correction).toBeChecked();
  await correction.press('ArrowLeft');
  await expect(card.getByRole('radio', { name: /Brouillon initial/ })).toBeChecked();
  await expect(card.getByRole('status')).toContainText('three months');
  await page.keyboard.press('ArrowRight');
  await expect(card.getByRole('status')).toContainText('three weeks');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await card.getByRole('link', { name: 'Revoir la visite fictive complète' }).click();
  await expect(page).toHaveURL(/\/practice$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(uiMessage('fr', 'Confirm the fictional patient'));
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  await expect(page.getByRole('button', { name: uiMessage('fr', 'Load sample transcript and draft') })).toBeDisabled();
});

test('French sample controls fit a narrow phone through filing confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'fr'));
  const expectFit = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  };
  const advance = async (label: string) => {
    const button = page.getByRole('button', { name: uiMessage('fr', label), exact: true });
    await expect(button).toBeEnabled();
    await expectFit();
    await button.click();
  };
  await page.goto('/');
  const hero = page.getByRole('region', { name: /Terminez votre note/ });
  await expect(hero).toBeVisible();
  await expectFit();
  const tour = page.getByRole('region', { name: 'Visite guidée du produit' });
  await tour.getByRole('button', { name: /Classement dans le DME/ }).click();
  await expect(tour.getByText('Classement confirmé par le clinicien')).toBeVisible();
  expect(await tour.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await hero.getByRole('link', { name: 'Essayer une visite fictive' }).click();
  await page.getByRole('checkbox').check();
  await advance('Load sample transcript and draft');
  await advance('Review correction diff');
  await advance('Accept practice correction');
  await advance('Continue to signing review');
  await page.getByRole('checkbox').check();
  await advance('Simulate signing — practice only');
  await advance('Preview practice export');
  await advance('Simulate copy/export');
  await page.getByRole('checkbox').check();
  await advance('Simulate EMR filing confirmation');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(uiMessage('fr', 'Finish the practice day'));
  await expectFit();
});

test('pricing and the sample each have a direct document before JavaScript, including on refresh', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Finish the note');
  await expect(page.locator('a[href="/practice"]').first()).toHaveText('Try a sample visit');
  for (const route of ['/pricing', '/pricing/', '/practice', '/practice/']) {
    expect((await page.goto(route + '?from=clinic'))?.status()).toBe(200);
    const heading = route.startsWith('/pricing') ? 'Pricing' : 'Confirm the fictional patient';
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    expect((await page.reload())?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    await expect(route.startsWith('/pricing') ? page.getByText(/Current price unavailable/) : page.getByText('three weeks', { exact: true })).toBeVisible();
    if (route.startsWith('/practice')) await expect(page.getByRole('checkbox')).toBeDisabled();
  }
  await context.close();
});

test('public prices follow the checkout offer on direct load and navigation, never yesterday’s copy', async ({ page }) => {
  await page.route('**/billing/offer', route => route.fulfill({ json: {
    signInCountry: 'CA', trialNoteLimit: 2, prices: { pro_monthly: { amount: 57.25, currency: 'cad', interval: 'month' } },
  } }));
  await page.goto('/');
  const hero = page.getByRole('region', { name: /Finish the note/ });
  await hero.getByRole('link', { name: 'CAD $57.25/month' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pricing');
  await expect(page.getByText('CAD $57.25/month', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Office staff' })).toHaveCount(0);
  await page.route('**/billing/offer', route => route.fulfill({ status: 503, body: '' }));
  await page.reload();
  await expect(page.getByText(/Current price unavailable/)).toBeVisible();
  await expect(page.getByText(/CAD \$/)).toHaveCount(0);
});

test('a visitor sees the detected region, can switch markets, and keeps that choice at signup', async ({page})=>{
  await page.route('**/billing/offer',route=>route.fulfill({json:{signInCountry:'US',trialNoteLimit:2,
    prices:{pro_monthly:{amount:49,currency:'cad',interval:'month'}},
    regionalPrices:{US:{pro_monthly:{amount:39,currency:'usd',interval:'month'}},GB:{pro_monthly:{amount:29,currency:'gbp',interval:'month'}}}}}));
  await page.route('**/auth/providers',route=>route.fulfill({json:{google:false,signInCountry:'US'}}));
  await page.goto('/');
  await expect(page.getByRole('link',{name:'USPSTF recommendations'})).toBeVisible();
  await expect(page.getByRole('link',{name:'USD $39/month'})).toBeVisible();
  await page.getByLabel('Featured region').selectOption('GB');
  await expect(page.getByRole('link',{name:'NICE guidance'})).toBeVisible();
  await page.getByRole('link',{name:'GBP £29/month'}).click();
  await expect(page.getByText('GBP £29/month',{exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Featured region')).toHaveValue('GB');
  await page.goto('/auth?mode=signup');
  await expect(page.locator('#country')).toContainText('United Kingdom');
});

for (const [timezoneId, market, reference] of [
  ['America/Toronto', 'Canada', 'Canadian Immunization Guide'],
  ['Europe/London', 'United Kingdom', 'NICE guidance'],
  ['Asia/Tokyo', 'International', 'WHO guidance'],
]) {
  test(`a visitor in ${timezoneId} sees ${market} on first open without a country header`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({baseURL, timezoneId, locale:'en-US'});
    try {
      const page = await context.newPage();
      await page.route('**/billing/offer', route => route.fulfill({json:{prices:{}, trialNoteLimit:2}}));
      await page.goto('/');
      const selector = page.getByLabel('Featured region');
      await expect(selector).toHaveValue('auto');
      await expect(selector.locator('option:checked')).toContainText(market);
      await expect(page.getByRole('link', {name:reference})).toBeVisible();
    } finally {
      await context.close();
    }
  });
}

test('a clinic can reach its estimate on a phone and compare only confirmed seat prices', async ({ page }) => {
  const monthly = (amount: number) => ({ amount, currency: 'cad', interval: 'month' });
  await page.route('**/billing/offer', route => route.fulfill({ json: {
    signInCountry: 'CA', prices: { clinic_monthly: monthly(62.25), clinic_staff_monthly: monthly(34) },
  } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('link', { name: 'Estimate clinic costs' }).click();
  const card = page.locator('#clinic-cost');
  await expect(card.getByRole('heading', { name: 'For your clinic' })).toBeInViewport();
  const total = card.getByRole('status', { name: 'Estimate before tax' });
  await expect(total).toBeInViewport();
  await expect(total).toHaveText('CAD $158.50/month');
  await card.getByLabel('Clinicians').fill('1.5');
  await expect(total).not.toContainText('CAD');
  await card.getByLabel('Clinicians').fill('0');
  await expect(total).toHaveText('CAD $34/month');
  await page.getByLabel('Featured region').selectOption('GB');
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Estimate clinic costs' })).toHaveCount(0);
});

test('French public navigation fits a tablet and can be dismissed by keyboard', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'fr'));
  await page.setViewportSize({ width: 768, height: 800 });
  await page.goto('/pricing');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tarifs');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const menu = page.getByRole('button', { name: 'Menu principal' });
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  const panel = page.locator('#public-menu');
  await expect(panel.getByRole('link', { name: 'Tarifs' })).toHaveAttribute('aria-current', 'page');
  await panel.getByRole('link', { name: 'FAQ' }).focus();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await menu.click();
  await panel.getByRole('link', { name: 'FAQ' }).click();
  await expect(page).toHaveURL(/\/faq$/);
  await expect(panel).toHaveCount(0);
});

for (const path of ['/', '/faq']) {
  test(`${path} FAQ answers stay in the DOM but collapse visually`, async ({ page }) => {
    await page.goto(path);
    const question = page.getByRole('button', { name: path === '/' ? 'What is GPTDoc?' : 'Who is GPTDoc for?', exact: true });
    // Radix only sets aria-controls while open. Resolve the same item's panel
    // structurally so this also survives replacement of the prerendered DOM.
    const answer = question.locator('xpath=../..').locator('[role="region"]');
    await expect(answer).toHaveCount(1);
    await expect(answer).toContainText(/independent clinicians/i);
    await expect(answer).toBeHidden();
    await question.click();
    await expect(question).toHaveAttribute('aria-expanded', 'true');
    await expect(answer).toBeVisible();
    await question.click();
    await expect(question).toHaveAttribute('aria-expanded', 'false');
    await expect(answer).toBeHidden();
  });
}
