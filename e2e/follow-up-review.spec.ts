import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { test, expect, API_URL, openApp, PATIENTS, listName } from './fixtures';

const { Client } = createRequire(new URL('../server/package.json', import.meta.url))(
  'pg',
) as typeof import('../server/node_modules/pg');

test('a clinician logs a referral check and reviews labs around the signed visit', async ({
  alicePage: page,
}) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(15000);
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname))
    throw Error('Use a local synthetic database only.');
  const session = (await (await page.request.post(API_URL + '/auth/refresh')).json()) as {
    user: { id: string };
  };
  const user = session.user.id;
  const visit = randomUUID(),
    referral = randomUUID();
  const db = new Client({ connectionString: url });
  const specialist = 'Synthetic office ' + referral.slice(0, 8),
    label = 'Marker review ' + visit.slice(0, 8);
  const marker = 'Marker ' + visit.slice(0, 8);
  const patient = PATIENTS.alice[0];
  await db.connect();
  try {
    const { id } = (
      await db.query(
        'SELECT id FROM public.patients WHERE physician_id=$1 AND first_name=$2 AND last_name=$3 AND archived_at IS NULL',
        [user, patient.first, patient.last],
      )
    ).rows[0];
    await db.query(
      `INSERT INTO public.referrals(id,physician_id,patient_id,patient_name,specialist_name,specialty,reason,urgency,status,created_at)
      VALUES($1,$2,$3,'Synthetic',$4,'General','Test','urgent','pending',now()-interval '20 days')`,
      [referral, user, id, specialist],
    );
    await db.query(
      `INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,chief_complaint,notes,status,signed_at,signed_by)
      VALUES($1,$2,$3,'Synthetic',$4,'Synthetic chart','approved',now()-interval '14 days',$2)`,
      [visit, user, id, label],
    );
    await db.query(
      `INSERT INTO public.lab_results(physician_id,patient_id,patient_name,test_name,test_date,value,unit)
      SELECT $1,$2,'Synthetic',$3,current_date+d,v,'mg' FROM (VALUES(-20,6),(-5,8)) AS results(d,v)`,
      [user, id, marker],
    );
    await page.setViewportSize({ width: 1440, height: 1200 });
    await openApp(page);
    const button = (name: string) => page.getByRole('button', { name, exact: true }).first();
    await button('End of Day').click();
    const queue = page.getByRole('region', { name: 'Reconcile labs and reports' });
    const markers = queue.getByRole('listitem').filter({ hasText: marker });
    await button('Reconcile labs and reports').click();
    await expect(markers).toHaveCount(2);
    await markers.last().getByRole('button', { name: 'Compare prior reading' }).click();
    await expect(markers.last()).toContainText('Change from prior reading · 2 mg');
    await button('Reconcile labs and reports').click();
    await button('Track all referrals').click();
    const row = page
      .getByRole('listitem')
      .filter({ hasText: specialist })
      .filter({ has: page.getByRole('button', { name: 'Review follow-up', exact: true }) })
      .last();
    await row.getByRole('button', { name: 'Review follow-up' }).click();
    await row.getByLabel('Outcome').selectOption('waiting');
    const next = row.getByLabel('Next check', { exact: true });
    await next.fill((await next.getAttribute('min'))!);
    await expect(row.getByRole('button', { name: 'Save check' })).toBeDisabled();
    await row.getByRole('checkbox').check();
    await row.getByRole('button', { name: 'Save check' }).click();
    await expect(page.getByText('Check recorded', { exact: true })).toBeVisible();
    await row.getByRole('button', { name: 'Review follow-up' }).click();
    await expect(row.getByRole('listitem')).toContainText('Still waiting');
    expect(
      (await db.query('SELECT status,acknowledged_at FROM public.referrals WHERE id=$1', [referral])).rows[0],
    ).toEqual({ status: 'pending', acknowledged_at: null });

    await button('Patients').click();
    await page.getByText(listName(patient), { exact: true }).first().click();
    await page.getByRole('tab', { name: 'Clinical workflows', exact: true }).click();
    await page.getByText('Chart trends, research alerts and EMR schedule', { exact: true }).click();
    await button('Review chart history').click();
    await button('Compare labs around a visit or prescription').click();
    const event = page.getByRole('combobox', { name: 'Chart event', exact: true });
    await event.selectOption(
      (await event.locator('option').filter({ hasText: label }).getAttribute('value'))!,
    );
    await button('Compare results').click();
    const series = page.getByRole('combobox', { name: 'Test and unit', exact: true });
    await series.selectOption(
      (await series.locator('option').filter({ hasText: marker }).getAttribute('value'))!,
    );
    await expect(page.getByText('+2 mg', { exact: true })).toBeVisible();
    const region = page
      .locator('section')
      .filter({ has: page.getByRole('img', { name: marker + ' · mg' }) })
      .last();
    await region.getByRole('button', { name: 'View source', exact: true }).first().click();
    await expect(region.locator('div.whitespace-pre-wrap')).toContainText(marker);
    await region.getByRole('button', { name: 'Results follow-up', exact: true }).first().click();
    const follow = page.getByRole('dialog', { name: 'Results follow-up', exact: true });
    await expect(follow.locator('pre')).toContainText(marker);
    const add = follow.getByRole('button', { name: 'Add result to worklist' });
    await expect(add).toBeDisabled();
    await follow.getByLabel(/This source belongs to this patient/).check();
    await add.click();
    await expect(follow.getByRole('button', { name: 'Record clinician review' })).toBeDisabled();
    await follow.getByRole('button', { name: 'Close result follow-up' }).click();
    const resume = region.getByRole('button', { name: 'Resume follow-up' });
    await expect(resume).toHaveCount(1);
    await resume.click();
    await expect(follow.getByRole('button', { name: 'Record clinician review' })).toBeVisible();
    await expect(add).toHaveCount(0);
    await follow.getByRole('button', { name: 'Close result follow-up' }).click();
    await expect(resume).toBeVisible();

    await button('End of Day').click();
    await button('Reconcile labs and reports').click();
    const tracked = markers.filter({ has: page.getByRole('button', { name: 'Resume follow-up' }) });
    await expect(tracked).toContainText('Needs review');
    await tracked.getByRole('button', { name: 'Resume follow-up' }).click();
    await follow.getByLabel(/I confirm the selected next step/).check();
    await follow.getByRole('button', { name: 'Record clinician review' }).click();
    await expect(follow.getByRole('button', { name: 'Record communication outcome' })).toBeVisible();
    await follow.getByRole('button', { name: 'Close result follow-up' }).click();
    await expect(tracked).toContainText('Communication needed');
    await db.query(
      'UPDATE public.lab_results SET value=value+1 WHERE test_name=$1 AND physician_id=$2',
      [marker, user],
    );
    await queue.getByRole('button', { name: 'Refresh results' }).click();
    await expect(tracked).toContainText('Changed lab');
    await tracked.getByRole('button', { name: 'Resume follow-up' }).click();
    await expect(follow.getByText(/The result changed since/)).toBeVisible();
    await expect(follow.getByRole('button', { name: 'Restart review of current result' })).toBeDisabled();
    await expect(follow.getByRole('button', { name: 'Record communication outcome' })).toHaveCount(0);
    await follow.getByRole('button', { name: 'Close result follow-up' }).click();
    await expect(tracked).toContainText('Changed lab');
  } finally {
    try {
      // Limit signed-note cleanup to this run's synthetic IDs on the local test database.
      await db.query('BEGIN');
      await db.query("SET LOCAL app.allow_destructive_purge='on'");
      await db.query(
        `DELETE FROM public.result_followthrough WHERE physician_id=$1 AND source_kind='lab'
          AND source_id IN (SELECT id FROM public.lab_results WHERE test_name=$2 AND physician_id=$1)`,
        [user, marker],
      );
      await db.query('DELETE FROM public.lab_results WHERE test_name=$1 AND physician_id=$2', [marker, user]);
      await db.query('DELETE FROM public.patient_notes WHERE id=$1 AND physician_id=$2', [visit, user]);
      await db.query('DELETE FROM public.referrals WHERE id=$1 AND physician_id=$2', [referral, user]);
      await db.query('COMMIT');
    } finally {
      await db.end();
    }
  }
});
