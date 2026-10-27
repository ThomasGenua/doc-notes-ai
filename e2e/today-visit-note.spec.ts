import { test, expect, openApp, API_URL } from './fixtures';

/**
 * Today's list can open the note filed for a visit. The list does not show
 * that note. A finished visit with no note says so. Opening the note does
 * not sign it again or start another visit.
 */
test('today\'s list opens the note filed for a visit and names a visit with none', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const stamp = Date.now();
  const documented = { first: 'Noted', last: `NOTED-${stamp}` };
  const empty = { first: 'Unnoted', last: `EMPTY-${stamp}` };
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
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const [row] = (await created.json()) as Array<{ id: string }>;
    for (const status of ['checked-in', 'completed']) {
      const moved = await http.patch(`${API_URL}/data/appointments?id=eq.${row!.id}`, { headers, data: { status } });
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
  const at = (totalMinutes: number) => {
    const hour = Math.floor(totalMinutes / 60);
    const minute = totalMinutes % 60;
    return `${clinicDay}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000${offset}`;
  };
  // Other specs book this clinician's day too, and the clinic refuses
  // overlapping visits: start in the first gap that holds both of these.
  const day = await http.get(
    `${API_URL}/data/appointments?select=scheduled_at,duration_minutes,status&scheduled_at=gte.${encodeURIComponent(at(0))}&scheduled_at=lt.${encodeURIComponent(at(24 * 60 - 1))}`,
    { headers },
  );
  expect(day.ok(), await day.text()).toBeTruthy();
  const dayStart = new Date(at(0)).getTime();
  const busy = ((await day.json()) as Array<{ scheduled_at: string; duration_minutes: number | null; status: string }>)
    .filter((visit) => !['cancelled', 'no-show'].includes(visit.status))
    .map((visit) => {
      const start = (new Date(visit.scheduled_at).getTime() - dayStart) / 60_000;
      return [start, start + (visit.duration_minutes ?? 15)] as const;
    });
  let startMinute = 8 * 60 + (stamp % 180);
  while (busy.some(([start, end]) => start < startMinute + 35 && end > startMinute)) startMinute += 5;
  expect(startMinute + 35, 'a free half hour today').toBeLessThan(24 * 60);
  const visitId = await book(documentedId, `${documented.first} ${documented.last}`, at(startMinute));
  await book(emptyId, `${empty.first} ${empty.last}`, at(startMinute + 20));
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
  const linked = await http.get(`${API_URL}/data/appointments?select=documenting_note_id&id=eq.${visitId}`, { headers });
  expect(linked.ok(), await linked.text()).toBeTruthy();
  const [visit] = (await linked.json()) as Array<{ documenting_note_id: string | null }>;
  expect(visit!.documenting_note_id).toBeTruthy();

  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByRole('button', { name: 'Dashboard', exact: true }).first().click();
  const list = page.getByRole('list', { name: "Today's visits" });
  const documentedRow = list.getByRole('listitem').filter({ hasText: documented.last });
  const emptyRow = list.getByRole('listitem').filter({ hasText: empty.last });
  await expect(documentedRow.getByRole('button', { name: 'Open the note' })).toBeVisible({ timeout: 15_000 });
  await expect(documentedRow).not.toContainText(complaint);
  await expect(documentedRow).not.toContainText(plan);
  await expect(emptyRow.getByText('No note saved for this visit')).toBeVisible();
  await expect(emptyRow.getByRole('button', { name: 'Open the note' })).toHaveCount(0);
  await documentedRow.getByRole('button', { name: 'Open the note' }).click();
  await expect(page.locator('#chiefComplaint')).toHaveValue(complaint, { timeout: 15_000 });
  await expect(page.locator('#notes')).toHaveValue(new RegExp(plan));
});
