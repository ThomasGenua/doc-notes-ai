import { randomUUID } from 'node:crypto';
import type { DocumentQueuePage } from '../src/lib/documentReviewQueue';
import { createRequire } from 'node:module';
import { test, expect, API_URL, openApp, PATIENTS } from './fixtures';
const { Client } = createRequire(new URL('../server/package.json', import.meta.url))('pg') as {
  Client: new (config: { connectionString: string }) => { connect(): Promise<void>; query(sql: string, args?: unknown[]): Promise<unknown>; end(): Promise<void> };
};

test('explicit team handoff round trip and metadata-only document review inbox', async ({ alicePage: page, bobPage }) => {
  test.setTimeout(180000);
  if (!process.env.DATABASE_ADMIN_URL) throw new Error('The synthetic browser fixture needs its separate admin connection for cleanup.');
  for (const browser of [page, bobPage]) await browser.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const session = async (browser: typeof page) => {
    const response = await browser.context().request.post(`${API_URL}/auth/refresh`); expect(response.ok()).toBeTruthy();
    const data = await response.json() as { accessToken: string; user: { id: string } };
    return { id: data.user.id, headers: { Authorization: `Bearer ${data.accessToken}` } };
  };
  const doctor = await session(page), colleague = await session(bobPage), http = page.context().request;
  const patientResponse = await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${PATIENTS.alice[0].last}`, { headers: doctor.headers });
  expect(patientResponse.ok()).toBeTruthy(); const patient = (await patientResponse.json() as Array<{ id: string }>)[0]!.id;
  const practiceResponse = await http.post(`${API_URL}/rpc/create_practice`, { headers: doctor.headers, data: { p_name: `Synthetic handoff ${randomUUID()}` } });
  expect(practiceResponse.ok()).toBeTruthy(); const practice = (await practiceResponse.json() as { id: string }).id;
  let taskId: string | undefined, documentId: string | undefined;
  const title = `Explicit shared request ${randomUUID()}`, file = `Synthetic inbox ${randomUUID()}.pdf`;
  let finished = false;
  try {
    // A practice owner cannot enrol someone else through the app (migration
    // 0047); an operator adds the colleague directly, as the docs describe.
    const member = await http.post(`${API_URL}/data/practice_members`, { headers: doctor.headers, data: { practice_id: practice, user_id: colleague.id, role: 'staff', is_active: true } });
    expect(member.status()).toBe(403);
    await asOperator('INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,$3,true)', [practice, colleague.id, 'staff']);
    const taskResponse = await http.post(`${API_URL}/data/tasks`, { headers: { ...doctor.headers, Prefer: 'return=representation' },
      data: { physician_id: doctor.id, patient_id: patient, patient_name: 'Synthetic private chart', title: `Private source ${randomUUID()}` } });
    expect(taskResponse.ok()).toBeTruthy(); taskId = (await taskResponse.json() as Array<{ id: string }>)[0]!.id;
    await openApp(page); await page.getByText('Clinic team handoffs', { exact: true }).click();
    await page.getByRole('combobox', { name: 'Source task', exact: true }).selectOption(taskId);
    await page.getByRole('combobox', { name: 'Assigned colleague', exact: true }).selectOption(`${practice}:${colleague.id}`);
    await expect(page.getByRole('textbox', { name: 'Shared handoff title', exact: true })).toHaveValue('');
    await page.getByRole('textbox', { name: 'Shared handoff title', exact: true }).fill(title);
    await page.getByRole('textbox', { name: 'Instructions shared with this colleague', exact: true }).fill('Synthetic explicit instruction only.');
    await expect(page.getByRole('button', { name: 'Assign handoff', exact: true })).toBeDisabled();
    await page.getByRole('checkbox', { name: 'I checked what will be shared with this colleague.' }).check();
    await page.getByRole('button', { name: 'Assign handoff', exact: true }).click();
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    await openApp(bobPage); await bobPage.getByText('Clinic team handoffs', { exact: true }).click();
    const shared = bobPage.getByText(title, { exact: true }).locator('xpath=ancestor::li[1]');
    await expect(shared).toBeVisible(); await expect(shared.getByRole('button', { name: 'Accept staff handoff' })).toHaveCount(0);
    await shared.getByRole('button', { name: 'Acknowledge handoff' }).click();
    await shared.getByRole('button', { name: 'Report ready for confirmation' }).click();
    await expect(shared.getByText('Ready for clinician confirmation')).toBeVisible();
    await page.getByRole('button', { name: 'Refresh team handoffs', exact: true }).click();
    const owned = page.getByText(title, { exact: true }).locator('xpath=ancestor::li[1]');
    await owned.getByRole('button', { name: 'Accept staff handoff' }).click(); await expect(owned.getByText('Handoff accepted')).toBeVisible();
    const clinicalTask = await http.get(`${API_URL}/data/tasks?select=status&id=eq.${taskId}`, { headers: doctor.headers });
    expect((await clinicalTask.json() as Array<{ status: string }>)[0]?.status).toBe('pending');
    const privateChart = await bobPage.context().request.get(`${API_URL}/data/patients?select=id&id=eq.${patient}`, { headers: colleague.headers });
    expect(await privateChart.json()).toEqual([]);

    // No fake extraction or approval. This fixture tests queue metadata only,
    // not object-storage/OCR qualification, which has its own browser spec.
    const document = await http.post(`${API_URL}/data/patient_documents`, { headers: { ...doctor.headers, Prefer: 'return=representation' },
      data: { physician_id: doctor.id, patient_id: patient, patient_name: 'Synthetic inbox chart', file_name: file,
        file_type: 'application/pdf', file_size: 100, file_path: `${doctor.id}/${randomUUID()}.pdf` } });
    expect(document.ok()).toBeTruthy(); documentId = (await document.json() as Array<{ id: string }>)[0]!.id;
    await page.getByRole('button', { name: 'End of Day', exact: true }).first().click();
    await page.locator('summary').filter({ hasText: /^Document review inbox$/ }).click();
    await expect(page.getByRole('button', { name: new RegExp(file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })).toBeVisible();
    // The same clinic may already have approved files from an earlier exercise.
    // Check the real filtered response and all visible rows, including the empty state.
    const approved = page.waitForResponse(response =>
      response.url() === API_URL + '/clinical/document-text/queue' &&
      response.request().method() === 'POST' &&
      response.request().postDataJSON()?.filter === 'approved');
    await page.getByRole('combobox', { name: 'Document review status', exact: true }).selectOption('approved');
    const response = await approved;
    expect(response.ok()).toBe(true);
    const { items } = await response.json() as DocumentQueuePage;
    expect(items.every(row => row.state === 'approved' && row.id !== documentId)).toBe(true);
    const inbox = page.locator('summary').filter({ hasText: /^Document review inbox$/ }).locator('..');
    const rows = inbox.getByRole('listitem');
    await expect(rows).toHaveCount(items.length);
    if (!items.length) {
      await expect(inbox.getByText('No documents on this page match the selected status.')).toBeVisible();
    } else {
      for (const [index, item] of items.entries()) {
        await expect(rows.nth(index)).toContainText(item.fileName);
        await expect(rows.nth(index)).toContainText('Approved copy');
      }
    }
    await expect(inbox.getByRole('button', { name: file })).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Document review status', exact: true }).selectOption('not_started');
    await expect(page.getByRole('button', { name: new RegExp(file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })).toBeVisible();
    finished = true;
  } finally {
    // Generic clinical-task deletion is deliberately forbidden. Only these
    // exact synthetic fixture IDs are purged through the test admin connection.
    // Never relax the application guard just to make fixture cleanup pass.
    //
    //
    // A throw from here would replace whatever the test itself threw (eslint
    // no-unsafe-finally), hiding why it failed. So a failed cleanup fails the
    // run only when the test had passed; after a failed test it is logged and
    // the test's own error is the one reported.
    await purgeFixtures(async (cleanup) => {
      if (taskId) await cleanup.query('DELETE FROM public.tasks WHERE id=$1 AND physician_id=$2', [taskId, doctor.id]);
      if (documentId) await cleanup.query('DELETE FROM public.patient_documents WHERE id=$1 AND physician_id=$2', [documentId, doctor.id]);
      await cleanup.query('DELETE FROM public.practices WHERE id=$1 AND created_by=$2', [practice, doctor.id]);
    }).catch((cleanupError: unknown) => {
      if (finished) return Promise.reject(cleanupError);
      console.error('Fixture cleanup also failed after the test failed:', cleanupError);
    });
  }
});

type AdminClient = InstanceType<typeof Client>;

/** One statement on the admin connection: what an operator does by hand. */
async function asOperator(sql: string, args: unknown[]): Promise<void> {
  const admin = new Client({ connectionString: process.env.DATABASE_ADMIN_URL! });
  await admin.connect();
  try { await admin.query(sql, args); } finally { await admin.end(); }
}

/** Runs the purge in one transaction on the admin connection, rolling back if any statement fails. */
async function purgeFixtures(purge: (cleanup: AdminClient) => Promise<void>): Promise<void> {
  const cleanup = new Client({ connectionString: process.env.DATABASE_ADMIN_URL! });
  await cleanup.connect();
  try {
    await cleanup.query('BEGIN');
    await purge(cleanup);
    await cleanup.query('COMMIT');
  } catch (error) {
    await cleanup.query('ROLLBACK');
    throw error;
  } finally {
    await cleanup.end();
  }
}
