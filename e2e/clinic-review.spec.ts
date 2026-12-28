import { randomUUID } from 'node:crypto';
import { test, expect, API_URL, openApp, listName } from './fixtures';

test.beforeAll(() => {
  if (!['localhost', '127.0.0.1'].includes(new URL(API_URL).hostname)) {
    throw new Error('Use an isolated local API for these synthetic reviews.');
  }
});

test('ten signed visit fixtures stay in their own charts and browsing never attaches context', async ({
  alicePage: page,
  bobPage,
}) => {
  test.setTimeout(120000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const http = page.context().request;
  const session = await (await http.post(API_URL + '/auth/refresh')).json();
  const headers = { Authorization: 'Bearer ' + session.accessToken };
  const charts = [];
  for (const first of ['SyntheticA', 'SyntheticB']) {
    const last = 'History-' + randomUUID().slice(0, 8);
    const patient = { first, last };
    const saved = await http.post(API_URL + '/data/patients', {
      headers,
      data: {
        first_name: first,
        last_name: last,
        physician_id: session.user.id,
      },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    const [row] = await (
      await http.get(API_URL + '/data/patients?select=id&last_name=eq.' + last, { headers })
    ).json();
    for (const topic of ['Follow-up', 'Mental status', 'Cardiac review', 'Growth', 'Disposition']) {
      const visit = await http.post(API_URL + '/data/patient_notes', {
        headers,
        data: {
          physician_id: session.user.id,
          patient_id: row.id,
          patient_name: first + ' ' + last,
          chief_complaint: topic,
          notes: topic + ' for ' + first + '. Synthetic cough review.',
          status: 'approved',
        },
      });
      expect(visit.ok(), await visit.text()).toBeTruthy();
    }
    const res = await http.post(API_URL + '/clinical/connected/continuity/course', {
      headers,
      data: { patientId: row.id },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    const { visits } = await res.json();
    expect(visits).toHaveLength(5);
    for (const v of visits) expect(v.body).toContain(first);
    const history = await http.post(API_URL + '/clinical/connected/continuity/chart-review', {
      headers,
      data: { patientId: row.id, years: 3 },
    });
    expect(history.ok(), await history.text()).toBeTruthy();
    const review = await history.json();
    expect(review.total).toBe(5);
    expect(review.visits.map((v: { id: string }) => v.id).sort()).toEqual(
      visits.map((v: { id: string }) => v.id).sort(),
    );
    const connected = (action: string, data: Record<string, unknown> = {}) =>
      http.post(API_URL + '/clinical/connected/continuity/' + action, {
        headers,
        data: { patientId: row.id, ...data },
      });
    const impact = await connected('chart-impact');
    expect(impact.ok(), await impact.text()).toBeTruthy();
    expect((await impact.json()).corrections).toEqual([]);
    const note = review.visits[0].id;
    const packet = { notes: [note], purpose: 'disability' };
    const sources = await connected('packet-sources', packet);
    expect(sources.ok(), await sources.text()).toBeTruthy();
    const { stamp } = await sources.json();
    const draft = await connected('packet-export', {
      ...packet,
      confirmed: true,
      stamp,
      passages: [{ note, quote: 'Synthetic cough review.', topic: 'onset' }],
    });
    expect(draft.ok(), await draft.text()).toBeTruthy();
    expect(await draft.text()).not.toContain(first);
    expect((await draft.json()).passages[0].excerpt).toEqual('Synthetic cough review.');
    charts.push({ patient, id: row.id });
  }
  const other = await (await bobPage.request.post(API_URL + '/auth/refresh')).json();
  expect(
    (
      await bobPage.request.post(API_URL + '/clinical/connected/continuity/course', {
        headers: { Authorization: 'Bearer ' + other.accessToken },
        data: { patientId: charts[0]!.id },
      })
    ).status(),
  ).toBe(404);
  await openApp(page);
  const workload = page.getByText('My workload and referral times', { exact: true });
  await workload.click();
  await expect(page.getByText('Outside weekday hours', { exact: true })).toBeVisible();
  await workload.click();
  await page.getByRole('button', { name: 'Consultations', exact: true }).first().click();
  await page.locator('#scribe-patient').click();
  await page.getByRole('option', { name: listName(charts[0]!.patient) }).click();
  await expect(page.getByText(/Loading saved visit/)).toHaveCount(0);
  await page.getByText('Visit context (scratchpad and prior excerpts)', { exact: true }).click();
  await page.getByRole('button', { name: 'Compare recent visits' }).click();
  await page.getByLabel('Find a symptom or phrase across visits').fill('cough');
  await expect(page.getByText('View full note', { exact: true })).toHaveCount(5);
  await expect(page.getByText('Context attached', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/SyntheticB\./)).toHaveCount(0);
});

test('specialty checklist navigates the draft and resets after a text edit', async ({ alicePage: page }) => {
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  await page.getByRole('button', { name: 'New Note' }).first().click();
  const editor = page.locator('#notes');
  await editor.fill('Mental status reviewed. Safety discussion recorded.');
  await page.getByText('Specialty review', { exact: true }).click();
  await page.getByLabel('Specialty review', { exact: true }).selectOption('psych');
  const check = page.getByRole('checkbox', { name: 'Mental status', exact: true });
  await check.check();
  await page.getByRole('button', { name: 'Locate in note', exact: true }).first().click();
  await expect(editor).toBeFocused();
  await editor.fill('Updated synthetic note.');
  await expect(check).not.toBeChecked();
  await page.getByLabel('Specialty review', { exact: true }).selectOption('procedure');
  await editor.fill('Procedure discussed. Consent obtained.');
  await expect(page.getByRole('checkbox', { name: 'Consent and alternatives' })).toBeVisible();
  await expect(page.getByText(/Topic coverage/)).toContainText('2 / 5');
  await expect(editor).toHaveValue('Procedure discussed. Consent obtained.');
});

test('compares two public regional excerpts locally with distinct sources', async ({ alicePage: page }) => {
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  const button = page.getByRole('button', { name: 'Research', exact: true }).first();
  if (!(await button.isVisible())) {
    const more = page.getByRole('button', { name: 'More', exact: true });
    if (await more.isVisible()) await more.click();
    else await page.getByRole('button', { name: 'Tools', exact: true }).click();
  }
  await button.click();
  const summary = page.getByText('Compare conflicting evidence', { exact: true });
  await summary.click();
  const panel = summary.locator('..');
  const sent: string[] = [];
  page.on('request', (req) => {
    if (req.postData()?.includes('fictional screening')) sent.push(req.url());
  });
  await panel.getByLabel('Shared outcome or topic').fill('fictional screening');
  for (const region of ['ON', 'BC']) {
    await panel.getByRole('button', { name: 'Add regional guideline' }).click();
    const entry = panel.locator('fieldset').last();
    await entry.getByLabel('Region').fill(region);
    await entry.getByLabel('Source').fill('Test ' + region);
    await entry.getByLabel('Date').fill('2025-01-01');
    await entry
      .getByLabel('Supporting excerpt')
      .fill(
        region === 'ON' ? 'We recommend fictional screening.' : 'We recommend against fictional screening.',
      );
  }
  await panel.getByRole('button', { name: 'Compare passages' }).click();
  await expect(panel.locator('blockquote')).toHaveCount(2);
  await panel.getByLabel('Shared outcome or topic').fill('other');
  await expect(panel.locator('blockquote')).toHaveCount(0);
  expect(sent).toEqual([]);
});

test('live prompts select the source without changing the consultation or sending a question', async ({
  alicePage: page,
}) => {
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  const patient = { first: 'Prompts', last: 'Local-' + randomUUID().slice(0, 8) };
  await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add Patient', exact: true }).first().click();
  await page.locator('#firstName').fill(patient.first);
  await page.locator('#lastName').fill(patient.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(listName(patient)).first()).toBeVisible();
  await page.getByRole('button', { name: 'Consultations', exact: true }).first().click();
  await page.locator('#scribe-patient').click();
  await page.getByRole('option', { name: listName(patient) }).click();
  await expect(page.getByText(/Loading saved visit/)).toHaveCount(0);
  await page.getByRole('checkbox', { name: /I have obtained/ }).check();
  const source = 'Synthetic concern. When is follow-up? No history of diabetes.';
  const editor = page.locator('#transcript');
  const requests: string[] = [];
  page.on('request', (r) => {
    if (/\/clinical\/connected\/research|\/voice-to-note|\/ask-guidance/.test(r.url()))
      requests.push(new URL(r.url()).pathname);
  });
  await editor.fill(source);
  const panel = page
    .locator('section')
    .filter({ has: page.getByText('Live visit prompts', { exact: true }) })
    .last();
  await panel.getByRole('button', { name: 'Open', exact: true }).click();
  await panel.getByRole('button', { name: 'When is follow-up?' }).click();
  await expect(editor).toBeFocused();
  expect(
    await editor.evaluate((field: HTMLTextAreaElement) =>
      field.value.slice(field.selectionStart, field.selectionEnd).trim(),
    ),
  ).toBe('When is follow-up?');
  await expect(editor).toHaveValue(source);
  await editor.fill('Another synthetic concern.');
  await expect(panel.getByText('When is follow-up?')).toHaveCount(0);
  expect(requests).toEqual([]);
});
