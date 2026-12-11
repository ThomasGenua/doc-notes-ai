import { AUTOSAVE_DELAY_MS } from '../src/lib/noteDraft';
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

export const ACCOUNTS = {
  ...PHYSICIANS,
  carol: { email: 'e2e.carol@example.test', fullName: 'Carol Laurent' },
} as const;
export type Who = keyof typeof ACCOUNTS;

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
  await page.goto('/auth');
  await page.getByLabel('Email', { exact: true }).fill(ACCOUNTS[who].email);
  await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();

  // Both setup and fresh interactive logins start in a clean browser context.
  if (who !== 'carol') {
    const tour = page.getByRole('dialog', { name: 'Welcome to GPTDoc' });
    await tour.getByRole('button', { name: 'Skip', exact: true }).click({ timeout: 20_000 });
    await expect(tour).toBeHidden();
  }

  // Waiting for the greeting rather than for a URL: the route can change before
  // the session is usable, and a test that proceeds at that point races the
  // first authenticated query.
  await expect(page.getByText(`Hello, ${who === 'carol' ? '' : 'Dr. '}${ACCOUNTS[who].fullName}`)).toBeVisible({
    timeout: 20_000,
  });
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

async function clinicianPage(context: BrowserContext, use: (page: Page) => Promise<void>) {
  const page = await context.newPage();
  const tour = page.getByRole('dialog', { name: 'Welcome to GPTDoc', exact: true });
  // A cached storage state may predate the tour or have been saved before Skip.
  await page.addLocatorHandler(tour, () => tour.getByRole('button', { name: 'Skip', exact: true }).click());
  try { await use(page); } finally { await page.close(); }
}

export const test = base.extend<
  { alicePage: Page; bobPage: Page; carolPage: Page },
  { signedInContext: ContextFor }
>({
  signedInContext: [
    async ({ browser }, use, workerInfo) => {
      const contexts = new Map<Who, BrowserContext>();

      await use(async (who) => {
        let context = contexts.get(who);
        if (!context) {
          context = await browser.newContext({ storageState: STATE_FILE(who), baseURL: workerInfo.project.use.baseURL, permissions: ['microphone'] });
          contexts.set(who, context);
        }
        return context;
      });

      for (const context of contexts.values()) await context.close();
    },
    { scope: 'worker' },
  ],

  alicePage: async ({ signedInContext }, use) => {
    await clinicianPage(await signedInContext('alice'), use);
  },

  carolPage: async ({ signedInContext }, use) => {
    await clinicianPage(await signedInContext('carol'), use);
  },

  bobPage: async ({ signedInContext }, use) => {
    await clinicianPage(await signedInContext('bob'), use);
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
  await expect(page.getByText('Hello, Dr.')).toBeVisible({ timeout: 20_000 });
}

export function nav(page: Page, name: string, area = 'Primary') {
  return page.getByRole('navigation', { name: area, exact: true }).getByRole('button', { name, exact: true });
}

export function caseMarker() {
  // A digit-only UUID prefix would be redacted as a possible patient identifier.
  return `CASE-T${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

export async function startConsultation(page: Page, reference: string) {
  await nav(page, 'Consultations').click();
  await page.getByRole('tabpanel', { name: 'Consultation', exact: true }).getByRole('button', { name: 'Start Consultation' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Consultation' });
  await dialog.getByLabel('Patient ID / MRN').fill(reference);
  await dialog.getByRole('button', { name: 'Start Consultation' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`Ref ${reference}`, { exact: false })).toBeVisible();
}

export function noteRow(page: Page, reference: string) {
  return page.getByRole('listitem').getByRole('button').filter({ hasText: reference });
}

/** Count writes from before opening through a full debounce window; loading recovery is a read. */
export async function expectCleanNoteOnOpen(page: Page, open: () => Promise<void>) {
  const writes: string[] = [];
  const observe = (request: import('@playwright/test').Request) => {
    if (request.method() !== 'GET' && new URL(request.url()).pathname.endsWith('/data/note_drafts')) writes.push(request.method());
  };
  page.on('request', observe);
  try {
    await open();
    await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeDisabled();
    await expect(page.getByText('Unsaved changes', { exact: true })).toHaveCount(0);
    await page.waitForTimeout(AUTOSAVE_DELAY_MS + 250);
    expect(writes).toEqual([]);
    await expect(page.getByText('Unsaved changes', { exact: true })).toHaveCount(0);
  } finally {
    page.off('request', observe);
  }
}

export async function beginWrittenNote(page: Page, reference: string) {
  await page.locator('header').getByRole('button', { name: 'New Note', exact: true }).click();
  await page.getByRole('button', { name: 'Link patient reference', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Link patient reference' });
  await dialog.getByLabel('Patient ID / MRN').fill(reference);
  await dialog.getByRole('button', { name: 'Link to note' }).click();
  await expect(dialog).toBeHidden();
}

export async function writeNote(page: Page, reference: string, body: string) {
  await beginWrittenNote(page, reference);
  await page.getByLabel('Your note', { exact: true }).fill(body);
  await page.getByRole('button', { name: 'Save without AI', exact: true }).click();
  await expect(noteRow(page, reference)).toBeVisible();
}

export async function finalizeNote(page: Page, reference: string) {
  await page.getByRole('button', { name: 'Finalize', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(reference, { exact: false })).toBeVisible();
  const approve = dialog.getByRole('button', { name: 'Approve and save' });
  await expect(approve).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /reviewed this clinical note/i }).check();
  await approve.click();
  await expect(page.getByRole('heading', { name: 'Finalized Note' })).toBeVisible();
}

export { expect };
