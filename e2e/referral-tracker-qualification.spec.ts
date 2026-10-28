import { test, expect, openApp, listName, openTool, apiSession } from './fixtures';

/**
 * The referral tracker is unreviewed and is not in the pilot build.
 * This walkthrough checks the chart binding and that opening the screen,
 * reloading, and not choosing a status does not mark a referral sent.
 * It does not promote the screen into the pilot.
 */
test.describe('referral tracker qualification @full-surface', () => {
  test('a chart-bound referral stays unsent when the tracker is opened and reloaded', async ({ alicePage: page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    const patient = { first: 'Tracked', last: `REF-${Date.now()}` };
    // Other specs address letters to "Dr. Synthetic" too, and the tracker
    // lists every referral the clinician has.
    const specialist = `Dr. Synthetic ${patient.last}`;

    await openApp(page);
    await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
    await page.getByRole('button', { name: 'Add Patient', exact: true }).first().click();
    await page.locator('#firstName').fill(patient.first);
    await page.locator('#lastName').fill(patient.last);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(listName(patient)).first()).toBeVisible();

    await openTool(page, 'Referral Tracking');
    await expect(page.getByRole('heading', { name: 'Referral Tracking' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Copy', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Print', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: 'New Referral' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox').first().click();
    await page.getByRole('option', { name: listName(patient) }).click();
    await dialog.locator('input').nth(0).fill(specialist);
    await dialog.locator('input').nth(1).fill('Cardiology');
    await dialog.locator('textarea').nth(0).fill('Synthetic exertional tightness.');
    await dialog.getByRole('button', { name: 'Create Referral' }).click();
    await expect(page.getByText('Referral created')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(specialist, { exact: true })).toBeVisible();

    await page.reload();
    await openTool(page, 'Referral Tracking');
    await expect(page.getByText(specialist, { exact: true })).toBeVisible({ timeout: 15_000 });

    const api = await apiSession(page);
    const [chart] = await api.rows<{ id: string }>(
      `patients?select=id&last_name=eq.${patient.last}&first_name=eq.${patient.first}`,
    );
    const rows = await api.rows<{ patient_id: string; patient_name: string; status: string; sent_at: string | null }>(
      `referrals?select=patient_id,patient_name,status,sent_at&patient_id=eq.${chart!.id}`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.patient_id).toBe(chart!.id);
    expect(rows[0]?.patient_name).toBe(`${patient.first} ${patient.last}`);
    expect(rows[0]?.status).toBe('pending');
    expect(rows[0]?.sent_at).toBeNull();
  });
});
