import { test, expect, openApp, API_URL } from './fixtures';

/**
 * An upcoming visit on the dashboard opens that patient's chart.
 * Opening it does not check the patient in or change the visit.
 */
test('an upcoming visit opens that patient\'s chart', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const stamp = Date.now();
  const patient = { first: 'Coming', last: `CHART-${stamp}` };

  const http = page.context().request;
  const refreshed = await http.post(`${API_URL}/auth/refresh`);
  expect(refreshed.ok()).toBeTruthy();
  const session = (await refreshed.json()) as { accessToken: string; user: { id: string } };
  const headers = { Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };
  const savedPatient = await http.post(`${API_URL}/data/patients`, {
    headers,
    data: { physician_id: session.user.id, first_name: patient.first, last_name: patient.last },
  });
  expect(savedPatient.ok(), await savedPatient.text()).toBeTruthy();
  const charts = await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${patient.last}&first_name=eq.${patient.first}`, { headers });
  expect(charts.ok()).toBeTruthy();
  const [chart] = (await charts.json()) as Array<{ id: string }>;
  const when = new Date(Date.now() + 2 * 60 * 1000).toISOString();
  const created = await http.post(`${API_URL}/data/appointments`, {
    headers,
    data: {
      physician_id: session.user.id,
      patient_id: chart!.id,
      patient_name: `${patient.first} ${patient.last}`,
      scheduled_at: when,
      status: 'scheduled',
      appointment_type: 'follow-up',
      duration_minutes: 15,
      overlap_override: true,
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const [visit] = (await created.json()) as Array<{ id: string }>;

  await openApp(page);
  const name = page.getByText(`${patient.first} ${patient.last}`, { exact: true }).first();
  await expect(name).toBeVisible({ timeout: 15_000 });
  await name.locator('xpath=../..').getByRole('button', { name: 'Open the chart' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Patient' })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#firstName')).toHaveValue(patient.first);
  await expect(page.locator('#lastName')).toHaveValue(patient.last);
  const after = await http.get(`${API_URL}/data/appointments?select=status&id=eq.${visit!.id}`, { headers });
  expect(after.ok()).toBeTruthy();
  expect(await after.json()).toEqual([{ status: 'scheduled' }]);
});
