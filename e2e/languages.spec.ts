import { test, expect } from '@playwright/test';
import { UI_LANGUAGES } from '../src/lib/uiLanguage';
import { uiMessage } from '../src/lib/uiMessages';

const apiOrigin = new URL(process.env.VITE_API_URL ?? 'http://localhost:8080').origin;

for (const { code } of UI_LANGUAGES) {
  test(`${code} auth locale preserves form fields across sign-in, signup and password reset`, async ({ page }) => {
    // No real authentication, account creation or mail delivery in this smoke test.
    await page.route(apiOrigin + '/**', route => route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Not signed in"}' }));
    await page.addInitScript(language => localStorage.setItem('gptdoc-lang', language), code);
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto('/auth');
    await expect(page.locator('html')).toHaveAttribute('lang', code);
    await expect(page.getByRole('button', { name: uiMessage(code, 'Sign In'), exact: true })).toBeVisible();
    await page.locator('#email').fill('fictional@example.test');
    await page.getByRole('button', { name: uiMessage(code, 'Sign Up'), exact: true }).click();
    await expect(page.getByLabel(uiMessage(code, 'Full Name'), { exact: true })).toBeVisible();
    await page.getByRole('combobox', { name: uiMessage(code, 'Interface language') }).selectOption('ja');
    await expect(page.locator('#email')).toHaveValue('fictional@example.test');
    await expect(page.getByRole('button', { name: uiMessage('ja', 'Create Account'), exact: true })).toBeVisible();
    await page.getByRole('button', { name: uiMessage('ja', 'Sign In'), exact: true }).click();
    await page.getByRole('button', { name: uiMessage('ja', 'Forgot password?') }).click();
    await expect(page.getByRole('button', { name: uiMessage('ja', 'Send Reset Link'), exact: true })).toBeVisible();
    await expect(page.locator('#email')).toHaveValue('fictional@example.test');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  for (const width of [390, 1280]) {
    test(`${code} practice interface at ${width}px preserves source, state, and isolation`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript(language => {
        if (!localStorage.getItem('gptdoc-lang')) localStorage.setItem('gptdoc-lang', language);
        localStorage.setItem('scribe_preferences_v1', '{"encounterLanguage":"es","noteLanguage":"en"}');
      }, code);
      const clinicalRequests: string[] = [];
      const errors: string[] = [];
      page.on('request', request => {
        if (new URL(request.url()).origin === apiOrigin) clinicalRequests.push(request.url());
      });
      page.on('websocket', socket => clinicalRequests.push(socket.url()));
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('/practice');
      await expect(page.locator('html')).toHaveAttribute('lang', code);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(uiMessage(code, 'Confirm the fictional patient'));
      for (const box of await page.getByRole('checkbox').all()) await box.check();
      await page.getByRole('button', { name: uiMessage(code, 'Load sample transcript and draft'), exact: true }).click();
      const source = page.getByText('About three weeks. Never at rest, only when I push myself.', { exact: true });
      await expect(source).toHaveAttribute('lang', 'en');
      await page.getByRole('button', { name: uiMessage(code, 'Review correction diff'), exact: true }).click();
      await page.getByRole('button', { name: uiMessage(code, 'Accept practice correction'), exact: true }).click();
      await expect(page.getByRole('button', { name: uiMessage(code, 'Continue to signing review'), exact: true })).toBeEnabled();
      // A persisted interface switch must not reset the rehearsal or scribe settings.
      await page.getByRole('combobox').selectOption('ja');
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(uiMessage('ja', 'Compare the draft with its source'));
      await expect(source).toHaveText('About three weeks. Never at rest, only when I push myself.');
      await expect(page.getByRole('button', { name: uiMessage('ja', 'Continue to signing review'), exact: true })).toBeEnabled();
      expect(await page.evaluate(() => localStorage.getItem('scribe_preferences_v1'))).toBe('{"encounterLanguage":"es","noteLanguage":"en"}');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(clinicalRequests).toEqual([]);
      expect(errors).toEqual([]);
      if (code === 'zh-Hans' && width === 390) await page.screenshot({ path: 'test-results/language-mobile.png', fullPage: true });
    });
  }
}
