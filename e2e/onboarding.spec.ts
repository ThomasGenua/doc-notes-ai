import { test, expect } from '@playwright/test';
import { E2E_PASSWORD } from './fixtures';

test('first login, isolated rehearsal, lost-save retry and workspace return', async ({ page }) => {
  test.setTimeout(90_000);
  const apiUrl = process.env.VITE_API_URL ?? 'http://localhost:8080';
  await page.goto('/auth');
  await page.locator('#email').fill('e2e.onboarding@example.test');
  await page.locator('#password').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByText('Make the scribe yours')).toBeVisible();
  await expect(page.getByLabel('Clinician name')).toHaveValue('Onboarding Clinician');
  await page.screenshot({ path: 'docs/screenshots/scribe-setup.png', fullPage: true });

  // Hard navigation must throw away the authenticated clinical React tree,
  // including existing query caches. The rehearsal must make ZERO API calls.
  await page.evaluate(() => localStorage.setItem('ehr_search_history', JSON.stringify(['PRIVATE PATIENT SENTINEL'])));
  await page.getByRole('link', { name: 'Practice an encounter' }).click();
  await expect(page.getByRole('heading', { name: 'Confirm the fictional patient' })).toBeVisible();
  const requests: string[] = [];
  const sockets: string[] = [];
  page.on('request', request => { if (request.url().startsWith(apiUrl)) requests.push(request.url()); });
  page.on('websocket', socket => sockets.push(socket.url()));
  await page.reload(); // includes boot, not only tutorial button handlers
  // The page has drawn itself before its checkboxes are collected. `.all()`
  // takes whatever exists at that instant; straight after a reload that could
  // be nothing, so none were checked and Load stayed disabled until timeout.
  // An absence check proves nothing on a page that has not rendered yet.
  await expect(page.getByRole('heading', { name: 'Confirm the fictional patient' })).toBeVisible();
  await expect(page.getByRole('checkbox')).toHaveCount(1);
  await expect(page.getByText('PRIVATE PATIENT SENTINEL')).toHaveCount(0);
  for (const checkbox of await page.getByRole('checkbox').all()) await checkbox.check();
  await page.getByRole('button', { name: 'Load sample transcript and draft' }).click();
  await page.getByRole('button', { name: 'Review correction diff' }).click();
  await page.getByRole('button', { name: 'Accept practice correction' }).click();
  await page.getByRole('button', { name: 'Undo correction', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Continue to signing review' })).toBeDisabled();
  await page.getByRole('button', { name: 'Review correction diff' }).click();
  await page.getByRole('button', { name: 'Accept practice correction' }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'docs/screenshots/practice-source-review.png', fullPage: true });
  await page.reload();
  await page.getByRole('button', { name: 'Continue to signing review' }).click();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Simulate signing — practice only' }).click();
  await page.getByRole('button', { name: 'Preview practice export' }).click();
  await page.getByRole('button', { name: 'Simulate copy/export' }).click();
  await expect(page.getByText('Still not confirmed in the EMR.')).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Simulate EMR filing confirmation' }).click();
  await expect(page.getByText('Practice complete', { exact: true })).toBeVisible();
  expect(requests).toEqual([]); expect(sockets).toEqual([]);
  page.removeAllListeners('request'); page.removeAllListeners('websocket');
  await page.getByRole('link', { name: 'Return to workspace', exact: true }).click();
  // Tutorial completion is not setup completion.
  await expect(page.getByText('Make the scribe yours')).toBeVisible();

  let authorization = '';
  // The server commits, then the browser sees a dropped response. Retry must
  // return that same saved result, not create a second practice.
  await page.route('**/rpc/complete_scribe_setup', async route => {
    authorization = route.request().headers().authorization;
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"simulated response loss"}' });
  }, { times: 1 });
  const newPractice = page.getByLabel('New practice name (optional)');
  if (await newPractice.count()) await newPractice.fill('Onboarding E2E Clinic');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Save setup', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Setup was not confirmed');
  await page.getByRole('button', { name: 'Save setup', exact: true }).click();
  await expect(page.getByText('Welcome back, Dr. Onboarding Clinician')).toBeVisible();
  for (const table of ['patients', 'patient_notes', 'appointments', 'tasks', 'pilot_metric_events', 'emr_handoffs']) {
    const response = await page.request.get(`${apiUrl}/data/${table}`, { headers: { authorization } });
    expect(response.ok()).toBeTruthy(); expect(await response.json()).toEqual([]);
  }
  const response = await page.request.get(`${apiUrl}/data/practices`, { headers: { authorization } });
  expect((await response.json()).length).toBe(1);
  await page.reload();
  await expect(page.getByText('Welcome back, Dr. Onboarding Clinician')).toBeVisible();
  await expect(page.getByText('Make the scribe yours')).toHaveCount(0);
  // Transition from the mounted, signed-in clinical workspace as well as setup.
  await page.getByRole('link', { name: 'Practice an encounter', exact: true }).click();
  await expect(page.getByText('Practice complete', { exact: true })).toBeVisible();
  const liveTransitionRequests: string[] = [];
  page.on('request', request => { if (request.url().startsWith(apiUrl)) liveTransitionRequests.push(request.url()); });
  await page.reload();
  await expect(page.getByText('Practice complete', { exact: true })).toBeVisible();
  expect(liveTransitionRequests).toEqual([]);
});

test('practice also boots without a signed-in session or any clinical requests', async ({ page }) => {
  const apiUrl = process.env.VITE_API_URL ?? 'http://localhost:8080';
  const requests: string[] = [];
  page.on('request', request => { if (request.url().startsWith(apiUrl)) requests.push(request.url()); });
  await page.goto('/practice');
  await expect(page.getByRole('heading', { name: 'Confirm the fictional patient' })).toBeVisible();
  expect(requests).toEqual([]);
  await page.getByRole('link', { name: 'Pause and return to workspace' }).click();
  await expect(page.locator('#email')).toBeVisible();
});
