import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';

/**
 * Shared sign-in, and the fixture data the seed script writes.
 *
 * Kept in step with server/scripts/seed-e2e.ts by hand — duplicating a few
 * strings is cheaper than importing across the frontend/server boundary, and a
 * mismatch fails the very first test rather than doing something subtle.
 */

export const E2E_PASSWORD = 'e2e-Test-Password-9animals';

export const PHYSICIANS = {
  alice: { email: 'e2e.alice@example.test', fullName: 'Alice Okonkwo' },
  bob: { email: 'e2e.bob@example.test', fullName: 'Bob Trevalyan' },
} as const;

export type Who = keyof typeof PHYSICIANS;

export const PATIENTS = {
  alice: [
    // Carries a documented Penicillin allergy — the gate
    // e2e/prescribing-safety.spec.ts exercises.
    { first: 'Margaret', last: 'Adeyemi' },
    // No allergies. The same spec's control case: the gate must stay quiet.
    { first: 'Desmond', last: 'Fairweather' },
  ],
  bob: [{ first: 'Priya', last: 'Ramanathan' }],
} as const;

/**
 * How PatientsListView writes a name: "Last, First".
 *
 * A helper rather than literals in each spec, because the display format is
 * presentation and may reasonably change — and when it does, one function
 * should need editing rather than every assertion that names a patient.
 */
export function listName(p: { first: string; last: string }): string {
  return `${p.last}, ${p.first}`;
}

// Visit text and recording settings can autosave. Give workflows that need
// a clean chart their own patient through the UI.
export async function addPatient(page: Page, first: string) {
  const patient = { first, last: `CASE-${Date.now()}` };
  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add Patient', exact: true }).first().click();
  await page.locator('#firstName').fill(patient.first); await page.locator('#lastName').fill(patient.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(patient)).first()).toBeVisible();
  return patient;
}

/**
 * Accounts the pilot-acceptance specs sign in to for real, in a context of
 * their own. Not in PHYSICIANS on purpose: auth.setup.ts saves a session for
 * everyone listed there, and these specs must not share one — see the seed.
 */
export const ACCEPTANCE_ACCOUNTS = {
  acceptance: { email: 'e2e.acceptance@example.test', fullName: 'Noor Haddad' },
  twoFactor: { email: 'e2e.twofactor@example.test', fullName: 'Tomas Ferreira' },
} as const;

/**
 * The administrator console's accounts, kept in step with the seed: the
 * operator, and a clinician whose licence is waiting to be checked. The spec
 * signs in to both for real, and the seed puts the clinician back each run.
 */
export const CONSOLE_ACCOUNTS = {
  owner: { email: 'e2e.owner@example.test', fullName: 'Olive Marchetti' },
  applicant: { email: 'e2e.applicant@example.test', fullName: 'Kwame Asante', licence: 'CPSO-104729' },
} as const;

export { CALLBACK_ACCOUNTS, FRONT_DESK_ACCOUNTS, OHIP_ACCOUNTS } from '../server/scripts/e2e-clinics';

/** Where auth.setup.ts saves each clinician's session. */
export function STATE_FILE(who: Who): string {
  return `e2e/.auth/${who}.json`;
}

/**
 * A full interactive sign-in.
 *
 * Most specs should NOT call this — they use the alicePage/bobPage fixtures.
 * `/auth/login` is rate limited to 10 attempts per 15 minutes per IP and every
 * spec runs from the same address, so a suite that signs in per test walks into
 * its own security control and the specs at the end of the run fail for a
 * reason unrelated to what they test. Use this only where the login flow itself
 * is what is being exercised.
 */
export async function signIn(page: Page, who: Who): Promise<void> {
  await signInAs(page, PHYSICIANS[who]);
}

/** The same interactive sign-in, for an account outside PHYSICIANS. */
export async function signInAs(page: Page, account: { email: string; fullName: string }): Promise<void> {
  await submitPassword(page, account.email);

  // Waiting for the greeting rather than for a URL: the route can change before
  // the session is usable, and a test that proceeds at that point races the
  // first authenticated query.
  await expect(page.getByText(`Welcome back, Dr. ${account.fullName}`)).toBeVisible({
    timeout: 20_000,
  });
}

