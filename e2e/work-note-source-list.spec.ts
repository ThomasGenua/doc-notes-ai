import { test, expect, openApp, listName, openTool, API_URL } from './fixtures';

/**
 * The saved-letter list may say that a work note's date came from a signed
 * note. It does not show that note's wording.
 */
test('the chart list names a work note date from a signed note and not the note', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const patient = { first: 'Listed', last: `NOTE-${Date.now()}` };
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
      notes: 'Assessment:\nClinician impression probable viral cough.\n\nPlan:\nClinician plan return if breathing worsens.',
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const noted = await http.get(`${API_URL}/data/patient_notes?select=created_at&patient_id=eq.${chart!.id}`, { headers });
  expect(noted.ok()).toBeTruthy();
  const [source] = (await noted.json()) as Array<{ created_at: string }>;
  const clinicDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(source!.created_at));
  const [year, month, day] = clinicDay.split('-').map(Number);
  const sourceDay = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(Date.UTC(year!, month! - 1, day!)));

  await openTool(page, 'Work & School Notes');
  await page.getByLabel('Select Patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await expect(page.getByLabel(/Set the seen-on date/)).toBeEnabled({ timeout: 15_000 });
  await page.getByLabel(/Set the seen-on date/).click();
  await page.getByRole('option', { name: new RegExp(complaint) }).click();
  await page.getByRole('checkbox', { name: 'Excuse the patient for a period' }).uncheck();
  await page.getByRole('button', { name: 'Write the note', exact: true }).click();
  const letter = page.getByLabel('Letter text');
  await expect(letter).toBeVisible();
  await expect(letter).not.toHaveValue(new RegExp(complaint));
  await page.getByRole('button', { name: 'Save to chart' }).click();
  await expect(page.getByText('Exact text saved to chart')).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByText(listName(patient), { exact: true }).first().click();
  await page.getByRole('tab', { name: 'Saved letters' }).click();
  const history = page.getByRole('region', { name: 'Saved letters' });
  // The saved copy, not the draft: since #204 the draft line names the signed note's day too.
  const copy = history.getByRole('button', { name: new RegExp(`^Note for .*Date from the signed note of ${sourceDay}`) });
  await expect(copy).toBeVisible({ timeout: 15_000 });
  await expect(copy).not.toContainText(complaint);
  await expect(copy).not.toContainText('probable viral cough');
  await copy.click();
  await expect(history.getByText(`Date from the signed note of ${sourceDay}. None of that note is copied into this letter.`)).toBeVisible();
  await expect(history.getByLabel('Letter text')).not.toHaveValue(new RegExp(complaint));
  await expect(history.getByLabel('Letter text')).not.toHaveValue(/probable viral cough/);
});
