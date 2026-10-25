import { test, expect, openApp, listName, openTool, API_URL } from './fixtures';

/**
 * A referral started from a signed note keeps that link. The chart list names
 * the clinic day. It does not show the note, and it does not pretend the plan
 * was left out of a work note: the plan was not copied into the letter.
 */
test('the chart list names the signed note a referral was started from', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const patient = { first: 'Listed', last: `REF-${Date.now()}` };
  const complaint = 'Wheeze after dust exposure';
  const plan = 'Return if breathing worsens';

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
      notes: `Subjective:\nThree days of wheeze.\n\nAssessment:\nProbable viral cough.\n\nPlan:\n${plan}.`,
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const noted = await http.get(`${API_URL}/data/patient_notes?select=created_at&patient_id=eq.${chart!.id}`, { headers });
  expect(noted.ok()).toBeTruthy();
  const [source] = (await noted.json()) as Array<{ created_at: string }>;
  const clinicDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(source!.created_at));
  const [year, month, day] = clinicDay.split('-').map(Number);
  const sourceDay = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(Date.UTC(year!, month! - 1, day!)));

  await openTool(page, 'Referral Letters');
  await page.getByLabel('Select Patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await page.getByLabel('Fill the reason and history from a signed note (optional)').click();
  await page.getByRole('option', { name: new RegExp(complaint) }).click();
  await expect(page.getByLabel('Reason for referral *')).toHaveValue(complaint);
  const linked = page.getByText(`Started from the signed note of ${sourceDay}. The plan is not copied.`);
  await expect(linked).toBeVisible();
  await expect(linked).not.toContainText(complaint);
  await expect(linked).not.toContainText(plan);
  await page.getByLabel('Refer to specialty *').click();
  await page.getByRole('option', { name: 'Cardiology' }).click();
  await page.getByRole('button', { name: 'Write the letter', exact: true }).click();
  const letter = page.getByLabel('Letter text');
  await expect(letter).toHaveValue(new RegExp(complaint));
  await expect(letter).not.toHaveValue(new RegExp(plan));
  await expect(letter).not.toHaveValue(/Probable viral cough/);
  await page.getByRole('button', { name: 'Save to chart' }).click();
  await expect(page.getByText('Exact text saved to chart')).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Open the signed note' }).click();
  const discard = page.getByRole('alertdialog').getByRole('button', { name: 'Discard unsaved changes' });
  if (await discard.isVisible()) await discard.click();
  await expect(page.locator('#chiefComplaint')).toHaveValue(complaint, { timeout: 15_000 });
  const fromNote = page.getByRole('region', { name: 'Documents from this note' });
  await expect(fromNote).toBeVisible();
  await expect(fromNote.getByRole('heading', { name: 'Saved copies from this note' })).toBeVisible();
  await expect(fromNote.getByText(new RegExp(`Letter for ${patient.first}`))).toBeVisible();
  await expect(fromNote).not.toContainText(complaint);
  await expect(fromNote).not.toContainText(plan);
  await expect(fromNote).not.toContainText('Probable viral cough');

  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByText(listName(patient), { exact: true }).first().click();
  await page.getByRole('tab', { name: 'Saved letters' }).click();
  const history = page.getByRole('region', { name: 'Saved letters' });
  const copy = history.getByRole('heading', { name: 'Saved copies' }).locator('..').getByRole('button', { name: new RegExp(`Started from the signed note of ${sourceDay}`) });
  await expect(copy).toBeVisible({ timeout: 15_000 });
  await expect(copy).not.toContainText(complaint);
  await expect(copy).not.toContainText(plan);
  await expect(copy).not.toContainText('Probable viral cough');
  await copy.click();
  await expect(history.getByText(`Started from the signed note of ${sourceDay}. The plan was not copied.`)).toBeVisible();
  await expect(history.getByLabel('Letter text')).toHaveValue(new RegExp(complaint));
  await expect(history.getByLabel('Letter text')).not.toHaveValue(new RegExp(plan));
});
