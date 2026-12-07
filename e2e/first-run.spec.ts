import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test, expect, API_URL } from './fixtures';
import type { PublicPrices } from '../src/lib/publicPrices';
const { Client } = createRequire(new URL('../server/package.json', import.meta.url))('pg') as {
  Client: new (config: { connectionString: string }) => { connect(): Promise<void>; query(sql: string, args?: unknown[]): Promise<unknown>; end(): Promise<void> };
};

/**
 * A clinician's first time, from the landing page to an empty practice, in the
 * build a visitor receives. Found by walking it as a new account:
 *
 *   - the verification screen, the terms sentence and every message the
 *     sign-up form sent back were English on a French form;
 *   - the verification link stayed in the address bar, so a reload spent the
 *     token again and reported that verification had failed;
 *   - setup printed the region as "CA" and the practice-name help now says to
 *     name the practice to invite colleagues and buy a clinic plan, or leave
 *     it blank to accept an invitation;
 *   - the first dashboard was a row of zeros whose first action, New
 *     Appointment, cannot be booked until a patient exists.
 *
 * Each test signs up its own account, so nothing depends on the seeded
 * clinicians. Registration is limited to five an hour from one address; this
 * spec uses two and the password-reset spec one.
 *
 * A new account has no plan and no card: it has its free notes. Setup ends by
 * saying how many, and the dashboard counts them. A second account is given a
 * plan after setup has loaded, as Stripe's confirmation would leave it, and is
 * not shown the step. Checkout itself is not run here.
 */

const CAPTURE_DIR = path.resolve('e2e/.mail-capture');

async function verificationLink(to: string): Promise<string> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    for (const file of await readdir(CAPTURE_DIR).catch(() => [] as string[])) {
      if (!file.endsWith('.json')) continue;
      const mail = JSON.parse(await readFile(path.join(CAPTURE_DIR, file), 'utf8')) as { to: string; text: string };
      const link = mail.to === to ? mail.text.match(/\/auth\?mode=verify&token=[^\s]+/) : null;
      if (link) return link[0];
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`No verification mail for ${to}`);
}

const PASSWORD = 'FirstRun1pass';

/** What a confirmed checkout leaves behind, written by hand on the admin connection. */
async function activatePlan(email: string): Promise<void> {
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
    throw new Error('Activating a plan needs the synthetic localhost admin connection.');
  }
  const admin = new Client({ connectionString: url });
  await admin.connect();
  try {
    await admin.query(
      `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status, current_period_start, current_period_end)
       SELECT id, 'pro_monthly', 'active', now(), now() + interval '1 month' FROM public.users WHERE email = $1
       ON CONFLICT (user_id) DO UPDATE SET plan_key = 'pro_monthly', status = 'active',
         current_period_start = now(), current_period_end = now() + interval '1 month', updated_at = now()`,
      [email],
    );
  } finally {
    await admin.end();
  }
}

