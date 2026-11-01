import { test, expect, openApp, listName, API_URL } from './fixtures';

/**
 * A repeat visit may reuse topic labels. It must not reuse the last note's
 * findings, and it must not apply a label the clinician did not tick.
 */
test('a repeat visit applies only the topic labels that were ticked', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const patient = { first: 'Agenda', last: `CASE-${Date.now()}` };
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
      chief_complaint: 'Follow-up',
      status: 'approved',
      notes: [
        'P1 — Cough — History',
        'Old finding that must not move: wheeze on the left.',
        '',
        'P1 — Cough — Assessment',
        'Probable viral cough.',
        '',
        'P2 — Blood pressure review — History',
        'Home readings were high.',
        '',
        'P2 — Blood pressure review — Assessment',
        'Not today\'s conclusion.',
      ].join('\n'),
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  await page.getByRole('button', { name: 'Consultations', exact: true }).first().click();
  await page.locator('#scribe-patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await page.getByRole('checkbox', { name: 'Per-problem visit sections' }).check();
  await page.getByRole('button', { name: 'Use topics from the last note' }).click();
  await expect(page.getByRole('checkbox', { name: 'Cough', exact: true })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Blood pressure review', exact: true })).toBeVisible();
  await expect(page.getByText('wheeze on the left')).toHaveCount(0);
  await expect(page.getByText('Home readings were high')).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Cough', exact: true }).check();
  await page.getByRole('button', { name: 'Use selected topics' }).click();
  await expect(page.getByText('1. Cough')).toBeVisible();
  await expect(page.getByText('2. Blood pressure review')).toHaveCount(0);

  await page.getByRole('button', { name: 'Diabetes follow-up', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Medication concerns', exact: true }).check();
  await page.getByRole('button', { name: 'Use selected topics' }).click();
  await expect(page.getByText('1. Medication concerns')).toBeVisible();
  await expect(page.getByText('1. Cough')).toHaveCount(0);
  await expect(page.getByText('2. Diabetes follow-up')).toHaveCount(0);
  await expect(page.getByText('wheeze on the left')).toHaveCount(0);
});
