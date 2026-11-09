import { type Page } from '@playwright/test';
import { test, expect, PATIENTS, openApp, openTool, apiSession, signIn } from './fixtures';

/**
 * Annual exams, e-consults and group visits — three screens that are NOT in
 * the pilot surface (VIEW_READINESS: unreviewed). Tagged @full-surface so they
 * run against the VITE_ENABLE_ALL_VIEWS build.
 *
 * Each test reads back what it wrote through the API, because a value written
 * and displayed through the same mistake looks right on screen.
 */

const optionName = (p: { first: string; last: string }) => `${p.first} ${p.last}`;
const [margaret, desmond] = PATIENTS.alice;
const run = Date.now().toString(36);

/** A calendar day unlikely to collide with an earlier run's exam on the same patient. */
function uniqueExamDay(): { iso: string; label: string } {
  const month = 1 + (Date.now() % 12);
  const day = 1 + (Math.floor(Date.now() / 1000) % 28);
  const iso = `2027-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const label = new Date(2027, month - 1, day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return { iso, label };
}

async function pickOption(page: Page, trigger: ReturnType<Page['getByRole']>, name: string) {
  await trigger.click();
  await page.getByRole('option', { name, exact: true }).click();
}

// West of Greenwich, where `new Date('YYYY-MM-DD')` shows the day before.
// alicePage comes from a context shared across specs, which
// test.use({ timezoneId }) never reaches, so the date test signs in once in
// its own Toronto context.

test.describe('practice modules', () => {
  test('annual exam keeps its chosen date, checklist ticks and notes @full-surface', async ({ browser }) => {
    const context = await browser.newContext({ timezoneId: 'America/Toronto' });
    const page = await context.newPage();
    try {
      await signIn(page, 'alice');
      const { iso, label } = uniqueExamDay();
      const note = `Colon screening discussed ${run}`;

      // The date check only means something west of Greenwich.
      expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe('America/Toronto');
      await openTool(page, 'Annual Exams');
      await page.getByRole('button', { name: 'Start Exam' }).click();
      const dialog = page.getByRole('dialog');
      await pickOption(page, dialog.getByRole('combobox').first(), optionName(margaret));
      await dialog.getByLabel('Exam date').fill(iso);
      await dialog.getByRole('button', { name: 'Start Exam' }).click();

      // The date shown is the date picked — not the evening before.
      const card = page.locator('div').filter({ hasText: `Exam date ${label}` })
        .filter({ has: page.getByRole('button', { name: 'Complete Exam' }) }).last();
      await expect(card).toBeVisible();
      await card.getByRole('checkbox').first().click();
      await card.getByPlaceholder(/Exam notes/).fill(note);
      await page.getByRole('heading', { name: 'Annual & Periodic Exams' }).click(); // blur saves notes

      const api = await apiSession(page);
      await expect.poll(async () => {
        const rows = await api.rows<{ exam_date: string; notes: string; preventive_items: { done: boolean }[] }>(
          `health_exams?select=exam_date,notes,preventive_items&notes=eq.${encodeURIComponent(note)}`);
        return rows[0] ? { date: rows[0].exam_date.slice(0, 10), done: rows[0].preventive_items.filter(i => i.done).length } : null;
      }).toEqual({ date: iso, done: 1 });
    } finally {
      await context.close();
    }
  });

  test('a closed, billed e-consult stays closed and keeps its thread readable @full-surface', async ({ alicePage: page }) => {
    const question = `Apixaban at eGFR 38? ${run}`;
    const answer = `Apixaban 5 mg BID remains appropriate ${run}`;

    await openApp(page);
    await openTool(page, 'E-Consults');
    await page.getByRole('button', { name: 'New E-Consult' }).click();
    const dialog = page.getByRole('dialog');
    await pickOption(page, dialog.getByRole('combobox').nth(0), optionName(margaret));
    await dialog.getByRole('combobox').nth(1).click();
    await page.getByRole('option').first().click();
    await dialog.getByLabel('Clinical question').fill(question);
    await dialog.getByRole('button', { name: 'Create' }).click();

    // The list preview also contains the question. Assert the opened thread's
    // first message, not an arbitrary match that races the list refresh.
    const thread = page.locator('section').filter({ has: page.getByPlaceholder(/Write a reply/) });
    await expect(thread.getByText(question, { exact: true })).toBeVisible();
    await page.getByPlaceholder(/Write a reply/).fill(answer);
    await page.getByRole('button', { name: 'Record specialist answer' }).click();
    await expect(page.getByText(answer)).toBeVisible();

    await page.getByRole('button', { name: 'Close & Bill' }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Close & Bill' }).click();

    // Read-only once closed: a reply would flip it back to answered/awaiting.
    await expect(page.getByText('This e-consult is closed.', { exact: false })).toBeVisible();
    await expect(page.getByPlaceholder(/Write a reply/)).toHaveCount(0);
    await expect(page.getByText(answer)).toBeVisible();

    const api = await apiSession(page);
    const [row] = await api.rows<{ status: string; billed_code: string | null }>(
      `econsults?select=status,billed_code&clinical_question=eq.${encodeURIComponent(question)}`);
    // Alice practises in Ontario: the default is the OHIP code, never US CPT 99446.
    expect(row).toEqual({ status: 'closed', billed_code: 'K738' });
  });

  test('group visit roster, attendance and shared note persist @full-surface', async ({ alicePage: page }) => {
    const title = `Diabetes group ${run}`;
    const note = `Foot care and A1c targets ${run}`;

    await openApp(page);
    await openTool(page, 'Group Visits');
    await page.getByRole('button', { name: 'New Session' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Session title').fill(title);
    await dialog.getByLabel('Date').fill('2027-02-12');
    await dialog.getByLabel('Time').fill('14:30');
    await dialog.getByRole('button', { name: 'Create Session' }).click();

    await page.getByText(title).first().click();
    await expect(page.getByText('Feb 12, 2027 at 2:30 PM · 0 on roster')).toBeVisible();
    const roster = page.getByLabel('Add patient to roster');
    for (const p of [margaret, desmond]) {
      await roster.selectOption({ label: optionName(p) });
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(page.getByRole('button', { name: `Remove ${optionName(p)} from roster` })).toBeVisible();
    }
    await page.getByRole('checkbox').first().click();
    await page.getByLabel('Shared session note').fill(note);
    await page.getByText('Roster & attendance').click(); // blur saves the note

    const api = await apiSession(page);
    await expect.poll(async () => {
      const [visit] = await api.rows<{ id: string; shared_note: string | null }>(
        `group_visits?select=id,shared_note&title=eq.${encodeURIComponent(title)}`);
      if (!visit) return null;
      const attendees = await api.rows<{ attended: boolean }>(
        `group_visit_attendees?select=attended&group_visit_id=eq.${visit.id}`);
      return { note: visit.shared_note, roster: attendees.length, attended: attendees.filter(a => a.attended).length };
    }).toEqual({ note, roster: 2, attended: 1 });
  });

  test("another clinician sees none of these records @full-surface", async ({ bobPage: page }) => {
    const api = await apiSession(page);
    for (const table of ['health_exams', 'econsults', 'econsult_messages', 'group_visits', 'group_visit_attendees']) {
      const rows = await api.rows<{ id: string }>(`${table}?select=id`);
      expect(rows, table).toEqual([]);
    }
    await openApp(page);
    await openTool(page, 'Annual Exams');
    await expect(page.getByText(optionName(margaret))).toHaveCount(0);
  });
});
