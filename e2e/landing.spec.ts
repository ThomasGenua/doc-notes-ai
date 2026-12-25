import { test, expect, API_URL } from './fixtures';

/**
 * The public landing page, in the build a visitor receives.
 *
 * What it must not get wrong, each of which it once did:
 *
 *   - the account button said "Request pilot access" and opened a SIGN-IN form,
 *     though sign-up is open and there is nothing to request;
 *   - the preview showed a ranked differential diagnosis, drug-interaction
 *     alerts and a telehealth visit, above a page saying clinical AI is off;
 *   - the footer's Contact link went nowhere;
 *   - on a phone the language switch sat on top of the logo, and in French the
 *     logo touched the first navigation link.
 */

// A feature the pilot does not have, in either language.
const NOT_IN_THE_PILOT =
  /differential|decision support|drug interaction|PGx|HEDIS|care gap|telehealth|video|confidence|diagnos|ICD|différentiel|aide à la décision|interaction médicamenteuse|télésanté|téléconsultation|vidéo|confiance|diagnostic/i;

test.describe('landing page', () => {
  test('the account button opens the sign-up form', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Create your account' }).first().click();
    await expect(page).toHaveURL(/\/auth\?mode=signup/);
    await expect(page.getByText('Create your clinician account')).toBeVisible();
    // The sign-up form, not a sign-in form with a link to it.
    await expect(page.getByLabel(/full name/i)).toBeVisible();
  });

  test('Sign In opens the sign-in form', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Sign In' }).first().click();
    await expect(page).toHaveURL(/\/auth$/);
    await expect(page.getByText('Sign in to your account')).toBeVisible();
  });

  test('the preview tour shows only what the pilot does', async ({ page }) => {
    await page.goto('/');
    const tour = page.getByRole('region', { name: 'Product tour' });
    await expect(tour).toBeVisible();
    const steps = tour.getByRole('button').filter({ hasNotText: /Next/ });
    // The pause control is the first button; the five steps follow it.
    const count = await steps.count();
    expect(count).toBe(6);
    for (let i = 1; i < count; i++) {
      await steps.nth(i).click();
      expect(await tour.innerText()).not.toMatch(NOT_IN_THE_PILOT);
    }
    // It ends on the safeguards it can point at, with nothing it cannot.
    expect(await tour.innerText()).not.toMatch(/SOC 2|HIPAA|GDPR|AES/i);
  });

  test('the tour waits for a visitor who asked for less motion', async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.goto('/');
    const tour = page.getByRole('region', { name: 'Product tour' });
    await expect(tour.getByText(/Step 1 of 5/)).toBeVisible();
    await page.waitForTimeout(5500);
    await expect(tour.getByText(/Step 1 of 5/)).toBeVisible();
    await context.close();
  });

  test('Try the demo opens the real app, marked as a demo, without a free-account promise', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Try the demo' }).first().click();
    await expect(page).toHaveURL(/\/app/);
    const banner = page.getByText(/Demo mode — sample patients and data/);
    await expect(banner).toBeVisible();
    await expect(page.getByText(/Nothing you change is saved\./)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Create account' }).first()).toHaveAttribute('href', '/auth?mode=signup');
    expect(await page.locator('body').innerText()).not.toMatch(/free account|prescriptions, claims/i);
  });

  test('Contact reaches the contact page with a privacy contact and patient-data warning', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Contact us' }).click();
    await expect(page).toHaveURL(/\/contact$/);
    const heading = page.getByRole('heading', { name: 'Contact us', level: 1 });
    await expect(heading).toBeVisible();
    await expect(heading).toBeInViewport();
    await expect(page.getByRole('link', { name: 'privacy@gptdoc.ai' })).toHaveAttribute('href', 'mailto:privacy@gptdoc.ai');
    await expect(page.getByText(/Do not email patient information/)).toBeVisible();
  });

  test('asks no other server for anything, and renders in its own typeface', async ({ page, baseURL }) => {
    // The typeface came from fonts.googleapis.com, which gave Google the address
    // of every visitor. Only this site and the application's own API may be asked.
    const allowed = new Set([new URL(baseURL!).host, new URL(API_URL).host]);
    const elsewhere: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (/^https?:$/.test(url.protocol) && !allowed.has(url.host)) elsewhere.push(request.url());
    });
    await page.goto('/');
    // Not 'networkidle': the app keeps a connection to its API open, so the
    // page may never go quiet. Everything the shell and stylesheets fetch is
    // asked for by the time the load event and the fonts have settled.
    await page.waitForLoadState('load');
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);
    expect(elsewhere).toEqual([]);
    expect(await page.evaluate(async () => {
      await document.fonts.ready;
      return document.fonts.check('16px "DM Sans Variable"');
    })).toBe(true);
  });

  test('the FAQ says where the recording goes', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Where does the recording go/ }).click();
    await expect(page.getByText(/outside Canada/).first()).toBeVisible();
  });

  test('a visitor can search by keyboard, remove a province and clear the directory on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const searches: URL[] = [];
    await page.route('**/public/doctors**', route => {
      searches.push(new URL(route.request().url()));
      return route.fulfill({ json: { doctors: [{
        display_name: 'Dr. Example', city: 'Ottawa', region: 'ON', specialty: 'Family Medicine',
        accepting_new_patients: true, contact_url: 'https://example.test/contact', bio: '',
      }] } });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Main menu' }).click();
    await page.locator('#mobile-menu').getByRole('link', { name: 'Find a doctor' }).click();
    await expect(page.getByTestId('emergency-banner')).toBeVisible();
    const city = page.getByLabel('City', { exact: true });
    const province = page.getByRole('combobox', { name: 'Province / territory' });
    await province.click();
    await page.getByRole('option', { name: 'Ontario', exact: true }).click();
    await city.fill('Ottawa');
    await city.press('Enter');
    await expect(page.getByRole('link', { name: 'Contact Dr. Example' })).toBeVisible();
    expect(searches[0].searchParams.get('region')).toBe('ON');
    await province.click();
    await page.getByRole('option', { name: 'Any province or territory' }).click();
    await expect(page.getByTestId('doctor-results')).toHaveCount(0);
    await city.press('Enter');
    await expect(page.getByTestId('doctor-results')).toBeVisible();
    expect(searches[1].searchParams.has('region')).toBe(false);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(city).toBeFocused();
    await expect(city).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeDisabled();
    expect(searches).toHaveLength(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test('on a phone the logo is not covered by the language switch', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.goto('/');
    const logo = await page.locator('nav a[href="/"]').boundingBox();
    const language = await page.locator('nav select:visible').boundingBox();
    expect(logo && language).toBeTruthy();
    expect(logo!.x + logo!.width).toBeLessThanOrEqual(language!.x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await context.close();
  });

  for (const width of [390, 768, 1024, 1280, 1440, 1536]) {
    test(`in French at ${width}px the navigation neither overlaps nor overflows`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width, height: 800 }, locale: 'fr-CA' });
      const page = await context.newPage();
      await page.addInitScript(() => window.localStorage.setItem('gptdoc-lang', 'fr'));
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Terminez votre note');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const logo = await page.locator('nav a[href="/"]').boundingBox();
      const firstLink = page.locator('nav a[href="#features"]');
      if (await firstLink.isVisible()) {
        // The full bar is showing: the logo must clear the first link.
        const box = await firstLink.boundingBox();
        expect(box!.x - (logo!.x + logo!.width)).toBeGreaterThan(8);
      } else {
        // The menu is showing instead, and it works.
        await page.getByRole('button', { name: 'Menu principal' }).click();
        await expect(page.locator('#mobile-menu').getByRole('link', { name: 'Fonctionnalités' })).toBeVisible();
      }
      if (width === 1536) await page.screenshot({ path: 'test-results/landing-fr-desktop.png' });
      await context.close();
    });
  }
});
