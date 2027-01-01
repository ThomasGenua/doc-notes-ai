import type { Page } from '@playwright/test';
import { test, expect, openApp, API_URL, apiSession } from './fixtures';

/**
 * The office screens the pilot gate keeps out of the shipped build, opened on a
 * phone (393px): the appointments list, the reminder queue, the billing
 * dashboard, the audit log, Auto AVS and the care-plan builder.
 *
 * Tagged @full-surface: none of these screens is in the pilot build. Every test
 * opens the screen through the real sidebar menu at phone width, so a header
 * or a card that runs off the screen fails here the way it failed in review.
 *
 * Claims Tracking (`claims`) is not here: it is a US-only view
 * (x12_revenue_cycle), so a Canadian practice cannot open it.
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

async function reloadTo(page: Page, label: string) {
  await page.reload();
  await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
  await fromMenu(page, label);
}

/** The page's own session as an API header set (refreshes through its cookie jar). */
async function api(page: Page) {
  const http = page.context().request;
  const refreshed = await http.post(`${API_URL}/auth/refresh`);
  expect(refreshed.ok()).toBeTruthy();
  const session = (await refreshed.json()) as { accessToken: string; user: { id: string } };
  const headers = { Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };
  return { http, headers, userId: session.user.id };
}

/** The clinic's calendar date, and its UTC offset, for building scheduled_at. */
function clinicDate(d: Date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function clinicOffset(d: Date) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', timeZoneName: 'shortOffset' })
    .formatToParts(d).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT-5';
  const hours = Number(name.match(/GMT([+-]\d+)/)?.[1] ?? -5);
  return `${hours <= 0 ? '-' : '+'}${String(Math.abs(hours)).padStart(2, '0')}:00`;
}

async function chartIdFor(page: Page, headers: Record<string, string>, first: string, last: string): Promise<string> {
  const res = await page.context().request.get(
    `${API_URL}/data/patients?select=id&first_name=eq.${encodeURIComponent(first)}&last_name=eq.${encodeURIComponent(last)}`,
    { headers },
  );
  expect(res.ok(), await res.text()).toBeTruthy();
  const [chart] = (await res.json()) as Array<{ id: string }>;
  expect(chart?.id, `chart ${first} ${last}`).toBeTruthy();
  return chart!.id;
}

