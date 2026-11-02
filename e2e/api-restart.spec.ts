import { spawn, type ChildProcess } from 'node:child_process';
import { type Page } from '@playwright/test';
import { test, expect, listName, signInAs, ACCEPTANCE_ACCOUNTS, API_URL } from './fixtures';

/**
 * The API restarts in the middle of a visit.
 *
 * The pilot-acceptance dry run asks for one (docs/pilot-acceptance.md): a
 * deploy, a crash and a host reboot all look like this from the clinic. What
 * must hold is that the clinician loses nothing typed, is told the save did not
 * land, is not signed out, and can carry on once the server is back — without
 * reloading the page, which would be the moment unsaved text goes.
 *
 * A REAL RESTART, NOT A MOCKED OUTAGE. Playwright started the API the rest of
 * the suite uses and owns it, so this spec starts a second one of its own on
 * another port — same code, same database, same signing key — and routes this
 * one page's API traffic to it. Stopping it is a SIGTERM to a real process,
 * which runs the real shutdown; starting it again is a cold start that has
 * forgotten everything held in memory. Only the database and the browser carry
 * anything across, which is the claim under test.
 */

const RESTART_PORT = Number(process.env.E2E_RESTART_API_PORT ?? 8081);
const RESTART_URL = `http://localhost:${RESTART_PORT}`;

function caseMarker() {
  return `CASE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

async function startApi(): Promise<ChildProcess> {
  // node --import tsx, not npx tsx: one process, so the signal reaches the
  // server itself rather than a wrapper that may not forward it.
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: 'server',
    env: { ...process.env, PORT: String(RESTART_PORT), SCHEDULER_DISABLED: 'true' },
    stdio: ['ignore', 'ignore', process.env.E2E_SERVER_LOGS ? 'inherit' : 'ignore'],
  });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`restart API exited with ${child.exitCode}`);
    const ready = await fetch(`${RESTART_URL}/ready`).then((r) => r.ok, () => false);
    if (ready) return child;
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill('SIGKILL');
  throw new Error('restart API did not become ready within 60s');
}

async function stopApi(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const exited = new Promise<void>((r) => child.once('exit', () => r()));
  child.kill('SIGTERM');
  await Promise.race([exited, new Promise((r) => setTimeout(r, 15_000))]);
  if (child.exitCode === null) {
    child.kill('SIGKILL');
    await exited;
  }
}

/** This page's API calls go to the API this spec controls. Everything else is untouched. */
async function routeToRestartableApi(page: Page) {
  const origin = new URL(API_URL).origin;
  await page.route(`${origin}/**`, (route) =>
    route.continue({ url: route.request().url().replace(origin, RESTART_URL) }),
  );
}

test('an API restart mid-visit loses nothing and does not sign the clinician out', async ({ browser }) => {
  test.setTimeout(180_000);
  let api = await startApi();
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await routeToRestartableApi(page);
    await signInAs(page, ACCEPTANCE_ACCOUNTS.acceptance);

    const id = caseMarker();
    const patient = { first: 'Restart', last: `Visit-${id}` };
    await page.getByRole('button', { name: 'Patients' }).first().click();
    await page.getByRole('button', { name: 'Add Patient' }).first().click();
    await page.locator('#firstName').fill(patient.first);
    await page.locator('#lastName').fill(patient.last);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(listName(patient)).first()).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Consultations' }).first().click();
    await expect(page.getByRole('button', { name: /Generate .* Note/ })).toBeVisible({ timeout: 15_000 });
    await page.locator('#scribe-patient').click();
    await page.getByRole('option', { name: listName(patient) }).click();
    const workspace = page.getByRole('status').filter({ hasText: /^Visit workspace:/ });
    await expect(workspace).toHaveText(/Ready to autosave|Visit saved on server/, { timeout: 15_000 });
    const consentSaved = page.waitForResponse(response => /\/patients\/[^/]+\/ai-consent$/.test(new URL(response.url()).pathname) && response.request().method() === 'POST');
    await page.getByRole('checkbox', { name: /I have obtained/i }).check();
    expect((await consentSaved).ok()).toBe(true);
    await expect(page.getByText('Consent saved for this patient.', { exact: true })).toBeVisible();

    // ---- the server goes away mid-visit -----------------------------------
    await stopApi(api);
    const spoken = `Doctor: how long has the cough lasted. Patient: three weeks. ${id}.`;
    await page.locator('#transcript').fill(spoken);
    // Told, in the workspace line, that the save did not land...
    await expect(workspace).toHaveText(/Visit save not confirmed/, { timeout: 30_000 });
    // ...with the text still where it was typed, and still signed in.
    await expect(page.locator('#transcript')).toHaveValue(spoken);
    await expect(page.locator('#email')).toHaveCount(0);

    // ---- a cold start: nothing held in memory survives it ------------------
    api = await startApi();
    await page.getByRole('button', { name: 'Retry workspace save' }).click();
    await expect(workspace).toHaveText(/Visit saved on server/, { timeout: 30_000 });

    // The visit carries on as if nothing happened.
    await page.getByRole('button', { name: /Generate .* Note/ }).click();
    await expect(page.getByText(`Working impression for ${id}`)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Attach to encounter' }).click();
    await expect(page.getByRole('button', { name: 'Attached' })).toBeVisible({ timeout: 20_000 });

    // And it is in Postgres, not in the page.
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await expect(page.getByText(id).first()).toBeVisible({ timeout: 20_000 });
  } finally {
    await context.close();
    await stopApi(api);
  }
});
