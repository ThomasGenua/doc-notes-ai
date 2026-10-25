import { test, expect, openApp, API_URL } from './fixtures';

/**
 * The day's schedule opens the note filed for a visit. The schedule does not
 * show that note. A finished visit with no note says so. Opening the note
 * does not change the visit.
 */
test('the schedule opens the note filed for a visit and names a visit with none', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const stamp = Date.now();
  const documented = { first: 'Scheduled', last: `NOTED-${stamp}` };
  const empty = { first: 'Scheduled', last: `EMPTY-${stamp}` };
  const complaint = `Private complaint ${stamp}`;
  const plan = `Private plan ${stamp}`;

  await openApp(page);
  const http = page.context().request;
  const refreshed = await http.post(`${API_URL}/auth/refresh`);
  expect(refreshed.ok()).toBeTruthy();
  const session = (await refreshed.json()) as { accessToken: string; user: { id: string } };
  const headers = { Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };

  async function chartFor(patient: { first: string; last: string }) {
    const saved = await http.post(`${API_URL}/data/patients`, {
      headers,
      data: { physician_id: session.user.id, first_name: patient.first, last_name: patient.last },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    const rows = await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${patient.last}&first_name=eq.${patient.first}`, { headers });
    expect(rows.ok()).toBeTruthy();
    const [chart] = (await rows.json()) as Array<{ id: string }>;
    return chart!.id;
  }

  async function book(patientId: string, name: string, at: string) {
    const created = await http.post(`${API_URL}/data/appointments`, {
      headers,
      data: {
        physician_id: session.user.id,
        patient_id: patientId,
        patient_name: name,
        scheduled_at: at,
        status: 'scheduled',
        appointment_type: 'follow-up',
        duration_minutes: 15,
        overlap_override: true,
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const [row] = (await created.json()) as Array<{ id: string }>;
    for (const status of ['checked-in', 'completed']) {
      const moved = await http.patch(`${API_URL}/data/appointments?id=eq.${row!.id}`, {
        headers,
        data: { status, overlap_override: true },
      });
      expect(moved.ok(), await moved.text()).toBeTruthy();
    }
    return row!.id;
  }

  const documentedId = await chartFor(documented);
  const emptyId = await chartFor(empty);
  const clinicDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const zone = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', timeZoneName: 'shortOffset' }).formatToParts(new Date()).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT-4';
  const offsetHours = Number(zone.match(/GMT([+-]\d+)/)?.[1] ?? -4);
  const offset = `${offsetHours <= 0 ? '-' : '+'}${String(Math.abs(offsetHours)).padStart(2, '0')}:00`;
  const visitId = await book(documentedId, `${documented.first} ${documented.last}`, `${clinicDay}T16:00:00.000${offset}`);
  await book(emptyId, `${empty.first} ${empty.last}`, `${clinicDay}T16:30:00.000${offset}`);
  const noted = await http.post(`${API_URL}/data/patient_notes`, {
    headers,
    data: {
      physician_id: session.user.id,
      patient_id: documentedId,
      appointment_id: visitId,
      patient_name: `${documented.first} ${documented.last}`,
      chief_complaint: complaint,
      status: 'approved',
      notes: `Assessment:\nClinician impression.\n\nPlan:\n${plan}`,
    },
  });
  expect(noted.ok(), await noted.text()).toBeTruthy();
  const linked = await http.get(`${API_URL}/data/appointments?select=documenting_note_id,status&id=eq.${visitId}`, { headers });
  expect(linked.ok(), await linked.text()).toBeTruthy();
  const [visit] = (await linked.json()) as Array<{ documenting_note_id: string | null; status: string }>;
  expect(visit).toMatchObject({ documenting_note_id: expect.any(String), status: 'completed' });

  await page.getByRole('button', { name: 'Daily Schedule', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });
  const documentedRow = page.locator('div.p-3.rounded-lg').filter({ hasText: documented.last });
  const emptyRow = page.locator('div.p-3.rounded-lg').filter({ hasText: empty.last });
  await expect(documentedRow.getByRole('button', { name: 'Open the note' })).toBeVisible({ timeout: 15_000 });
  await expect(documentedRow).not.toContainText(complaint);
  await expect(documentedRow).not.toContainText(plan);
  await expect(emptyRow.getByText('No note saved for this visit')).toBeVisible();
  await expect(emptyRow.getByRole('button', { name: 'Open the note' })).toHaveCount(0);
  await documentedRow.getByRole('button', { name: 'Open the note' }).click();
  await expect(page.locator('#chiefComplaint')).toHaveValue(complaint, { timeout: 15_000 });
  await expect(page.locator('#notes')).toHaveValue(new RegExp(plan));
  const after = await http.get(`${API_URL}/data/appointments?select=status&id=eq.${visitId}`, { headers });
  expect(after.ok()).toBeTruthy();
  expect(await after.json()).toEqual([{ status: 'completed' }]);
});
