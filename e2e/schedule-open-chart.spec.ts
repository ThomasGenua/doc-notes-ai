import { test, expect, openApp, API_URL } from './fixtures';

/**
 * The day's schedule opens the chart for a booked visit.
 * Opening it does not check the patient in, start the visit, or change it.
 * The patient's name still opens the booking dialog.
 */
test('the schedule opens the chart for a booked visit and leaves it scheduled', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const stamp = Date.now();
  const patient = { first: 'Booked', last: `CHART-${stamp}` };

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
  const clinicDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const zone = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', timeZoneName: 'shortOffset' }).formatToParts(new Date()).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT-5';
  const offsetHours = Number(zone.match(/GMT([+-]\d+)/)?.[1] ?? -5);
  const offset = `${offsetHours <= 0 ? '-' : '+'}${String(Math.abs(offsetHours)).padStart(2, '0')}:00`;
  const created = await http.post(`${API_URL}/data/appointments`, {
    headers,
    data: {
      physician_id: session.user.id,
      patient_id: chart!.id,
      patient_name: `${patient.first} ${patient.last}`,
      scheduled_at: `${clinicDay}T16:00:00.000${offset}`,
      status: 'scheduled',
      appointment_type: 'follow-up',
      duration_minutes: 15,
      overlap_override: true,
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const [visit] = (await created.json()) as Array<{ id: string }>;

  await openApp(page);
  await page.getByRole('button', { name: 'Daily Schedule', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });
  const row = page.locator('div.p-3.rounded-lg').filter({ hasText: patient.last });
  await expect(row.getByRole('button', { name: 'Open the chart' })).toBeVisible({ timeout: 15_000 });
  await row.getByRole('button', { name: 'Open the chart' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Patient' })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#firstName')).toHaveValue(patient.first);
  await expect(page.locator('#lastName')).toHaveValue(patient.last);
  await expect(page.getByRole('heading', { name: 'Manage Appointment' })).toHaveCount(0);
  const after = await http.get(`${API_URL}/data/appointments?select=status&id=eq.${visit!.id}`, { headers });
  expect(after.ok()).toBeTruthy();
  expect(await after.json()).toEqual([{ status: 'scheduled' }]);
});