test.describe('office screens on a phone @full-surface', () => {
  test('appointments list: a booked visit fits the phone, and check-in sticks after reload', async ({ alicePage: page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(PHONE);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await openApp(page);
    const { http, headers, userId } = await api(page);
    // The list's "today" chip is the browser's calendar date, which is not
    // always the clinic's (a UTC runner after 19:00 Toronto is already on the
    // next day), so book on the browser's date.
    const today = await page.evaluate(() => {
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const offset = -d.getTimezoneOffset();
      return {
        date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
        offset: `${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`,
      };
    });
    const stamp = Date.now();
    const first = 'Review';
    const last = `LIST-${stamp}`;
    const patientName = `${first} ${last}`;

    const saved = await http.post(`${API_URL}/data/patients`, {
      headers,
      data: { physician_id: userId, first_name: first, last_name: last },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    const chart = await chartIdFor(page, headers, first, last);
    const booked = await http.post(`${API_URL}/data/appointments`, {
      headers,
      data: {
        physician_id: userId,
        patient_id: chart,
        patient_name: patientName,
        scheduled_at: `${today.date}T16:00:00.000${today.offset}`,
        status: 'scheduled',
        appointment_type: 'follow-up',
        duration_minutes: 15,
        overlap_override: true,
      },
    });
    expect(booked.ok(), await booked.text()).toBeTruthy();

    await fromMenu(page, 'Appointments');
    await expect(page.getByRole('heading', { name: 'Appointments', exact: true })).toBeVisible();
    // The header pushed New Appointment past the right edge at 393px.
    await noSidewaysScroll(page);
    const newAppointment = page.getByRole('button', { name: 'New Appointment' });
    const box = await newAppointment.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(PHONE.width);

    const card = page.locator('div.rounded-lg.border').filter({ hasText: patientName }).first();
    await expect(card).toBeVisible({ timeout: 15_000 });
    // The status pill drew "Scheduled" in the same colour as its background.
    await expect(card.getByText('Scheduled', { exact: true })).toBeVisible();
    await card.getByRole('button', { name: 'Check In' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Patient Check-In' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Confirm Check-In' }).click();
    await expect(card.getByText('Confirmed', { exact: true })).toBeVisible({ timeout: 10_000 });

    await reloadTo(page, 'Appointments');
    const afterReload = page.locator('div.rounded-lg.border').filter({ hasText: patientName }).first();
    await expect(afterReload.getByText('Confirmed', { exact: true })).toBeVisible({ timeout: 15_000 });
    await noSidewaysScroll(page);
  });

  test('reminder queue: generating reminders writes a row that survives a reload', async ({ alicePage: page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(PHONE);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    const { http, headers, userId } = await api(page);
    const stamp = Date.now();
    const first = 'Reminder';
    const last = `QUEUE-${stamp}`;
    const email = `reminder.${stamp}@example.test`;
    const patientName = `${first} ${last}`;

    const saved = await http.post(`${API_URL}/data/patients`, {
      headers,
      data: { physician_id: userId, first_name: first, last_name: last, email },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    const chart = await chartIdFor(page, headers, first, last);
    const tomorrow = new Date(Date.now() + 24 * 60 * 60_000);
    const booked = await http.post(`${API_URL}/data/appointments`, {
      headers,
      data: {
        physician_id: userId,
        patient_id: chart,
        patient_name: patientName,
        scheduled_at: `${clinicDate(tomorrow)}T15:00:00.000${clinicOffset(tomorrow)}`,
        status: 'scheduled',
        appointment_type: 'follow-up',
        duration_minutes: 15,
        overlap_override: true,
      },
    });
    expect(booked.ok(), await booked.text()).toBeTruthy();

    await openApp(page);
    await fromMenu(page, 'Reminder Queue');
    await expect(page.getByRole('heading', { name: 'Appointment Reminders', exact: true })).toBeVisible();
    // The header actions ran off a 393px screen.
    await noSidewaysScroll(page);

    await page.getByRole('button', { name: 'Generate Reminders' }).click();
    await expect(page.getByText('Reminders generated').first()).toBeVisible({ timeout: 15_000 });

    const row = page.locator('div.rounded-lg.border').filter({ hasText: patientName }).first();
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(row.getByText(email, { exact: true })).toBeVisible();
    await expect(row.getByText('Pending', { exact: true })).toBeVisible();
    await noSidewaysScroll(page);

    await reloadTo(page, 'Reminder Queue');
    await expect(page.locator('div.rounded-lg.border').filter({ hasText: patientName }).first()).toBeVisible({ timeout: 15_000 });
  });

  test('billing dashboard: opens on a phone and switches all three tabs', async ({ alicePage: page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(PHONE);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await openApp(page);
    await fromMenu(page, 'Billing');
    await expect(page.getByRole('heading', { name: 'Billing Dashboard', exact: true })).toBeVisible();
    await noSidewaysScroll(page);
    await expect(page.getByText('Monthly Revenue (Last 6 Months)')).toBeVisible();
    await page.getByRole('tab', { name: 'Payer Mix' }).click();
    await expect(page.getByText('Payer Mix Distribution')).toBeVisible();
    await page.getByRole('tab', { name: 'Aging Report' }).click();
    await expect(page.getByText('Accounts Receivable Aging')).toBeVisible();
    await noSidewaysScroll(page);
  });

  test('audit log: reviewing the filtered events is stored and shows after a reload', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await openApp(page);
    await fromMenu(page, 'Audit Log');
    await expect(page.getByRole('heading', { name: 'Audit Log', exact: true })).toBeVisible();
    await noSidewaysScroll(page);
    await expect(page.getByText(/Chain verified|Chain broken/).first()).toBeVisible({ timeout: 15_000 });

    const review = page.getByRole('button', { name: 'Review', exact: true });
    await expect(review).toBeEnabled({ timeout: 15_000 });
    await review.click();
    await expect(page.getByText('Filtered events reviewed').first()).toBeVisible({ timeout: 15_000 });

    // Read the review rows back through the API: the screen could be showing
    // its own state without anything having been stored.
    const session = await apiSession(page);
    const reviews = await session.rows<{ status: string }>('audit_log_reviews?select=status');
    expect(reviews.length).toBeGreaterThan(0);
    expect(reviews.some((r) => r.status === 'reviewed')).toBe(true);

    await reloadTo(page, 'Audit Log');
    await expect(page.locator('div.rounded-full').filter({ hasText: /^Reviewed$/ }).first()).toBeVisible({ timeout: 15_000 });
  });

  test('auto avs: builds a summary from a note and lists it in the session history', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    const { http, headers, userId } = await api(page);
    const stamp = Date.now();
    const complaint = `review cough ${stamp}`;
    const chart = await chartIdFor(page, headers, 'Desmond', 'Fairweather');
    const savedNote = await http.post(`${API_URL}/data/patient_notes`, {
      headers,
      data: {
        physician_id: userId,
        patient_id: chart,
        patient_name: 'Desmond Fairweather',
        chief_complaint: complaint,
        diagnosis: 'Viral upper respiratory infection',
        treatment_plan: 'Rest and fluids; return if worse',
        status: 'approved',
        notes: ['Subjective:', 'Cough for two days.', '', 'Assessment:', 'Viral URI.', '', 'Plan:', 'Rest and fluids.'].join('\n'),
      },
    });
    expect(savedNote.ok(), await savedNote.text()).toBeTruthy();

    await openApp(page);
    await fromMenu(page, 'Auto AVS');
    await expect(page.getByRole('heading', { name: 'Automated After-Visit Summary' })).toBeVisible();
    await noSidewaysScroll(page);

    await page.getByRole('combobox').first().click();
    await page.getByRole('option', { name: new RegExp(complaint) }).click();
    await page.getByRole('button', { name: 'Generate AVS' }).click();
    const summary = page.locator('textarea').first();
    await expect(summary).toBeVisible({ timeout: 15_000 });
    await expect(summary).toHaveValue(/AFTER-VISIT SUMMARY/);
    await expect(summary).toHaveValue(/Patient: Desmond Fairweather/);
    await expect(summary).toHaveValue(new RegExp(`Chief Complaint: ${complaint}`));
    await noSidewaysScroll(page);

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('No AVS documents generated yet this session.')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'View' }).first()).toBeVisible();
  });

  test('care plan builder: a plan created on a phone is stored and comes back after reload', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    const stamp = Date.now();
    const title = `Review plan ${stamp}`;
    const patientName = `Plan PROBE-${stamp}`;

    await openApp(page);
    await fromMenu(page, 'Care Plans');
    await expect(page.getByRole('heading', { name: 'Care Plan Builder' })).toBeVisible();
    await noSidewaysScroll(page);

    await page.getByRole('button', { name: 'New Plan' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Create Care Plan' })).toBeVisible();
    // The dialog kept a two- and three-column grid at 393px; the date field was cut off.
    await noSidewaysScroll(page);
    await dialog.locator('input').first().fill(patientName);
    await dialog.getByPlaceholder('e.g. Diabetes Management').fill(title);
    await dialog.getByPlaceholder('Goal description').fill('Walk 20 minutes a day');
    await dialog.getByRole('button', { name: 'Add', exact: true }).first().click();
    await dialog.getByPlaceholder('Details').fill('Start metformin 500 mg');
    await dialog.getByRole('button', { name: 'Add', exact: true }).nth(1).click();
    await dialog.getByRole('button', { name: 'Create Care Plan' }).click();
    await expect(page.getByText('Care plan created').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(title)).toBeVisible();
    await noSidewaysScroll(page);

    await reloadTo(page, 'Care Plans');
    await expect(page.getByText(title)).toBeVisible({ timeout: 15_000 });
  });
});
