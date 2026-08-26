import { test, expect, openApp } from './fixtures';

/**
 * A clinician can reach their own account security.
 *
 * This exists because the pilot gate broke it and nothing noticed. Gating the
 * product down to the documentation workflow left `security-settings` out, and
 * that screen is the ONLY place two-factor authentication can be enabled, a
 * password changed, active sessions reviewed or login history read. The nudge
 * prompting users to turn on 2FA still rendered — it sits outside the gated
 * block — so it invited a click that landed on "not part of the pilot".
 *
 * A build of a health-records system with no way to turn on two-factor
 * authentication is not shippable, and the failure was invisible from every
 * other test: the unit tests asserted the gate refused non-pilot views, which
 * it did, correctly, including this one.
 *
 * WHAT THIS TEST DOES AND DOES NOT PROVE. It asserts the screen renders the
 * controls — that "reachable" means something more than a route resolving. It
 * does NOT, on a normal CI run, prove the gate lets it through: the E2E build
 * sets VITE_ENABLE_ALL_VIEWS so the prescribing-safety spec can reach the
 * prescription form, and under that flag every view is reachable and this
 * assertion is trivially satisfied.
 *
 * The pilot-membership half is held by src/lib/viewReadiness.test.ts, which
 * asserts the exact pilot list, so adding or dropping a screen shows up in a
 * diff. It was also checked once by hand against a build with the gate ON,
 * which is the configuration a clinic would receive.
 *
 * Splitting it that way is deliberate rather than ideal. A second Playwright
 * project with its own gated build would let one run prove both; that is real
 * work and is not pretended at here.
 */

test.describe('account security', () => {
  test('is reachable, and offers the controls a clinician needs', async ({ alicePage: page }) => {
    await openApp(page);

    // Behind the Tools drawer, which starts collapsed — the same placement the
    // scribe has, and worth the same note: the screen holding two-factor setup
    // and password change is two clicks deep behind a closed drawer.
    const tools = page.getByRole('button', { name: 'Tools' }).first();
    if (await tools.isVisible().catch(() => false)) {
      await tools.click();
    }
    await page.getByRole('button', { name: 'Security', exact: true }).first().click();

    // The four that matter, each named rather than a generic "page loaded"
    // check: this screen having rendered says nothing if the controls are gone.
    // first() throughout: these strings appear in a heading, a status row and
    // sometimes a button on this screen, and a strict-mode violation would fail
    // the test for the opposite reason to the one it is checking.
    await expect(page.getByText('Two-Factor Authentication').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Change Password').first()).toBeVisible();
    await expect(page.getByText('Login History').first()).toBeVisible();
    await expect(page.getByText('Sessions', { exact: false }).first()).toBeVisible();

    // Not the "not part of the pilot" panel, which is what this used to be.
    await expect(page.getByText('Not part of the pilot')).toHaveCount(0);
  });
});
