import { test, expect, openApp, API_URL } from './fixtures';

/**
 * Today's list can finish a visit once its note is signed. Finishing does
 * not change the note, and a visit with no signed note cannot be finished
 * from the list.
 */
test('today\'s list finishes a visit after its note is signed', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const stamp = Date.now();
  const documented = { first: 'Finished', last: `SIGNED-${stamp}` };
  const unsigned = { first: 'Finished', last: `OPEN-${stamp}` };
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
    const moved = await http.patch(`${API_URL}/data/appointments?id=eq.${row!.id}`, {
      headers,
      data: { status: 'checked-in', overlap_override: true },
    });
    expect(moved.ok(), await moved.text()).toBeTruthy();
    return row!.id;
  }

  const documentedId = await chartFor(documented);
  const unsignedId = await chartFor(unsigned);
  const clinicDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const zone = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', timeZoneName: 'shortOffset' }).formatToParts(new Date()).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT-4';
  const offsetHours = Number(zone.match(/GMT([+-]\d+)/)?.[1] ?? -4);
  const offset = `${offsetHours <= 0 ? '-' : '+'}${String(Math.abs(offsetHours)).padStart(2, '0')}:00`;
  const minute = stamp % 20;
  const at = (hour: number) => `${clinicDay}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000${offset}`;
  const visitId = await book(documentedId, `${documented.first} ${documented.last}`, at(11));
  await book(unsignedId, `${unsigned.first} ${unsigned.last}`, at(12));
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
  const [savedNote] = (await noted.json()) as Array<{ id: string }>;

  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByRole('button', { name: 'Dashboard', exact: true }).first().click();
  const list = page.getByRole('list', { name: "Today's visits" });
  const documentedRow = list.getByRole('listitem').filter({ hasText: documented.last });
  const openRow = list.getByRole('listitem').filter({ hasText: unsigned.last });
  await expect(documentedRow.getByRole('button', { name: 'Finish visit' })).toBeVisible({ timeout: 15_000 });
  await expect(documentedRow).not.toContainText(complaint);
  await expect(documentedRow).not.toContainText(plan);
  await expect(openRow.getByRole('button', { name: 'Finish visit' })).toHaveCount(0);
  await documentedRow.getByRole('button', { name: 'Finish visit' }).click();
  await expect(documentedRow.getByText('Completed')).toBeVisible({ timeout: 15_000 });
  await expect(documentedRow.getByRole('button', { name: 'Finish visit' })).toHaveCount(0);
  await expect(documentedRow.getByRole('button', { name: 'Start visit' })).toHaveCount(0);
  const after = await http.get(`${API_URL}/data/appointments?select=status&id=eq.${visitId}`, { headers });
  expect(after.ok()).toBeTruthy();
  expect(await after.json()).toEqual([{ status: 'completed' }]);
  const noteAfter = await http.get(`${API_URL}/data/patient_notes?select=status,chief_complaint&id=eq.${savedNote!.id}`, { headers });
  expect(noteAfter.ok()).toBeTruthy();
  expect(await noteAfter.json()).toEqual([{ status: 'approved', chief_complaint: complaint }]);
  await documentedRow.getByRole('button', { name: 'Open the note' }).click();
  await expect(page.locator('#chiefComplaint')).toHaveValue(complaint, { timeout: 15_000 });
});
