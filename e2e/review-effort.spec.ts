import { test, expect, PATIENTS, listName, openApp } from './fixtures';

/**
 * Review-effort measurement, through real Postgres and the real
 * note_review_sessions lifecycle (server/migrations/0016).
 *
 * No AI gateway involved. The spec writes a note, reopens it (a second
 * visit, opening a real session row), interacts with it long enough for a
 * heartbeat to land, and opens the sign dialog -- which is where the
 * cross-visit summary is shown, at the moment it matters, per
 * docs/review-effort.md. The exact minute/visit counts are not asserted;
 * what is asserted is that the summary is the real, server-backed one
 * (the sentence's shape), not a stale single-clock guess.
 */

function uniqueComplaint() {
  return `E2E review-effort ${Math.random().toString(36).slice(2, 9)}`;
}

test.describe('review-effort summary before signing', () => {
  test('reopening a note and reviewing it shows a cross-visit summary in the sign dialog', async ({ alicePage: page }) => {
    const complaint = uniqueComplaint();

    await openApp(page);
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await page.getByRole('button', { name: 'New Note' }).first().click();
    await page.locator('#note-patient').click();
    await page.getByRole('option', { name: listName(PATIENTS.alice[0]) }).click();
    await page.locator('#chiefComplaint').fill(complaint);
    await page.locator('#notes').fill('Subjective:\nReview-effort test visit.\n\nPlan:\nFollow up as needed.');
    await page.getByRole('button', { name: 'Save Note' }).click();
    await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });

    // Reopen it: a fresh NoteDetailView mount with a real, saved note id --
    // the second review visit this feature is about.
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await page.getByRole('button').filter({ hasText: complaint }).first().click();
    await expect(page.getByRole('button', { name: 'Sign and lock' }).first()).toBeVisible({ timeout: 15_000 });

    // Real keystrokes, typed with realistic per-character delay -- enough
    // wall-clock time for the session to open and its first heartbeat to
    // land before the sign dialog reads it back.
    await page.locator('#notes').click();
    await page.keyboard.type(' Reviewed.', { delay: 80 });

    await page.getByRole('button', { name: 'Sign and lock' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('review-effort-summary')).toBeVisible({ timeout: 15_000 });
    // A few seconds of typing is "under a minute", which is what the dialog now
    // says rather than rounding up to one.
    await expect(dialog.getByTestId('review-effort-summary')).toContainText(/Reviewed for (\d+ min|under a minute) across \d+ visit\(s\) before signing/);

    // Completing the sign is the rest of the same journey, and is the
    // clearest proof the dialog's own data did not block the real action.
    await dialog.getByRole('checkbox').click();
    await dialog.getByRole('button', { name: 'Sign and lock' }).click();
    await expect(dialog).toBeHidden({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Sign and lock' })).toHaveCount(0);
  });
});
