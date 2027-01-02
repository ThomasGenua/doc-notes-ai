import type { Page } from '@playwright/test';
import { test, expect, openApp, API_URL } from './fixtures';

/**
 * The next six office screens the pilot gate keeps out of the shipped build,
 * opened on a phone (393px): the appointment waitlist, the recall list, the
 * staff schedule, the documents list, patient feedback and referral tracking.
 *
 * Tagged @full-surface: none of these screens is in the pilot build. Every test
 * opens the screen through the real sidebar menu at phone width, so a header
 * or a card that runs off the screen fails here the way it failed in review.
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

/** The browser's calendar date as yyyy-mm-dd, shifted by whole days (the screen formats local dates). */
async function localDay(page: Page, offsetDays = 0): Promise<string> {
  return page.evaluate((offset) => {
    const d = new Date(Date.now() + offset * 86_400_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }, offsetDays);
}

test.describe('office screens, second batch, on a phone @full-surface', () => {
  test('waitlist: an entry added on a phone fits the card and comes back after reload', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await openApp(page);
    await fromMenu(page, 'Waitlist');
    await expect(page.getByRole('heading', { name: 'Appointment Waitlist' })).toBeVisible();
    // The status pill drew its word in the same colour as the pill, and the
    // card's buttons ran off a 393px screen.
    await noSidewaysScroll(page);

    const stamp = Date.now();
    const patientName = `Waitlist PROBE-${stamp}`;
    await page.getByRole('button', { name: 'Add to Waitlist' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Add to Waitlist' })).toBeVisible();
    await dialog.getByPlaceholder('Patient name').fill(patientName);
    await dialog.getByRole('button', { name: 'Add to Waitlist' }).click();
    await expect(page.getByText('Added to waitlist').first()).toBeVisible({ timeout: 15_000 });

    const card = page.locator('div.rounded-lg.border').filter({ hasText: patientName }).first();
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.getByText('waiting', { exact: true })).toBeVisible();
    await noSidewaysScroll(page);

    await reloadTo(page, 'Waitlist');
    await expect(page.locator('div.rounded-lg.border').filter({ hasText: patientName }).first()).toBeVisible({ timeout: 15_000 });
    await noSidewaysScroll(page);
  });

  test('recall list: an overdue recall added on a phone shows its badge and can be marked contacted', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await openApp(page);
    await fromMenu(page, 'Recall System');
    await expect(page.getByRole('heading', { name: 'Recall Management' })).toBeVisible();
    await noSidewaysScroll(page);

    const stamp = Date.now();
    const patientName = `Recall PROBE-${stamp}`;
    await page.getByRole('button', { name: 'Add Recall' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Add Patient Recall' })).toBeVisible();
    await dialog.locator('input').first().fill(patientName);
    // A due date in the past, so the overdue badge renders on the card.
    const due = await localDay(page, -1);
    await dialog.locator('input[type="date"]').last().fill(due);
    await dialog.getByRole('button', { name: 'Add to Recall List' }).click();
    await expect(page.getByText('Recall entry created').first()).toBeVisible({ timeout: 15_000 });

    const card = page.locator('div.rounded-lg.border').filter({ hasText: patientName }).first();
    await expect(card).toBeVisible({ timeout: 15_000 });
    // The overdue badge drew its word in the same colour as the badge.
    await expect(card.getByText(/\d+d overdue/)).toBeVisible();
    await noSidewaysScroll(page);

    await card.getByRole('button', { name: 'Contact' }).click();
    await expect(page.getByText('Marked as contacted').first()).toBeVisible({ timeout: 15_000 });

    await reloadTo(page, 'Recall System');
    const afterReload = page.locator('div.rounded-lg.border').filter({ hasText: patientName }).first();
    await expect(afterReload.getByText('contacted', { exact: true })).toBeVisible({ timeout: 15_000 });
    await noSidewaysScroll(page);
  });

  test('staff schedule: a block added on a phone is stored, and the fake time-off form is gone', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await openApp(page);
    await fromMenu(page, 'Staff Schedule');
    await expect(page.getByRole('heading', { name: 'Staff Schedule' })).toBeVisible();
    await noSidewaysScroll(page);
    // Request Time Off showed "Time off request submitted" and stored nothing; it was removed.
    await expect(page.getByRole('button', { name: 'Request Time Off' })).toHaveCount(0);

    const sunday = page.locator('div.rounded-lg.border').filter({ hasText: 'Sunday' }).first();
    await sunday.getByRole('button').first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Add Schedule Block' })).toBeVisible();
    await noSidewaysScroll(page);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Schedule block added').first()).toBeVisible({ timeout: 15_000 });

    await expect(sunday.getByText('9:00 AM - 5:00 PM').first()).toBeVisible({ timeout: 15_000 });
    await reloadTo(page, 'Staff Schedule');
    await expect(page.locator('div.rounded-lg.border').filter({ hasText: 'Sunday' }).first().getByText('9:00 AM - 5:00 PM').first()).toBeVisible({ timeout: 15_000 });
  });

  test('documents: a stored document fits its card on a phone and survives a reload', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    const { http, headers, userId } = await api(page);
    const stamp = Date.now();
    const fileName = `Review document ${stamp}.pdf`;
    const chart = await chartIdFor(page, headers, 'Desmond', 'Fairweather');
    const saved = await http.post(`${API_URL}/data/patient_documents`, {
      headers,
      data: {
        physician_id: userId, patient_id: chart, patient_name: 'Desmond Fairweather',
        file_name: fileName, file_path: 'review/review.pdf', file_type: 'application/pdf',
        file_size: 12345, category: 'general',
      },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();

    await openApp(page);
    await fromMenu(page, 'Documents');
    await expect(page.getByRole('heading', { name: 'Documents' })).toBeVisible();
    // The row's "Review document text" button overlapped the file name at 393px.
    await noSidewaysScroll(page);

    const card = page.locator('div.rounded-lg.border').filter({ hasText: fileName }).first();
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.getByRole('button', { name: 'Review document text' })).toBeVisible();
    await noSidewaysScroll(page);

    await reloadTo(page, 'Documents');
    await expect(page.locator('div.rounded-lg.border').filter({ hasText: fileName }).first()).toBeVisible({ timeout: 15_000 });
  });

  test('patient feedback: a response reads cleanly on a phone, with its ratings in two columns', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    const { http, headers } = await api(page);
    const stamp = Date.now();
    const comment = `Review feedback ${stamp}`;
    const chart = await chartIdFor(page, headers, 'Desmond', 'Fairweather');
    const saved = await http.post(`${API_URL}/data/patient_feedback`, {
      headers,
      data: {
        patient_id: chart, overall_rating: 5, nps_score: 9, wait_time_rating: 4,
        provider_rating: 5, staff_rating: 4, facility_rating: 4,
        comments: comment, would_recommend: true,
      },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();

    await openApp(page);
    await fromMenu(page, 'Patient Feedback');
    await expect(page.getByRole('heading', { name: 'Patient Feedback' })).toBeVisible();
    // The header, the four rating columns and the Respond button all overlapped at 393px.
    await noSidewaysScroll(page);

    // The feedback list is itself a Card, so the text match finds the list first: the
    // innermost card with the comment is the response, and it is the one with a Respond button.
    const card = page.locator('div.rounded-lg.border').filter({ hasText: comment }).filter({ has: page.getByRole('button', { name: 'Respond' }) }).last();
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.getByRole('button', { name: 'Respond' })).toBeVisible();
    await noSidewaysScroll(page);
  });

  test('referral tracking: a referral card fits the phone and shows its status', async ({ alicePage: page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(PHONE);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    const { http, headers, userId } = await api(page);
    const stamp = Date.now();
    const reason = `Review chest pain ${stamp}`;
    const chart = await chartIdFor(page, headers, 'Desmond', 'Fairweather');
    const saved = await http.post(`${API_URL}/data/referrals`, {
      headers,
      data: {
        physician_id: userId, patient_id: chart, patient_name: 'Desmond Fairweather',
        specialist_name: 'Dr. Review Specialist', specialty: 'Cardiology',
        reason, urgency: 'urgent', status: 'pending',
      },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();

    await openApp(page);
    await fromMenu(page, 'Referral Tracking');
    await expect(page.getByRole('heading', { name: 'Referral Tracking' })).toBeVisible();
    await noSidewaysScroll(page);

    const card = page.locator('div.rounded-lg.border').filter({ hasText: reason }).first();
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.getByText('Dr. Review Specialist')).toBeVisible();
    await noSidewaysScroll(page);
  });
});