/** Email and password, submitted. What comes next is the caller's to assert. */
export async function submitPassword(page: Page, email: string): Promise<void> {
  await page.goto('/auth');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
}

/**
 * One browser context per clinician, per worker.
 *
 * The obvious approach — `test.use({ storageState })` on each spec — does not
 * work here, and the way it fails is worth writing down. The refresh token
 * ROTATES: the first context restored from a saved state spends it and receives
 * a new one, so every later context replays a token the server has already
 * retired and is correctly refused. The first spec to use a given clinician
 * passes and the rest fail on a stale session, which reads exactly like a
 * flaky suite.
 *
 * Reusing one context per clinician keeps the rotation inside that context,
 * where it belongs. Each test still gets a fresh page, so nothing carries over
 * except the session itself.
 */
type ContextFor = (who: Who) => Promise<BrowserContext>;

export const test = base.extend<
  { alicePage: Page; bobPage: Page },
  { signedInContext: ContextFor }
>({
  signedInContext: [
    async ({ browser }, use) => {
      const contexts = new Map<Who, BrowserContext>();

      await use(async (who) => {
        let context = contexts.get(who);
        if (!context) {
          context = await browser.newContext({ storageState: STATE_FILE(who) });
          contexts.set(who, context);
        }
        return context;
      });

      // Playwright replaces a worker after a failed test. Preserve the latest
      // rotated cookie before that replacement restores STATE_FILE, otherwise
      // one real failure causes unrelated tests to replay the original token.
      // workers: 1 is required; these synthetic sessions stay in ignored .auth/.
      for (const [who, context] of contexts) {
        try { await context.storageState({ path: STATE_FILE(who) }); }
        finally { await context.close(); }
      }
    },
    { scope: 'worker' },
  ],

  alicePage: async ({ signedInContext }, use) => {
    const page = await (await signedInContext('alice')).newPage();
    await use(page);
    await page.close();
  },

  bobPage: async ({ signedInContext }, use) => {
    const page = await (await signedInContext('bob')).newPage();
    await use(page);
    await page.close();
  },
});

/**
 * Opens the application.
 *
 * `/app`, not `/` — the root route is the marketing landing page, where a
 * restored session looks exactly like no session at all.
 */
export async function openApp(page: Page): Promise<void> {
  await page.goto('/app');
  await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
}

/**
 * Opens a screen listed under the sidebar's Tools section. Only the pilot's
 * daily screens are listed outright; Tools starts collapsed, and its items are
 * not rendered until it is opened.
 */
export async function openTool(page: Page, name: string): Promise<void> {
  const tools = page.getByRole('button', { name: 'Tools', exact: true }).first();
  if ((await tools.getAttribute('aria-expanded')) !== 'true') await tools.click();
  await page.getByRole('button', { name, exact: true }).first().click();
}

export const API_URL = process.env.VITE_API_URL ?? 'http://localhost:8080';

/**
 * The page's own session, for reading back what a screen wrote.
 *
 * Refreshes through the context's cookie jar, so the rotated refresh token
 * stays with the context that owns it. Reading the row is how a spec proves
 * what was stored rather than what was rendered — a value that is written and
 * displayed through the same mistake looks right on screen.
 */
export async function apiSession(page: Page) {
  const http = page.context().request;
  const refreshed = await http.post(`${API_URL}/auth/refresh`);
  expect(refreshed.ok()).toBeTruthy();
  const session = (await refreshed.json()) as { accessToken: string; user: { id: string } };
  const headers = { Authorization: `Bearer ${session.accessToken}` };
  return {
    userId: session.user.id,
    async rows<T>(path: string): Promise<T[]> {
      const res = await http.get(`${API_URL}/data/${path}`, { headers });
      expect(res.ok(), `GET /data/${path}`).toBeTruthy();
      return (await res.json()) as T[];
    },
  };
}

export { expect };
