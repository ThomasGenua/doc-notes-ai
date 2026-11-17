import type { Page } from '@playwright/test';
import { test, expect, openApp, listName } from './fixtures';

/**
 * The screens the shipped build enables that no spec had opened: the month
 * calendar and its appointment form, notifications, the AI assistant and the
 * drug checker. Run on a phone, because that is where they were broken — the
 * calendar put a 320px day panel beside a seven-column grid, and the security
 * screen put two cards side by side, in a 393px viewport.
 *
 * (Code lookup is US-only, so a Canadian fixture cannot reach it; its
 * behaviour is pinned in src/components/medical/CodeLookupView.test.tsx.)
 */

const PHONE = { width: 393, height: 851 };

async function fromMenu(page: Page, label: string) {
  await page.getByRole('button', { name: 'Open menu' }).click();
  const menu = page.getByRole('dialog').last();
  const tools = menu.getByRole('button', { name: 'Tools', exact: true });
  if ((await tools.count()) && (await tools.getAttribute('aria-expanded')) !== 'true') await tools.click();
  await menu.getByRole('button', { name: label, exact: true }).first().click();
}

async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // A scroller with hidden overflow can clip content without widening the page.
  const clipped = await page.evaluate(() => (Array.from(document.querySelectorAll('main *')) as HTMLElement[])
    .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1 && el.getBoundingClientRect().width > 0)
    .map((el) => el.tagName));
  expect(clipped).toEqual([]);
}

/** Today's and tomorrow's day of the month in the clinic's zone. */
function clinicDays() {
  const zone = process.env.VITE_CLINIC_TIME_ZONE ?? 'America/Toronto';
  const part = (d: Date, p: 'day' | 'month') => Number(new Intl.DateTimeFormat('en-CA', { timeZone: zone, [p]: 'numeric' }).format(d));
  const now = new Date(), next = new Date(now.getTime() + 24 * 60 * 60_000);
  return { tomorrow: part(next, 'day'), nextMonth: part(next, 'month') !== part(now, 'month') };
}

test.describe('shipped screens on a phone', () => {
  test('calendar: book from the month view, then find the visit under its day', async ({ alicePage: page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(PHONE);
    await openApp(page);

    const patient = { first: 'Month', last: `View-${Math.random().toString(36).slice(2, 8)}` };
    await fromMenu(page, 'Patients');
    await page.getByRole('button', { name: 'Add Patient' }).first().click();
    await page.locator('#firstName').fill(patient.first);
    await page.locator('#lastName').fill(patient.last);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(listName(patient)).first()).toBeVisible({ timeout: 15_000 });

    await fromMenu(page, 'Calendar');
    await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible();
    await noSidewaysScroll(page);

    await page.getByRole('button', { name: 'New Appointment' }).click();
    await expect(page.getByRole('heading', { name: 'New Appointment' })).toBeVisible();
    await page.getByRole('combobox', { name: 'Patient' }).click();
    await page.getByRole('option', { name: `${patient.first} ${patient.last}` }).click();

    // Tomorrow, so that "before the appointment" and "before today" differ.
    const { tomorrow, nextMonth } = clinicDays();
    await page.getByRole('button', { name: 'Pick a date' }).click();
    let picker = page.locator('[data-radix-popper-content-wrapper]').last();
    if (nextMonth) await picker.getByRole('button', { name: /next month/i }).click();
    await picker.locator('button[name="day"]:not(.day-outside)', { hasText: new RegExp(`^${tomorrow}$`) }).click();
    await page.getByRole('combobox', { name: 'Time' }).click();
    await page.getByRole('option', { name: '17:30' }).click();

    // A repeat may not end before the appointment it repeats.
    await page.getByRole('switch', { name: 'Recurring Appointment' }).click();
    await page.getByRole('button', { name: 'No end date' }).click();
    picker = page.locator('[data-radix-popper-content-wrapper]').last();
    const days = picker.locator('button[name="day"]:not(.day-outside)');
    await expect(days.filter({ hasText: new RegExp(`^${tomorrow}$`) })).toBeEnabled();
    if (tomorrow > 1) await expect(days.filter({ hasText: new RegExp(`^${tomorrow - 1}$`) })).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.getByRole('switch', { name: 'Recurring Appointment' }).click();
    await noSidewaysScroll(page);

    const save = page.getByRole('group').getByRole('button', { name: 'Schedule', exact: true });
    await expect(save).toBeEnabled({ timeout: 15_000 });
    const overlap = page.getByRole('checkbox', { name: /acknowledge this conflict/ });
    if (await overlap.isVisible()) await overlap.check();
    await save.click();

    await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible({ timeout: 15_000 });
    if (nextMonth) await page.getByRole('button', { name: 'Next month' }).click();
    const day = page.getByRole('button', { pressed: false }).filter({ hasText: /17:30/ }).filter({ has: page.locator(`span.block:text-is("${tomorrow}")`) });
    await day.first().click();
    const visit = page.getByRole('button', { name: `Edit appointment for ${patient.first} ${patient.last}` });
    await expect(visit).toBeInViewport({ timeout: 10_000 });
    const box = await visit.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(PHONE.width);
    await noSidewaysScroll(page);
  });

  test('notifications, AI assistant, drug checker and security fit the screen', async ({ bobPage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await openApp(page);

    await fromMenu(page, 'Notifications');
    await expect(page.getByRole('heading', { name: 'Notifications', level: 1 })).toBeVisible();
    await expect(page.getByText('Loading…')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByText('Notifications could not be loaded')).toHaveCount(0);
    await expect(page.getByText("You're all caught up").or(page.getByRole('button', { name: /^Dismiss / }).first())).toBeVisible();
    await noSidewaysScroll(page);

    await fromMenu(page, 'AI Assistant');
    await expect(page.getByRole('heading', { name: /clinical AI Assistant/ }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send question' })).toBeInViewport();
    await noSidewaysScroll(page);

    await fromMenu(page, 'Drug Checker');
    await expect(page.getByRole('heading', { name: 'Drug Checker' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Search Canada' })).toBeVisible();
    await noSidewaysScroll(page);

    await fromMenu(page, 'Security');
    await expect(page.getByText('Change Password').first()).toBeVisible();
    await noSidewaysScroll(page);

    await fromMenu(page, 'Reports');
    await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
    await noSidewaysScroll(page);
  });
});
