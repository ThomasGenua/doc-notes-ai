import { test, expect, openApp, API_URL, PATIENTS } from './fixtures';

/**
 * A signed note can start a referral without opening Finish this visit.
 * The letter takes the complaint and leaves the plan out. Starting it does
 * not save or send the letter.
 */
test('a signed note starts a referral without opening the visit guide', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const stamp = Date.now();
  const complaint = `Referral complaint ${stamp}`;
  const plan = `Private plan ${stamp}`;
  const margaret = PATIENTS.alice[0];

  const http = page.context().request;
  const refreshed = await http.post(`${API_URL}/auth/refresh`);
  expect(refreshed.ok()).toBeTruthy();
  const session = (await refreshed.json()) as { accessToken: string; user: { id: string } };
  const headers = { Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };
  const charts = await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${margaret.last}&first_name=eq.${margaret.first}`, { headers });
  expect(charts.ok()).toBeTruthy();
  const [chart] = (await charts.json()) as Array<{ id: string }>;
  const saved = await http.post(`${API_URL}/data/patient_notes`, {
    headers,
    data: {
      physician_id: session.user.id,
      patient_id: chart!.id,
      patient_name: `${margaret.first} ${margaret.last}`,
      chief_complaint: complaint,
      status: 'approved',
      notes: `Subjective:\nThree days of tightness.\n\nAssessment:\nProbable stable angina.\n\nPlan:\n${plan}.`,
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  await openApp(page);
  await page.getByRole('button', { name: 'Clinical Notes', exact: true }).first().click();
  await page.getByText(complaint, { exact: true }).first().click();
  const guide = page.getByRole('button', { name: 'Finish this visit', exact: true });
  await expect(guide).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('region', { name: 'Documents from this note' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Documents from this note' })).not.toContainText(plan);
  await page.getByRole('button', { name: 'Prepare referral letter' }).click();
  await expect(page.getByRole('heading', { name: 'Referral Letters' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Reason for referral *')).toHaveValue(complaint, { timeout: 15_000 });
  await expect(page.getByLabel('Relevant history')).not.toHaveValue(new RegExp(plan));
  await expect(page.getByLabel('Relevant history')).not.toHaveValue(/Probable stable angina/);
  await expect(page.getByText(/The plan is not copied/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save to chart' })).toHaveCount(0);
});
