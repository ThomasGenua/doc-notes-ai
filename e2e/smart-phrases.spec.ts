import { test, expect, PATIENTS, listName, openApp, apiSession } from './fixtures';

/**
 * Smart phrases and the sign bar, through the real API and Postgres.
 *
 * Asserted: a starter shortcut expands with its first blank selected; a note
 * with "***" left cannot be signed; once filled it signs from the keyboard;
 * a doctor's own shortcut is saved, expands, and is invisible to another doctor.
 */

const run = Date.now().toString(36);

test.describe('smart phrases', () => {
  test('a starter phrase expands, blanks block signing, and the filled note signs', async ({ alicePage: page }) => {
    const complaint = `E2E smart phrase ${run}`;
    await openApp(page);
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await page.getByRole('button', { name: 'New Note' }).first().click();
    await page.locator('#note-patient').click();
    await page.getByRole('option', { name: listName(PATIENTS.alice[0]) }).click();
    await page.locator('#chiefComplaint').fill(complaint);

    const notes = page.locator('#notes');
    await notes.click();
    await page.keyboard.type('.normalpe');
    await page.keyboard.press('Space');
    await expect(notes).toHaveValue(/^Examination performed: \*\*\*\nFindings observed: \*\*\*\s*$/);

    await page.getByRole('button', { name: 'Save Note' }).click();
    await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button').filter({ hasText: complaint }).first().click();

    const bar = page.getByRole('region', { name: 'Sign this note' });
    await expect(bar).toContainText('2 blanks (***) to fill before signing');
    await bar.getByRole('button', { name: 'Review & sign' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('alert')).toContainText('There are 2 unfilled blanks');
    await dialog.getByRole('checkbox').click();
    await expect(dialog.getByRole('button', { name: 'Sign and lock' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Go to first blank' }).click();
    await expect(dialog).toBeHidden();

    await expect(notes).toBeFocused();
    await page.keyboard.type('Inspection of left wrist');
    await page.keyboard.press('F2');
    await page.keyboard.type('Small dorsal bruise');
    await expect(notes).toHaveValue(/Examination performed: Inspection of left wrist\nFindings observed: Small dorsal bruise/);
    await expect(bar).not.toContainText('blank');

    await page.keyboard.press('Control+Enter');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await dialog.getByRole('checkbox').click();
    await dialog.getByRole('button', { name: 'Sign and lock' }).click();
    await expect(dialog).toBeHidden({ timeout: 15_000 });

    const api = await apiSession(page);
    const [saved] = await api.rows<{ status: string; notes: string }>(
      `patient_notes?select=status,notes&chief_complaint=eq.${encodeURIComponent(complaint)}`,
    );
    expect(saved!.status).toBe('approved');
    expect(saved!.notes).toContain('Findings observed: Small dorsal bruise');
    expect(saved!.notes).not.toContain('***');
  });

  test("a doctor's own phrase is saved, expands, and another doctor cannot see it", async ({ alicePage: page, bobPage }) => {
    const trigger = `.e2e${run}`.slice(0, 24);
    const text = `COPD stable ${run}, inhaler technique reviewed.`;
    await openApp(page);
    await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
    await page.getByRole('button', { name: 'New Note' }).first().click();

    await page.getByRole('button', { name: 'Smart phrases' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'New shortcut' }).click();
    await dialog.getByLabel('Shortcut').fill(trigger);
    await dialog.getByLabel('Expands into').fill(text);
    await dialog.getByRole('button', { name: 'Save shortcut' }).click();
    await expect(dialog.getByText(trigger, { exact: true })).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press('Escape');

    const notes = page.locator('#notes');
    await notes.click();
    await page.keyboard.type(`Assessment: ${trigger}`);
    await page.keyboard.press('Tab');
    await expect(notes).toHaveValue(`Assessment: ${text}`);

    const alice = await apiSession(page);
    const mine = await alice.rows<{ trigger: string; expansion: string }>(`smart_phrases?select=trigger,expansion&trigger=eq.${trigger}`);
    expect(mine).toEqual([{ trigger, expansion: text }]);

    await openApp(bobPage);
    const bob = await apiSession(bobPage);
    expect(await bob.rows(`smart_phrases?select=id&trigger=eq.${trigger}`)).toHaveLength(0);
  });
});
