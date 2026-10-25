import { test, expect, openApp, API_URL } from './fixtures';

/**
 * The day's schedule can start a referral from the signed note on a visit.
 * The complaint is the reason. The plan is not copied. The visit is not changed,
 * and the letter is not saved or sent.
 */
test('the schedule starts a referral from the signed note on a visit', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const stamp = Date.now();
  const patient = { first: 'Booked', last: `LETTER-${stamp}` };
  const complaint = `Schedule complaint ${stamp}`;
  const plan = `Schedule plan ${stamp}`;

  await openApp(page);
  const http = page.context().request;
  const refreshed = await http.post(`${API_URL}/auth/refresh`);
  expect(refreshed.ok()).toBeTruthy();
  const session = (await refreshed.json()) as { accessToken: string; user: { id: string } };
  const headers = { Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };
  const savedPatient = await http.post(`${API_URL}/data/patients`, {
    headers,
    data: { physician_id: session.user.id, first_name: patient.first, last_name: patient.last, allergies: ['Penicillin'] },
  });
  expect(savedPatient.ok(), await savedPatient.text()).toBeTruthy();
  const charts = await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${patient.last}&first_name=eq.${patient.first}`, { headers });
  expect(charts.ok()).toBeTruthy();
  const [chart] = (await charts.json()) as Array<{ id: string }>;
  const clinicDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const zone = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', timeZoneName: 'shortOffset' }).formatToParts(new Date()).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT-4';
  const offsetHours = Number(zone.match(/GMT([+-]\d+)/)?.[1] ?? -4);
  const offset = `${offsetHours <= 0 ? '-' : '+'}${String(Math.abs(offsetHours)).padStart(2, '0')}:00`;
  const created = await http.post(`${API_URL}/data/appointments`, {
    headers,
    data: {
      physician_id: session.user.id,
      patient_id: chart!.id,
      patient_name: `${patient.first} ${patient.last}`,
      scheduled_at: `${clinicDay}T17:00:00.000${offset}`,
      status: 'scheduled',
      appointment_type: 'follow-up',
      duration_minutes: 15,
      overlap_override: true,
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const [visit] = (await created.json()) as Array<{ id: string }>;
  const checkedIn = await http.patch(`${API_URL}/data/appointments?id=eq.${visit!.id}`, {
    headers,
    data: { status: 'checked-in', overlap_override: true },
  });
  expect(checkedIn.ok(), await checkedIn.text()).toBeTruthy();
  const noted = await http.post(`${API_URL}/data/patient_notes`, {
    headers,
    data: {
      physician_id: session.user.id,
      patient_id: chart!.id,
      appointment_id: visit!.id,
      patient_name: `${patient.first} ${patient.last}`,
      chief_complaint: complaint,
      status: 'approved',
      notes: `Subjective:\nTightness.\n\nAssessment:\nProbable stable angina.\n\nPlan:\n${plan}.`,
    },
  });
  expect(noted.ok(), await noted.text()).toBeTruthy();

  await page.getByRole('button', { name: 'Daily Schedule', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });
  const row = page.locator('div.p-3.rounded-lg').filter({ hasText: patient.last });
  await expect(row).not.toContainText(complaint);
  await expect(row).not.toContainText(plan);
  await row.getByRole('button', { name: 'Prepare referral letter' }).click();
  await expect(page.getByRole('heading', { name: 'Referral Letters' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Reason for referral *')).toHaveValue(complaint, { timeout: 15_000 });
  await expect(page.getByLabel('Relevant history')).not.toHaveValue(new RegExp(plan));
  await expect(page.getByLabel('Relevant history')).not.toHaveValue(/Probable stable angina/);
  await expect(page.getByText(/The plan is not copied/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save to chart' })).toHaveCount(0);
  const after = await http.get(`${API_URL}/data/appointments?select=status&id=eq.${visit!.id}`, { headers });
  expect(after.ok()).toBeTruthy();
  expect(await after.json()).toEqual([{ status: 'checked-in' }]);
});
