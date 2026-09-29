import { type Page } from '@playwright/test';
import { test, expect, listName, signInAs, apiSession, ACCEPTANCE_ACCOUNTS } from './fixtures';

/**
 * A browser in a different time zone from the clinic.
 *
 * The pilot-acceptance dry run asks for one (docs/pilot-acceptance.md), and
 * nothing else in the suite runs anywhere but the machine's own zone, which on
 * CI is UTC. The bugs this catches have all happened here: a date of birth read
 * as UTC midnight shows a day early west of Greenwich, an insurance date moved
 * back a day on every save, and a time typed into the schedule is meaningless
 * unless it is the clinic's.
 *
 * Honolulu is six hours behind Toronto in summer and five in winter, with no
 * daylight saving of its own. Far enough that an hour, and for part of every
 * clinic day the date, differs; west of UTC, which is the side a UTC-midnight
 * parse gets wrong.
 *
 * What is asserted is the stored value where one exists, read back through the
 * API, not only what is on screen: a time written and displayed through the
 * same mistake looks right in the browser that made it.
 */

const CLINIC_TIME_ZONE = process.env.VITE_CLINIC_TIME_ZONE || 'America/Toronto';
const BROWSER_TIME_ZONE = 'Pacific/Honolulu';

/** Intl in the clinic's zone. Spaces normalised: ICU puts a narrow no-break space before "PM". */
function inClinic(date: Date, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: CLINIC_TIME_ZONE, ...options })
    .format(date)
    .replace(/\s+/g, ' ');
}
const clinicDay = (date: Date) => inClinic(date, { year: 'numeric', month: '2-digit', day: '2-digit' });
const clinicClock = (date: Date) => inClinic(date, { hour: 'numeric', minute: '2-digit' });

async function openPatients(page: Page) {
  await page.getByRole('button', { name: 'Patients' }).first().click();
}

test('a browser six hours behind the clinic reads and writes clinic dates and times', async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ timezoneId: BROWSER_TIME_ZONE, locale: 'en-US' });
  const page = await context.newPage();
  try {
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await signInAs(page, ACCEPTANCE_ACCOUNTS.acceptance);
    // The premise, checked: a spec that silently ran in UTC would prove nothing.
    expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe(BROWSER_TIME_ZONE);
    const api = await apiSession(page);

    // ---- a date of birth: typed, stored, shown, and saved again -------------
    // The first of a month, so a day lost anywhere lands in another month and
    // cannot be mistaken for the right answer.
    const patient = { first: 'Zone', last: `Honolulu-${Math.random().toString(36).slice(2, 9)}` };
    await openPatients(page);
    await page.getByRole('button', { name: 'Add Patient' }).first().click();
    await page.locator('#firstName').fill(patient.first);
    await page.locator('#lastName').fill(patient.last);
    await page.locator('#dob').fill('1990-03-01');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(listName(patient)).first()).toBeVisible({ timeout: 15_000 });

    const readPatient = async () =>
      (await api.rows<{ id: string; date_of_birth: string }>(
        `patients?select=id,date_of_birth&last_name=eq.${encodeURIComponent(patient.last)}`,
      ))[0];
    const stored = await readPatient();
    expect(stored?.date_of_birth).toBe('1990-03-01');

    // Saving an unchanged chart must not move the date. This is the save that
    // used to take a day off every time.
    await page.getByText(listName(patient)).first().click();
    await expect(page.locator('#dob')).toHaveValue('1990-03-01', { timeout: 15_000 });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(/saved|updated/i).first()).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => (await readPatient())?.date_of_birth).toBe('1990-03-01');

    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    await openPatients(page);
    await page.getByText(listName(patient)).first().click();
    await expect(page.locator('#dob')).toHaveValue('1990-03-01', { timeout: 15_000 });

    // ---- the schedule: the clinic's day, and a time in the clinic's zone -----
    await page.getByRole('button', { name: 'Daily Schedule' }).first().click();
    await expect(page.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });
    // The clinic's date, not the browser's. Between midnight and 6 a.m. in
    // Toronto, Honolulu is still on the day before.
    const heading = inClinic(new Date(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    await expect(page.getByText(`${heading} · ${CLINIC_TIME_ZONE}`)).toBeVisible();

    await page.getByRole('button', { name: 'New Appointment' }).click();
    await page.getByText('Choose a patient...', { exact: true }).click();
    await page.getByRole('option', { name: listName(patient) }).click();
    await page.locator('#book-time').click();
    await page.getByRole('option', { name: '3:00 PM', exact: true }).click();
    await page.getByRole('button', { name: 'Book Appointment' }).click();
    const displayName = `${patient.first} ${patient.last}`;
    await expect(page.getByText(displayName).first()).toBeVisible({ timeout: 15_000 });

    // Stored as 3 p.m. in the clinic, today in the clinic. Read as browser time
    // it would be 9 p.m. in Toronto; stored from the browser's calendar it could
    // be yesterday.
    const [appointment] = await api.rows<{ scheduled_at: string }>(
      `appointments?select=scheduled_at&patient_id=eq.${stored!.id}`,
    );
    expect(appointment).toBeTruthy();
    const scheduled = new Date(appointment!.scheduled_at);
    expect(clinicClock(scheduled)).toBe('3:00 PM');
    expect(clinicDay(scheduled)).toBe(clinicDay(new Date()));

    // ---- check-in: arrival is the clinic's clock, not the browser's --------
    const row = page
      .locator('div')
      .filter({ has: page.getByRole('button', { name: displayName, exact: true }) })
      .filter({ has: page.getByRole('button', { name: 'Check In' }) })
      .last();
    const before = clinicClock(new Date());
    await row.getByRole('button', { name: 'Check In' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(`3:00 PM ${CLINIC_TIME_ZONE}`)).toBeVisible();
    const arrived = (await dialog.getByText('Arrived:').locator('xpath=following-sibling::span').textContent())?.replace(/\s+/g, ' ');
    const after = clinicClock(new Date());
    expect([before, after]).toContain(arrived);

    await dialog.getByRole('button', { name: 'Confirm Check-In' }).click();
    await expect(page.getByText(`${displayName} has been checked in.`, { exact: true })).toBeVisible({ timeout: 15_000 });

    // And the stored instant is now, not six hours either side of it.
    const readCheckIn = async () =>
      (await api.rows<{ checked_in_at: string | null }>(
        `appointments?select=checked_in_at&patient_id=eq.${stored!.id}`,
      ))[0]?.checked_in_at ?? null;
    await expect.poll(readCheckIn).not.toBeNull();
    expect(Math.abs(Date.parse((await readCheckIn())!) - Date.now())).toBeLessThan(5 * 60_000);
  } finally {
    await context.close();
  }
});
