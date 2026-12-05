import { test, expect, signIn } from './fixtures';
import type { Page } from '@playwright/test';
import {
  PURGED_BROWSER_STORES,
  MIGRATED_BROWSER_STORES,
  RETAINED_BROWSER_STORES,
  NON_PHI_BROWSER_KEYS,
} from '../src/lib/phiStorage';

/**
 * Signing out clears the browser stores that hold patient data.
 *
 * The inventory is imported from src/lib/phiStorage.ts rather than copied here,
 * so a feature that starts writing patient data under a new key is covered the
 * moment it is classified — and a key added to the purge list with nothing
 * actually clearing it fails this test.
 *
 * The unit test for clearPhiBrowserStorage() already asserts the same
 * partition, but it calls the function directly. This one signs out through the
 * UI, which is the only version that proves the button is wired to it: the
 * clearing could be perfect and the handler never called, and every unit test
 * would still pass.
 *
 * Signs in for real rather than restoring the saved session, unlike the other
 * specs. Signing out revokes the refresh token, so reusing the shared session
 * here would destroy it for whichever specs happen to run afterwards — an
 * order-dependent failure in tests that have nothing to do with sign-out.
 */
async function signOutFromProfile(page: Page) {
  const profile = page.getByRole('button', { name: /^Open profile menu for / });
  await profile.click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
}

test.describe('sign out', () => {
  test('clears the purged stores and keeps the rest', async ({ page }) => {
    await signIn(page, 'alice');

    // Written after sign-in so nothing about the login flow removes them first.
    await page.evaluate(
      ({ purged, migrated, retained, prefs }) => {
        for (const key of [...purged, ...migrated, ...retained]) {
          localStorage.setItem(key, '["patient data"]');
        }
        for (const key of prefs) localStorage.setItem(key, 'pref');
      },
      {
        purged: PURGED_BROWSER_STORES.map((s) => s.key),
        migrated: MIGRATED_BROWSER_STORES.map((s) => s.key),
        retained: RETAINED_BROWSER_STORES.map((s) => s.key),
        prefs: [...NON_PHI_BROWSER_KEYS],
      },
    );

    await signOutFromProfile(page);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible({
      timeout: 20_000,
    });

    const after = await page.evaluate(() => ({ ...localStorage }));

    for (const store of PURGED_BROWSER_STORES) {
      expect(after[store.key], `${store.key} survived sign-out`).toBeUndefined();
    }

    // Not purged, and that is deliberate: the browser is still the only copy
    // until an importer drains them, so destroying them at sign-out would lose
    // a clinician's records rather than protect them.
    for (const store of [...MIGRATED_BROWSER_STORES, ...RETAINED_BROWSER_STORES]) {
      expect(after[store.key], `${store.key} was destroyed before import`).toBe('["patient data"]');
    }

    // Clearing a clinician's language or country on every sign-out would make
    // the purge annoying enough to be removed, which is how mitigations die.
    //
    // Presence rather than value: some of these are actively managed by the app
    // — the i18n setup writes gptdoc-lang on load — so the seeded value is
    // legitimately overwritten. What must not happen is the key disappearing.
    for (const key of NON_PHI_BROWSER_KEYS) {
      expect(after[key], `${key} was cleared at sign-out`).toBeDefined();
    }
  });

  test('does not leave the session usable after signing out', async ({ page }) => {
    await signIn(page, 'alice');
    await signOutFromProfile(page);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible({
      timeout: 20_000,
    });

    // Going back to the app must not restore the session from whatever is left
    // in the browser. Clearing PHI while leaving the credentials behind would
    // be the wrong half of a sign-out.
    //
    // `waitUntil: 'commit'` because the app bounces an unauthenticated visitor
    // straight to /auth, and a default goto() waits for a load that its own
    // redirect then interrupts — which rejects with "Navigation is interrupted
    // by another navigation". That redirect is the behaviour under test, so the
    // assertion is on where the browser ends up rather than on the navigation
    // completing.
    await page.goto('/app', { waitUntil: 'commit' });
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText('Hello, Dr.')).toHaveCount(0);
  });
});
