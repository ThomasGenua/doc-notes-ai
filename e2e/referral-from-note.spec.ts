import { test, expect, openApp, listName, openTool, API_URL } from './fixtures';

/**
 * Filling a referral from a signed note copies the chief complaint and the
 * reported history. The assessment stays out until the clinician includes it.
 * The plan stays out either way.
 */
test('a referral from a signed note leaves out the assessment until the clinician includes it', async ({ alicePage: page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const patient = { first: 'Referral', last: `NOTE-${Date.now()}` };
  const complaint = 'Exertional chest tightness today';
  const reported = 'Reported three weeks of tightness while climbing stairs.';
  const objective = 'Exam finding pulse 72 and regular.';
  const assessment = 'Clinician impression probable stable angina.';
  const plan = 'Clinician plan refer to cardiology this month.';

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
      notes: [
        'Subjective:',
        reported,
        '',
        'Objective:',
        objective,
        '',
        'Assessment:',
        assessment,
        '',
        'Plan:',
        plan,
      ].join('\n'),
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  await openTool(page, 'Referral Letters');
  await page.getByLabel('Select Patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await expect(page.getByLabel(/Fill the reason and history/)).toBeEnabled({ timeout: 15_000 });
  await page.getByLabel(/Fill the reason and history/).click();
  await page.getByRole('option', { name: new RegExp(complaint) }).click();

  await expect(page.getByLabel('Reason for referral *')).toHaveValue(complaint);
  const history = page.getByLabel('Relevant history');
  await expect(history).toHaveValue(new RegExp(reported));
  await expect(history).not.toHaveValue(new RegExp(assessment));
  await expect(history).not.toHaveValue(new RegExp(objective));
  await expect(history).not.toHaveValue(new RegExp(plan));

  await page.getByLabel('Refer to specialty *').click();
  await page.getByRole('option', { name: 'Cardiology', exact: true }).click();
  await page.getByRole('button', { name: 'Write the letter', exact: true }).click();
  const letter = page.getByLabel('Letter text');
  await expect(letter).toBeVisible();
  await expect(letter).toHaveValue(new RegExp(reported));
  await expect(letter).not.toHaveValue(new RegExp(assessment));
  await expect(letter).not.toHaveValue(new RegExp(objective));
  await expect(letter).not.toHaveValue(new RegExp(plan));

  await page.getByRole('checkbox', { name: 'Include the assessment from that note', exact: true }).check();
  await expect(history).toHaveValue(new RegExp(assessment));
  await expect(history).toHaveValue(/Assessment from that note/);
  await expect(history).toHaveValue(new RegExp(reported));
  await expect(history).not.toHaveValue(new RegExp(objective));
  await expect(history).not.toHaveValue(new RegExp(plan));

  await page.getByRole('button', { name: 'Write the letter again', exact: true }).click();
  await expect(letter).toHaveValue(new RegExp(assessment));
  await expect(letter).toHaveValue(/Assessment from that note/);
  await expect(letter).not.toHaveValue(new RegExp(objective));
  await expect(letter).not.toHaveValue(new RegExp(plan));
});
