import { test, expect, PHYSICIANS, openApp, listName } from './fixtures';

/**
 * Clinic day on a phone-sized viewport.
 *
 * Not a separate Playwright project. The suite reuses one signed-in browser
 * context per clinician because refresh tokens rotate: a second project
 * restoring the same storageState file is refused after the first project
 * spends the token. Pixel 5's CSS viewport is 393×851; that is what hides
 * the desktop sidebar and shows the bottom nav. User-agent sniffing is not
 * how this layout decides.
 *
 * This file is the phone pass, not a copy of the suite at a smaller width.
 */

const PHONE = { width: 393, height: 851 };

test.describe('mobile clinic shell', () => {
  test('dashboard, calendar, scribe, AI and notes are reachable with a thumb', async ({ bobPage: page }) => {
    await page.setViewportSize(PHONE);
    await openApp(page);

    await expect(page.getByText(`Welcome back, Dr. ${PHYSICIANS.bob.fullName}`)).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Clinic' });
    await expect(nav).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();

    // Exact names throughout. Playwright matches an accessible name by
    // SUBSTRING unless told otherwise, and the tab labels are not mutually
    // exclusive under that rule as labels evolve, which avoids strict-mode
    // violations rather than merely avoiding a wrong click. The icons are
    // aria-hidden, so each button's accessible name is exactly its label.
    // Schedule opens the calendar; the day's book is in the menu.
    await nav.getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible();

    await nav.getByRole('button', { name: 'Consult', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Voice-to-Note Generator' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Start Recording/ })).toBeVisible();

    await nav.getByRole('button', { name: 'AI', exact: true }).click();
    await expect(page.getByRole('heading', { name: /clinical AI Assistant/ }).first()).toBeVisible();

    await nav.getByRole('button', { name: 'Notes', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Clinical Notes' })).toBeVisible();

    await nav.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(page.getByText(`Welcome back, Dr. ${PHYSICIANS.bob.fullName}`)).toBeVisible();
  });

  test('the menu still reaches patients, settings, security and the subscription', async ({ bobPage: page }) => {
    await page.setViewportSize(PHONE);
    await openApp(page);

    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.getByRole('button', { name: 'Patients', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Daily Schedule', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Security' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Subscription' })).toBeVisible();

    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { name: 'Profile Settings' })).toBeVisible();
  });

  test('a visit on a phone: the card fits, and the scribe keeps the screen', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await openApp(page);
    // Neither is a tab: both are in the menu.
    const menu = (label: string) => async () => {
      await page.getByRole('button', { name: 'Open menu' }).click();
      await page.getByRole('button', { name: label, exact: true }).click();
    };

    const patient = { first: 'Phone', last: `Visit-${Math.random().toString(36).slice(2, 8)}` };
    await menu('Patients')();
    await page.getByRole('button', { name: 'Add Patient' }).first().click();
    await page.locator('#firstName').fill(patient.first);
    await page.locator('#lastName').fill(patient.last);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(listName(patient)).first()).toBeVisible({ timeout: 15_000 });

    await menu('Daily Schedule')();
    await page.getByRole('button', { name: 'New Appointment' }).first().click();
    await page.getByText('Choose a patient...', { exact: true }).click();
    await page.getByRole('option', { name: listName(patient) }).click();
    await page.getByRole('button', { name: 'Book Appointment' }).click();
    // Earlier specs leave visits on today's grid; confirm an overlap so this one still lands.
    const overlap = page.getByRole('checkbox', { name: 'Allow this intentional overlap' });
    try {
      await overlap.waitFor({ state: 'visible', timeout: 2_000 });
      await overlap.check();
      await page.getByRole('button', { name: 'Book Appointment' }).click();
    } catch {
      // No conflict: the visit is already booked.
    }

    // The card's own buttons, inside the phone's width. Each row of the day
    // used to be as wide as its widest card, in a viewport that hides
    // horizontal overflow: Start Encounter was past the edge.
    const card = page.locator('[data-radix-scroll-area-viewport] .rounded-lg').filter({ hasText: `${patient.first} ${patient.last}` }).first();
    await card.scrollIntoViewIfNeeded();
    await card.getByRole('button', { name: 'Check In' }).click();
    await page.getByRole('button', { name: 'Confirm Check-In' }).click();
    const start = card.getByRole('button', { name: 'Start Encounter' });
    await expect(start).toBeVisible({ timeout: 15_000 });
    // Measured on the day's own scroller: nothing in it is wider than it is.
    // (A button's box alone is not enough — scrolling it into view can slide
    // the scroller sideways programmatically, which no thumb can do.)
    const day = card.locator('xpath=ancestor::*[@data-radix-scroll-area-viewport]');
    expect(await day.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    const box = await start.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(PHONE.width);

    await start.click();
    const record = page.getByRole('button', { name: 'Start Recording' });
    await expect(record).toBeVisible({ timeout: 15_000 });
    // No two-factor reminder over the scribe, and the page heading scrolls
    // away: pinned, the two took about half the phone above the controls.
    await expect(page.getByText(/Two-factor authentication isn't enabled/)).toHaveCount(0);
    await record.scrollIntoViewIfNeeded();
    await expect(page.getByRole('heading', { name: 'Voice-to-Note Generator', level: 1 })).not.toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