test.describe('a new clinician', () => {
  test.use({ locale: 'en-CA', timezoneId: 'America/Toronto' });

  test('signs up from the landing page, verifies, sets up and is shown the first visit', async ({ page }) => {
    test.setTimeout(90_000);
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const email = `first.run.${stamp}@example.test`;

    await page.goto('/');
    await page.getByRole('link', { name: 'Create your account' }).first().click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('GPTDoc — Clinician Sign-Up');
    await page.locator('#fullName').fill('First Run Clinician');
    await page.locator('#email').fill(email);
    await page.locator('#password').fill(PASSWORD);
    // The checklist is the rules the password is held to, and a symbol is not one.
    await expect(page.getByText('Contains number')).toBeVisible();
    await expect(page.getByText(/special character/i)).toHaveCount(0);
    await page.locator('#terms').click();
    await page.getByRole('button', { name: 'Create Account' }).click();
    await expect(page.getByRole('heading', { name: 'Verify Your Email' })).toBeVisible({ timeout: 20_000 });

    await page.goto(await verificationLink(email));
    await expect(page.getByText('You can now sign in.').first()).toBeVisible({ timeout: 15_000 });
    // The token is spent and gone from the address: a reload does not try it again.
    await expect(page).toHaveURL(/\/auth$/);
    await page.reload();
    await expect(page.getByText('Verification Failed')).toHaveCount(0);

    await page.locator('#email').fill(email);
    await page.locator('#password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Make the scribe yours' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Account region: Canada\./)).toBeVisible();
    // The practice-name help explains what the name is for rather than the old
    // "leave it blank if your clinic will invite you" wording.
    await expect(page.getByText(/Name it if you run the clinic/)).toBeVisible();
    await page.getByRole('checkbox').first().check();
    await page.getByRole('button', { name: 'Save setup', exact: true }).click();

    // Before the workspace: what the account has, and what it costs afterwards.
    await expect(page.getByRole('heading', { name: /^Your first \d+ notes are free$/ })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/No card is needed to start\./)).toBeVisible();
    const offer = await page.request.get(`${API_URL}/billing/offer`);
    expect(offer.ok()).toBe(true);
    const { prices }: { prices: PublicPrices } = await offer.json();
    const afterTrial = page.getByText(/^After that, GPTDoc is /);
    if (prices.pro_monthly) {
      const { amount, currency } = prices.pro_monthly;
      const price = new Intl.NumberFormat('en-CA', {
        style: 'currency', currency, currencyDisplay: 'code', maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
      }).format(amount);
      await expect(afterTrial).toContainText(`${price} a month`);
    } else {
      await expect(afterTrial).toHaveCount(0);
    }
    await page.getByRole('button', { name: 'Start with my free notes' }).click();

    const guide = page.getByTestId('first-visit-guide');
    await expect(guide).toBeVisible({ timeout: 20_000 });
    // The dashboard counts them, and leads to the plans.
    await expect(page.getByText(/^Free notes left: (\d+) of \1\.$/)).toBeVisible();
    await expect(guide).toContainText('Press Start Encounter');
    await guide.getByRole('button', { name: 'Add a patient' }).click();
    await page.getByRole('button', { name: 'Add Patient' }).first().click();
    await page.locator('#firstName').fill('Margaret');
    await page.locator('#lastName').fill(`FirstRun-${stamp.slice(-6)}`);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(`FirstRun-${stamp.slice(-6)}`).first()).toBeVisible({ timeout: 15_000 });

    // With a patient in the practice the guide has done its job.
    await page.getByRole('button', { name: 'Dashboard' }).first().click();
    await expect(page.getByText('Total Patients')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('first-visit-guide')).toHaveCount(0);

    // From the count to the Subscription screen, which shows the trial as one.
    await page.getByRole('button', { name: 'See plans' }).click();
    await expect(page.getByRole('heading', { name: 'Subscription', exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/^Free notes used: 0 of \d+$/)).toBeVisible();
    if (prices.pro_monthly || prices.pro_yearly) {
      await expect(page.getByRole('button', { name: 'Subscribe' })).toBeVisible();
    } else {
      await expect(page.getByText(/Current subscription prices are unavailable/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Subscribe' })).toHaveCount(0);
    }

    // A plan arrives, as Stripe's confirmation would leave it: the count goes.
    await activatePlan(email);
    await page.reload();
    await expect(page.getByText('Total Patients')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Free notes left/)).toHaveCount(0);
  });

  test('who reads French is answered in French, on a phone', async ({ browser }) => {
    test.setTimeout(60_000);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-CA' });
    const page = await context.newPage();
    await page.addInitScript(() => window.localStorage.setItem('gptdoc-lang', 'fr'));
    const email = `premiere.${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;

    await page.goto('/auth?mode=signup');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('GPTDoc — Inscription clinicien');
    await page.locator('#fullName').fill('Première Clinicienne');
    await page.locator('#email').fill(email);
    await page.locator('#password').fill(PASSWORD);
    // Submitted before agreeing: the answer is in French.
    await page.getByRole('button', { name: 'Créer un compte' }).click();
    await expect(page.getByText('Acceptation requise').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'conditions d’utilisation' })).toHaveAttribute('href', '/terms');
    await page.locator('#terms').click();
    await page.getByRole('button', { name: 'Créer un compte' }).click();

    await expect(page.getByRole('heading', { name: 'Vérifiez votre courriel' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Compte créé').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Renvoyer le courriel de vérification' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await context.close();
  });
});
