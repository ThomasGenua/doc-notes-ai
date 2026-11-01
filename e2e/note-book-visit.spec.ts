import { test, expect, openApp, API_URL } from './fixtures';

/**
 * A note can book the patient's next visit. The booking dialog is locked to
 * that chart. The note itself is not changed.
 */
test('a note books the next visit for its patient', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const stamp = Date.now();
  const patient = { first: 'Return', last: `BOOK-${stamp}` };
  const complaint = `Book from note ${stamp}`;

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
  const savedNote = await http.post(`${API_URL}/data/patient_notes`, {
    headers,
    data: {
      physician_id: session.user.id,
      patient_id: chart!.id,
      patient_name: `${patient.first} ${patient.last}`,
      chief_complaint: complaint,
      status: 'approved',
      notes: 'Plan:\nReturn if needed.',
    },
  });
  expect(savedNote.ok(), await savedNote.text()).toBeTruthy();
  const [note] = (await savedNote.json()) as Array<{ id: string }>;

  await openApp(page);
  await page.getByRole('button', { name: 'Clinical Notes', exact: true }).first().click();
  await page.getByText(complaint, { exact: true }).first().click();
  await expect(page.getByText(/does not change this note/)).toBeVisible();
  await page.getByRole('button', { name: 'Book next visit' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('combobox', { name: 'Patient' })).toBeDisabled();
  await expect(dialog.getByRole('combobox', { name: 'Patient' })).toContainText(`${patient.first} ${patient.last}`);
  await dialog.getByRole('button', { name: 'Book Appointment' }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  const clinicDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [year, month, day] = clinicDay.split('-').map(Number);
  const tomorrow = new Date(Date.UTC(year!, month! - 1, day! + 1)).toISOString().slice(0, 10);
  const booked = await http.get(`${API_URL}/data/appointments?select=status,scheduled_at,patient_id&patient_id=eq.${chart!.id}&status=eq.scheduled`, { headers });
  expect(booked.ok(), await booked.text()).toBeTruthy();
  const rows = (await booked.json()) as Array<{ status: string; scheduled_at: string; patient_id: string }>;
  expect(rows.some((row) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(row.scheduled_at)) === tomorrow)).toBe(true);
  const noteAfter = await http.get(`${API_URL}/data/patient_notes?select=status,chief_complaint&id=eq.${note!.id}`, { headers });
  expect(noteAfter.ok()).toBeTruthy();
  expect(await noteAfter.json()).toEqual([{ status: 'approved', chief_complaint: complaint }]);
});
