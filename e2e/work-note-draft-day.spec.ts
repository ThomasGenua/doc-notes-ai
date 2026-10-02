import { test, expect, openApp, listName, openTool, API_URL } from './fixtures';

/**
 * An unsaved work-note draft shows the seen-on day the clinician is using,
 * and the clinic day of the signed note that supplied it. The draft list
 * does not include the letter text or that note's wording.
 */
test('a work note draft shows its seen-on day and not the letter text', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const patient = { first: 'Draft', last: `DAY-${Date.now()}` };
  const complaint = 'Wheeze after dust exposure';

  await openApp(page);
  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add Patient', exact: true }).first().click();
  await page.locator('#firstName').fill(patient.first);
  await page.locator('#lastName').fill(patient.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(patient)).first()).toBeVisible();

  const http = page.context().request;
  const refreshed = await http.post(`${API_URL}/auth/refresh`);
  expect(refreshed.ok()).toBeTruthy();
  const session = (await refreshed.json()) as { accessToken: string; user: { id: string } };
  const headers = { Authorization: `Bearer ${session.accessToken}` };
  const rows = await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${patient.last}&first_name=eq.${patient.first}`, { headers });
  expect(rows.ok()).toBeTruthy();
  const [chart] = (await rows.json()) as Array<{ id: string }>;
  const saved = await http.post(`${API_URL}/data/patient_notes`, {
    headers: { ...headers, 'Content-Type': 'application/json' },
    data: {
      physician_id: session.user.id,
      patient_id: chart!.id,
      patient_name: `${patient.first} ${patient.last}`,
      chief_complaint: complaint,
      status: 'approved',
      created_at: '2026-09-20T16:00:00.000Z',
      notes: 'Assessment:\nClinician impression probable viral cough.\n\nPlan:\nClinician plan return if breathing worsens.',
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const noted = await http.get(`${API_URL}/data/patient_notes?select=created_at&patient_id=eq.${chart!.id}`, { headers });
  expect(noted.ok()).toBeTruthy();
  const [source] = (await noted.json()) as Array<{ created_at: string }>;
  const clinicDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(source!.created_at));
  expect(clinicDay).toBe('2026-09-20');

  await openTool(page, 'Work & School Notes');
  await page.getByLabel('Select Patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await expect(page.getByLabel(/Set the seen-on date/)).toBeEnabled({ timeout: 15_000 });
  await page.getByLabel(/Set the seen-on date/).click();
  await page.getByRole('option', { name: new RegExp(complaint) }).click();
  await expect(page.locator('#worknote-seen')).toHaveValue('2026-09-20');
  await page.getByRole('checkbox', { name: 'Excuse the patient for a period' }).uncheck();
  await page.getByLabel('Anything else to include (optional)').fill('Patient asked to include this.');
  await page.getByRole('button', { name: 'Write the note', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByText(listName(patient), { exact: true }).first().click();
  await page.getByRole('tab', { name: 'Saved letters' }).click();
  const history = page.getByRole('region', { name: 'Saved letters' });
  const draft = history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: /Seen September 20, 2026/ });
  await expect(draft).toBeVisible({ timeout: 15_000 });
  await expect(draft).toContainText('Resume draft');
  await expect(draft).toContainText('Date from the signed note of September 20, 2026');
  await expect(draft).not.toContainText(complaint);
  await expect(draft).not.toContainText('probable viral cough');
  await expect(draft).not.toContainText('Patient asked to include this');

  await history.getByLabel('From date').fill('2026-09-20');
  await history.getByLabel('To date').fill('2026-09-20');
  await history.getByRole('button', { name: 'Search letters' }).click();
  await expect(history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: /Seen September 20, 2026/ })).toBeVisible();

  await history.getByLabel('From date').fill('2026-01-01');
  await history.getByLabel('To date').fill('2026-01-02');
  await history.getByRole('button', { name: 'Search letters' }).click();
  await expect(history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: /Resume draft/ })).toHaveCount(0);

  await history.getByLabel('From date').fill('');
  await history.getByLabel('To date').fill('');
  await history.getByLabel('Document type').selectOption('work_note');
  await history.getByLabel('Search letters').fill(patient.last);
  await history.getByRole('button', { name: 'Search letters' }).click();
  const found = history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: /Resume draft/ });
  await expect(found).toBeVisible();
  await expect(found).not.toContainText('Patient asked to include this');
  await history.getByLabel('Search letters').fill('zzzz-not-a-title');
  await history.getByRole('button', { name: 'Search letters' }).click();
  await expect(history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: /Resume draft/ })).toHaveCount(0);
  await history.getByLabel('Search letters').fill('');
  await history.getByLabel('Document type').selectOption('referral_letter');
  await history.getByRole('button', { name: 'Search letters' }).click();
  await expect(history.getByRole('heading', { name: 'Drafts' }).locator('..').getByRole('button', { name: /Resume draft/ })).toHaveCount(0);
});
