import { execFileSync } from 'node:child_process';
import { test, expect, caseMarker, finalizeNote, nav, noteRow, openApp, writeNote } from './fixtures';

test('finalizing locks the saved clinical text and removes edit and delete actions', async ({ alicePage: page }) => {
  const ref = caseMarker();
  const body = 'Synthetic entry for the sign-off test.';
  await openApp(page);
  await writeNote(page, ref, body);
  await noteRow(page, ref).click();
  await finalizeNote(page, ref);
  await openApp(page);
  await nav(page, 'Notes').click();
  await noteRow(page, ref).click();
  const field = page.getByRole('textbox', { name: 'Notes', exact: true });
  await expect(field).toHaveValue(body);
  await expect(field).toBeDisabled();
  await expect(page.getByText(/further edits|addendum if the chart needs a correction/i).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Save Changes|Finalize Note|Delete note/i })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
});

test('archiving a synthetic reference retains its note and identifies the chart as archived', async ({ alicePage: page }) => {
  const ref = caseMarker();
  const body = 'Synthetic entry retained after archive.';
  await openApp(page);
  await writeNote(page, ref, body);
  // V1 has no directory archive button. Arrange an archived owned chart, then
  // exercise the same reference through both active V1 entry points.
  const db = process.env.DATABASE_ADMIN_URL;
  if (!db) throw new Error('The archive fixture requires the e2e DATABASE_ADMIN_URL');
  const rows = execFileSync('psql', [db, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c',
    `UPDATE public.patients SET archived_at=now(), archive_reason='Synthetic archive test'
     WHERE external_reference='${ref}' AND physician_id=(SELECT id FROM public.users WHERE email='e2e.alice@example.test')
       AND archived_at IS NULL RETURNING id`],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  expect(rows).toMatch(/^[a-f0-9-]{36}$/);
  await openApp(page);
  await nav(page, 'Consultations').click();
  await page.getByRole('tabpanel').getByRole('button', { name: 'Start Consultation' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Consultation' });
  await dialog.getByLabel('Patient ID / MRN').fill(ref);
  await dialog.getByRole('button', { name: 'Start Consultation' }).click();
  await expect(page.getByText('This patient reference is archived', { exact: true })).toBeVisible();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await nav(page, 'Notes').click();
  await page.getByRole('button').filter({ hasText: `Follow-up ${ref}` }).click();
  await expect(page.getByLabel('Notes', { exact: true })).toHaveValue(body);
});
