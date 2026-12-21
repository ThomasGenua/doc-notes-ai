import { test, expect, PHYSICIANS, openApp, API_URL } from './fixtures';
import { UI_LANGUAGES, type Language } from '../src/lib/uiLanguage';
import { uiMessage } from '../src/lib/uiMessages';

/**
 * The signed-in clinic day, on a phone, in each interface language.
 *
 * languages.spec.ts covers the unauthenticated surfaces (sign-in and the
 * practice encounter) at 390px. This is the other half: a real session, the
 * bottom tab bar, the notes and patients screens and the settings drawer —
 * the screens a clinician actually thumbs through between patients — switched
 * through the same selector they would use, in the shell, and switched back.
 *
 * Two things are asserted that are easy to get wrong and hard to see:
 *
 *   1. The language change is INTERFACE ONLY. The scribe's encounter and note
 *      language preferences are untouched, and nothing clinical is written —
 *      no request leaves the page except reads. A language switch that
 *      quietly re-saved a preference, or that sent a patient note anywhere,
 *      would pass every visual check.
 *   2. Nothing overflows sideways at 393px in CJK or in the long Romance
 *      strings. A label that wraps is fine; a page that scrolls horizontally
 *      on a phone is not.
 *
 * Every test restores English before it ends, in `finally`. The suite shares
 * one signed-in context per clinician, and the language is persisted in it —
 * a test that left Japanese behind would fail every spec after it on a
 * screen that is behaving exactly as designed.
 */

const PHONE = { width: 393, height: 851 };

/** Resolves once no API request has been in flight for `quietMs`, or after `timeoutMs`. */
async function apiQuiet(page: import('@playwright/test').Page, quietMs = 750, timeoutMs = 15_000) {
  const api = (r: import('@playwright/test').Request) => new URL(r.url()).origin === new URL(API_URL).origin;
  let inflight = 0;
  let last = Date.now();
  const started = (r: import('@playwright/test').Request) => {
    if (!api(r)) return;
    inflight += 1;
    last = Date.now();
  };
  // Clamped at zero: a request already in flight when this began ends here too.
  const ended = (r: import('@playwright/test').Request) => {
    if (!api(r)) return;
    inflight = Math.max(0, inflight - 1);
    last = Date.now();
  };
  page.on('request', started);
  page.on('requestfinished', ended);
  page.on('requestfailed', ended);
  try {
    const deadline = Date.now() + timeoutMs;
    while ((inflight > 0 || Date.now() - last < quietMs) && Date.now() < deadline) {
      await page.waitForTimeout(100);
    }
  } finally {
    page.off('request', started);
    page.off('requestfinished', ended);
    page.off('requestfailed', ended);
  }
}

/** The selector in the sidebar drawer; its label is itself translated. */
async function chooseLanguage(page: import('@playwright/test').Page, from: Language, to: Language) {
  await page.getByRole('button', { name: uiMessage(from, 'Open menu') }).click();
  const select = page.getByRole('combobox', { name: uiMessage(from, 'Interface language') });
  await expect(select).toBeVisible();
  await select.selectOption(to);
  await expect(page.locator('html')).toHaveAttribute('lang', to);
  // Close the drawer. Escape is the sheet's own close; the overlay is gone
  // once the combobox in the new language is no longer visible.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('combobox', { name: uiMessage(to, 'Interface language') })).toBeHidden();
}

