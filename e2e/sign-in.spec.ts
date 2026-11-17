import { test, expect, PHYSICIANS, E2E_PASSWORD, signIn } from './fixtures';

/**
 * Sign in, and land on a dashboard that knows who you are.
 *
 * The name assertion is not decoration. It shipped broken: the server returns
 * the account's metadata as `userMetadata` and DashboardView reads
 * `user_metadata`, so every clinician was greeted as the local part of their
 * email address. Types were satisfied on both sides — one is the server's DTO,
 * the other the frontend's — and no unit test spans the two. Rendering the name
 * in a real browser is the only check that would have caught it.
 */
test.describe('sign in', () => {
  test('lands on the dashboard greeting the clinician by name', async ({ page }) => {
    await page.goto('/auth');
    await page.getByLabel('Email', { exact: true }).fill(PHYSICIANS.alice.email);
    await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();

    await expect(page.getByText(`Hello, Dr. ${PHYSICIANS.alice.fullName}`)).toBeVisible({
      timeout: 20_000,
    });

    // The email local part is what rendered while the bug was live, so assert
    // it is NOT what is on screen. Without this the test passes on the fallback.
    await expect(page.getByText('Hello, Dr. e2e.alice')).toHaveCount(0);
  });

  test('refuses a wrong password without revealing whether the account exists', async ({ page }) => {
    await page.goto('/auth');
    await page.getByLabel('Email', { exact: true }).fill(PHYSICIANS.alice.email);
    await page.getByLabel('Password', { exact: true }).fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();

    await expect(page.getByText(/Hello, Dr\./)).toHaveCount(0);
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  });

  test('shows the second clinician their own name, not the first\'s', async ({ page }) => {
    // Cheap, and it catches a whole class of caching mistake — a name held in a
    // module-level variable, a service worker serving the previous user's
    // shell — that a single-account suite cannot see.
    await signIn(page, 'bob');
    await expect(page.getByText(`Hello, Dr. ${PHYSICIANS.bob.fullName}`)).toBeVisible();
    await expect(page.getByText(PHYSICIANS.alice.fullName)).toHaveCount(0);
  });
});
