import { test, expect, openApp, listName, openTool, API_URL } from './fixtures';

/**
 * A work or school note may take its seen-on date from a signed note.
 * The complaint, findings, assessment, and plan stay off the page an
 * employer or a school will read.
 */
test('a work note takes the visit day from a signed note and nothing else', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const patient = { first: 'Workday', last: `NOTE-${Date.now()}` };
  const complaint = 'Wheeze after dust exposure';
  const assessment = 'Clinician impression probable viral cough.';
  const plan = 'Clinician plan return if breathing worsens.';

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
      notes: ['Subjective:', 'Cough for two days.', '', 'Assessment:', assessment, '', 'Plan:', plan].join('\n'),
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const listed = await http.get(`${API_URL}/data/patient_notes?select=id,created_at&patient_id=eq.${chart!.id}`, { headers });
  expect(listed.ok()).toBeTruthy();
  const [note] = (await listed.json()) as Array<{ id: string; created_at: string }>;
  const seenOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(note!.created_at));

  await openTool(page, 'Work & School Notes');
  await page.getByLabel('Select Patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await page.locator('#worknote-seen').fill('2020-01-15');
  await expect(page.getByText(/There is no visit or note/)).toBeVisible();
  await page.getByLabel('Anything else to include (optional)').fill('Patient asked to include this.');
  await page.getByLabel('Restrictions or accommodations (optional)').fill('No ladders.');

  await expect(page.getByLabel(/Set the seen-on date/)).toBeEnabled({ timeout: 15_000 });
  await page.getByLabel(/Set the seen-on date/).click();
  await page.getByRole('option', { name: new RegExp(complaint) }).click();

  await expect(page.locator('#worknote-seen')).toHaveValue(seenOn);
  await expect(page.getByText(/None of that note is copied into this letter/)).toBeVisible();
  await expect(page.getByLabel('Anything else to include (optional)')).toHaveValue('Patient asked to include this.');
  await expect(page.getByLabel('Restrictions or accommodations (optional)')).toHaveValue('No ladders.');
  await expect(page.getByText(/There is no visit or note/)).toHaveCount(0);

  const tomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 48 * 60 * 60 * 1000));
  await page.locator('#worknote-to').fill(tomorrow);
  await page.getByRole('button', { name: 'Write the note', exact: true }).click();
  const letter = page.getByLabel('Letter text');
  await expect(letter).toBeVisible();
  await expect(letter).toHaveValue(/was seen at this practice on/);
  await expect(letter).toHaveValue(/Patient asked to include this/);
  await expect(letter).toHaveValue(/No ladders/);
  await expect(letter).not.toHaveValue(new RegExp(complaint));
  await expect(letter).not.toHaveValue(new RegExp(assessment));
  await expect(letter).not.toHaveValue(new RegExp(plan));
  await expect(letter).not.toHaveValue(/None of that note is copied/);

  await page.getByRole('button', { name: 'Save to chart' }).click();
  await expect(page.getByText('Exact text saved to chart')).toBeVisible({ timeout: 15_000 });

  await page.locator('#worknote-seen').fill('2020-01-15');
  await expect(page.getByText(/None of that note is copied into this letter/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Save to chart' }).click();
  await expect(page.getByText('Exact text saved to chart')).toBeVisible({ timeout: 15_000 });

  const copies = await http.post(`${API_URL}/clinical/letters/list`, {
    headers: { ...headers, 'Content-Type': 'application/json' },
    data: { patientId: chart!.id, kind: 'work_note' },
  });
  expect(copies.ok(), await copies.text()).toBeTruthy();
  const items = ((await copies.json()) as { items: Array<{ source_note_id: string | null }> }).items;
  expect(items.map((item) => item.source_note_id).sort()).toEqual([note!.id, null].sort());

  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  const leave = page.getByRole('alertdialog').getByRole('button', { name: 'Discard unsaved changes' });
  const addPatient = page.getByRole('button', { name: 'Add Patient', exact: true });
  await expect(leave.or(addPatient)).toBeVisible();
  if (await leave.isVisible()) await leave.click();
  await expect(addPatient).toBeVisible();

  await openTool(page, 'Work & School Notes');
  await page.getByLabel('Select Patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await expect(page.getByLabel(/Set the seen-on date/)).toBeEnabled({ timeout: 15_000 });
  await page.getByLabel(/Set the seen-on date/).click();
  await page.getByRole('option', { name: new RegExp(complaint) }).click();
  await expect(page.getByText(/None of that note is copied into this letter/)).toBeVisible();
  await page.getByRole('button', { name: 'Open the signed note' }).click();
  const discard = page.getByRole('alertdialog').getByRole('button', { name: 'Discard unsaved changes' });
  if (await discard.isVisible()) await discard.click();
  await expect(page.locator('#chiefComplaint')).toHaveValue(complaint, { timeout: 15_000 });
  const fromNote = page.getByRole('region', { name: 'Documents from this note' });
  await expect(fromNote.getByRole('heading', { name: 'Saved copies from this note' })).toBeVisible();
  await expect(fromNote).not.toContainText(complaint);
  await expect(fromNote).not.toContainText(assessment);
  await expect(fromNote).not.toContainText(plan);
});
