import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, listName, openApp, PATIENTS, test } from './fixtures';

/**
 * Two things about the note screen that only a browser shows.
 *
 * The panels for a saved note used to stand above the only part of the screen
 * that scrolled, and together they are taller than a laptop: the note's own
 * text was below the edge with nothing to scroll. Every test reached it all
 * the same, because Playwright scrolls what a person cannot. So this one uses
 * the wheel.
 *
 * And a new note was kept nowhere until it was saved.
 */

async function startNote(page: Page, complaint: string, text: string) {
  await page.getByRole('button', { name: 'New Note', exact: true }).first().click();
  await page.locator('#note-patient').click();
  await page.getByRole('option', { name: listName(PATIENTS.alice[0]) }).click();
  await page.locator('#chiefComplaint').fill(complaint);
  await page.locator('#notes').fill(text);
}

test('a saved note can be scrolled to its text with a wheel, at a laptop’s height', async ({ alicePage: page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openApp(page);
  const complaint = `Synthetic scroll ${randomUUID()}`;
  await startNote(page, complaint, 'Synthetic note text.');
  await page.getByRole('button', { name: 'Save Note', exact: true }).click();
  await page.getByText(complaint, { exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Finish this visit', exact: true })).toBeVisible({ timeout: 15_000 });

  const text = page.locator('#notes');
  await page.mouse.move(760, 500);
  await expect.poll(async () => {
    await page.mouse.wheel(0, 200);
    const box = await text.boundingBox();
    return box !== null && box.y > 120 && box.y < 560;
  }, { timeout: 15_000 }).toBe(true);
  // On screen, and what a click lands on.
  await text.click({ position: { x: 20, y: 20 } });
  await expect(text).toBeFocused();
});

test('a new note that was never saved is offered back, and goes once it is saved', async ({ alicePage: page }) => {
  await openApp(page);
  const complaint = `Synthetic unsaved ${randomUUID()}`, text = 'Typed, and then the computer stopped.';
  await startNote(page, complaint, text);
  await expect(page.getByText('Kept as you type. It goes on the chart when you save it.', { exact: true })).toBeVisible({ timeout: 15_000 });

  // A second tab stands in for the one opened after a crash.
  const later = await page.context().newPage();
  try {
    await openApp(later);
    await later.getByRole('button', { name: 'Clinical Notes', exact: true }).first().click();
    await expect(later.getByText('You started a note and did not save it')).toBeVisible({ timeout: 15_000 });
    await later.getByRole('button', { name: 'Open it', exact: true }).click();
    await later.getByRole('button', { name: 'Continue this note', exact: true }).click();
    await expect(later.locator('#notes')).toHaveValue(text);
    await expect(later.locator('#chiefComplaint')).toHaveValue(complaint);
    await later.getByRole('button', { name: 'Save Note', exact: true }).click();
    await expect(later.getByText(complaint, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
    await expect(later.getByText('You started a note and did not save it')).toHaveCount(0);
  } finally {
    await later.close();
  }

  // Leave nothing behind for the next test.
  await page.getByRole('button', { name: 'Dashboard', exact: true }).first().click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard unsaved changes', exact: true }).click();
  await expect(page.getByText('Welcome back', { exact: false })).toBeVisible();
});