for (const { code } of UI_LANGUAGES) {
  if (code === 'en') continue;

  test(`${code}: the phone shell, notes and settings follow the interface language and nothing else`, async ({
    alicePage: page,
  }) => {
    await page.setViewportSize(PHONE);
    await openApp(page);
    // The dashboard writes on its own after first paint (useClinicalAlerts
    // inserts an alert for an abnormal vital, fire-and-forget). Measured from
    // here, that write was charged to the language switch.
    await apiQuiet(page);

    // What the switch is allowed to touch, measured rather than assumed.
    const before = await page.evaluate(() => localStorage.getItem('scribe_preferences_v1'));
    const writes: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).origin === new URL(API_URL).origin && request.method() !== 'GET') {
        writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
      }
    });

    try {
      await chooseLanguage(page, 'en', code);

      // The tab bar, every label.
      const nav = page.getByRole('navigation', { name: uiMessage(code, 'Clinic') });
      await expect(nav).toBeVisible();
      for (const label of ['Today', 'Schedule', 'Consult', 'Notes', 'AI']) {
        await expect(nav.getByRole('button', { name: uiMessage(code, label), exact: true })).toBeVisible();
      }

      // The dashboard greeting carries the clinician's name unchanged inside
      // the translated frame.
      await expect(
        page.getByText(uiMessage(code, 'Welcome back, Dr. {name}', { name: PHYSICIANS.alice.fullName })),
      ).toBeVisible();

      await nav.getByRole('button', { name: uiMessage(code, 'Notes'), exact: true }).click();
      await expect(page.getByRole('heading', { name: uiMessage(code, 'Clinical Notes') })).toBeVisible();

      // Patients is not a tab; the drawer reaches it.
      await page.getByRole('button', { name: uiMessage(code, 'Open menu') }).click();
      await page.getByRole('button', { name: uiMessage(code, 'Patients'), exact: true }).click();
      await expect(page.getByRole('heading', { name: uiMessage(code, 'Patient Database') })).toBeVisible();
      // Patient names are records, not interface. Still their own words.
      await expect(page.getByText('Adeyemi, Margaret')).toBeVisible();

      // Settings, through the drawer, in the new language.
      await page.getByRole('button', { name: uiMessage(code, 'Open menu') }).click();
      await page.getByRole('button', { name: uiMessage(code, 'Settings'), exact: true }).click();
      await expect(page.getByRole('heading', { name: uiMessage(code, 'Profile Settings') })).toBeVisible();
      await expect(page.getByText(uiMessage(code, 'Manage your account and preferences'))).toBeVisible();

      // The whole way through: no sideways scroll on a phone.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      // Interface only. The scribe's own language settings are exactly as
      // they were, and nothing was written anywhere.
      expect(await page.evaluate(() => localStorage.getItem('scribe_preferences_v1'))).toBe(before);
      expect(writes).toEqual([]);

      // It survives a reload, which is the difference between a state and a
      // preference. The reload lands on the dashboard — the current view is
      // not in the URL — so that is what is checked, in the language.
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('lang', code);
      await expect(page.getByRole('heading', { name: uiMessage(code, 'Dashboard') })).toBeVisible({ timeout: 20_000 });
      await expect(
        page.getByText(uiMessage(code, 'Welcome back, Dr. {name}', { name: PHYSICIANS.alice.fullName })),
      ).toBeVisible();
    } finally {
      await chooseLanguage(page, code, 'en');
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    }
  });
}

test('a note keeps its own language when the interface changes', async ({ alicePage: page }) => {
  // The claim in one screen: the frame around a note translates; the note
  // does not. The follow-up panel's warning about what closing a reminder
  // does not mean is interface; the note's text and the patient's name are
  // the record, and they are not passed to the catalog at all.
  // The note is written at desktop width, where the notes screen offers
  // "New Note" as a button; the phone pass starts once it exists.
  await page.setViewportSize({ width: 1280, height: 900 });
  await openApp(page);
  await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
  await page.getByRole('button', { name: 'New Note' }).first().click();
  await page.locator('#note-patient').click();
  await page.getByRole('option', { name: 'Adeyemi, Margaret' }).click();
  const complaint = `Mobile language ${Math.random().toString(36).slice(2, 8)}`;
  await page.locator('#chiefComplaint').fill(complaint);
  await page.locator('#notes').fill('PLAN: review in two weeks. Patient declined the flu vaccine today.');
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });

  await page.setViewportSize(PHONE);
  try {
    await chooseLanguage(page, 'en', 'ja');
    const jaNav = page.getByRole('navigation', { name: uiMessage('ja', 'Clinic') });
    await jaNav.getByRole('button', { name: uiMessage('ja', 'Notes'), exact: true }).click();
    await page.getByRole('button').filter({ hasText: complaint }).first().click();

    // Interface in Japanese…
    await expect(page.getByRole('button', { name: uiMessage('ja', 'Save Note') })).toBeVisible({ timeout: 15_000 });
    // …the record exactly as it was typed, in English, and marked as not
    // being in the interface's language.
    const body = page.locator('#notes');
    await expect(body).toHaveValue('PLAN: review in two weeks. Patient declined the flu vaccine today.');
    await expect(body).not.toHaveAttribute('lang', 'ja');
    // The complaint is a field value, exactly as typed; its label is Japanese.
    await expect(page.locator('#chiefComplaint')).toHaveValue(complaint);
    await expect(page.getByText(uiMessage('ja', 'Chief Complaint'), { exact: true })).toBeVisible();
    // Exact patient identity, not the translated "notes for" heading that also
    // contains this name. Keep strict uniqueness instead of choosing .first().
    await expect(page.getByText('Margaret Adeyemi', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await chooseLanguage(page, 'ja', 'en');
  }
});
