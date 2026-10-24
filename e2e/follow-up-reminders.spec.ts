import { test, expect, openApp } from './fixtures';

const API_URL = process.env.VITE_API_URL ?? 'http://localhost:8080';

/**
 * A task cannot be created already overdue, so the reminders here are due
 * today — which is when they first appear in the queue.
 */
const DUE_TODAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: process.env.CLINIC_TIME_ZONE ?? 'America/Toronto',
}).format(new Date());

test('due reminders survive reload; snooze and acknowledgement do not complete the work', async ({ alicePage: page }) => {
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  const http = page.context().request;
  const refreshed = await http.post(`${API_URL}/auth/refresh`);
  expect(refreshed.ok()).toBeTruthy();
  const session = await refreshed.json() as { accessToken: string; user: { id: string } };
  const headers = { Authorization: `Bearer ${session.accessToken}` };
  const title = `Synthetic reminder ${Date.now()}`;
  const inserted = await http.post(`${API_URL}/data/tasks`, { headers, data: {
    physician_id: session.user.id, title, status: 'pending', due_date: DUE_TODAY, priority: 'medium', task_type: 'follow-up',
  } });
  expect(inserted.ok()).toBeTruthy();
  const [task] = await inserted.json() as { id: string }[];
  const panel = page.getByRole('region', { name: 'Follow-up reminders', exact: true });
  await panel.getByRole('button', { name: 'Refresh commitments' }).click();
  const row = panel.getByRole('listitem').filter({ hasText: title });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Snooze until tomorrow' }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(panel).toBeVisible();
  await expect(panel.getByText(title)).toHaveCount(0);
  const read = await http.get(`${API_URL}/data/tasks?id=eq.${task.id}`, { headers });
  const [saved] = await read.json() as { status: string; due_date: string; reminder_snoozed_until: string | null; updated_at: string }[];
  expect(saved.status).toBe('pending');
  expect(saved.due_date).toBe(DUE_TODAY);
  expect(saved.reminder_snoozed_until).toBeTruthy();
  // Close explicitly through the audited endpoint to leave no outstanding
  // synthetic work. This is an assertion about a reminder, not a referral.
  const closed = await http.post(`${API_URL}/rpc/act_on_follow_up_task`, { headers, data: {
    p_task_id: task.id, p_expected_updated_at: saved.updated_at, p_action: 'complete', p_outcome: 'no-action-needed',
  } });
  expect(closed.ok()).toBeTruthy();
});

test('the dashboard requires a closure reason and persists acknowledgement separately', async ({ alicePage: page }) => {
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  const http = page.context().request;
  const refreshed = await http.post(`${API_URL}/auth/refresh`);
  expect(refreshed.ok()).toBeTruthy();
  const session = await refreshed.json() as { accessToken: string; user: { id: string } };
  const headers = { Authorization: `Bearer ${session.accessToken}` };
  const title = `Synthetic acknowledge ${Date.now()}`;
  const inserted = await http.post(`${API_URL}/data/tasks`, { headers, data: {
    physician_id: session.user.id, title, status: 'pending', due_date: DUE_TODAY, priority: 'medium', task_type: 'follow-up',
  } });
  expect(inserted.ok()).toBeTruthy();
  const [task] = await inserted.json() as { id: string }[];
  const panel = page.getByRole('region', { name: 'Follow-up reminders', exact: true });
  await panel.getByRole('button', { name: 'Refresh commitments' }).click();
  const row = panel.getByRole('listitem').filter({ hasText: title });
  await row.getByRole('button', { name: 'Complete', exact: true }).click();
  await row.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(row.getByRole('alert')).toHaveText('Choose what closing this reminder means.');
  await row.getByRole('button', { name: 'Back', exact: true }).click();
  await row.getByRole('button', { name: 'Acknowledge for today' }).click();
  await expect(row).toHaveCount(0);
  const read = await http.get(`${API_URL}/data/tasks?id=eq.${task.id}`, { headers });
  const [saved] = await read.json() as { status: string; reminder_acknowledged_on: string | null; updated_at: string }[];
  expect(saved.status).toBe('pending');
  expect(saved.reminder_acknowledged_on).toBeTruthy();
  const closed = await http.post(`${API_URL}/rpc/act_on_follow_up_task`, { headers, data: {
    p_task_id: task.id, p_expected_updated_at: saved.updated_at, p_action: 'complete', p_outcome: 'no-action-needed',
  } });
  expect(closed.ok()).toBeTruthy();
});
