import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import {
  test,
  expect,
  signInAs,
  FRONT_DESK_ACCOUNTS,
  CALLBACK_ACCOUNTS,
  E2E_PASSWORD,
  API_URL,
} from './fixtures';

const { Client } = createRequire(new URL('../server/package.json', import.meta.url))(
  'pg',
) as typeof import('../server/node_modules/pg');

test('an old failed email can be reviewed from safety and reopened from the delivery log', async ({
  page,
}) => {
  test.setTimeout(120000);
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url || ![url, API_URL].every((s) => ['localhost', '127.0.0.1'].includes(new URL(s).hostname)))
    throw Error('Use an isolated local synthetic database and API.');
  await signInAs(page, FRONT_DESK_ACCOUNTS.clinician);
  const session = await (await page.request.post(API_URL + '/auth/refresh')).json();
  const owner = session.user.id;
  const patient = randomUUID(),
    attempt = randomUUID(),
    last = 'Delivery-' + attempt.slice(0, 8);
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await db.query(
      "INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$2,'Synthetic',$3,'1980-01-01')",
      [patient, owner, last],
    );
    await db.query(
      "INSERT INTO public.notification_log(id,physician_id,patient_id,channel,kind,status,sent_at) VALUES($1,$2,$3,'email','follow-up','failed',now()-interval '45 days')",
      [attempt, owner, patient],
    );
    const inbox = page.getByRole('button', { name: 'Clinical safety inbox' });
    await inbox.click();
    const safety = page.locator('section').filter({ has: inbox }).last();
    await safety.getByLabel('Filter', { exact: true }).selectOption('delivery');
    await safety.getByLabel('Overdue only').check();
    const failure = safety.getByRole('listitem').filter({ hasText: last });
    await failure.getByRole('button', { name: 'Review delivery' }).click();
    const save = failure.getByRole('button', { name: 'Save review' });
    await expect(save).toBeDisabled();
    await failure.getByLabel('Outcome').selectOption('reached');
    await failure.getByLabel('I verified the patient').check();
    await save.click();
    await expect(safety.getByText(/No matching items in these GPTDoc records/)).toBeVisible();
    await page.getByRole('button', { name: 'End of Day', exact: true }).first().click();
    await page.getByText('Clinical inbox and follow-up', { exact: true }).click();
    const button = page.getByRole('button', { name: 'Email and SMS delivery', exact: true });
    await button.click();
    const log = page.locator('section').filter({ has: button }).last();
    await log.getByRole('button', { name: 'Reviewed', exact: true }).click();
    const row = log.getByRole('article').filter({ hasText: last });
    await expect(row.getByText('Patient reached', { exact: true })).toBeVisible();
    await row.getByRole('button', { name: 'Review delivery' }).click();
    await row.getByLabel('Outcome').selectOption('reopen');
    await row.getByLabel('I verified the patient').check();
    await row.getByRole('button', { name: 'Save review' }).click();
    await expect(log.getByText('Saved', { exact: true })).toBeVisible();
    await log.getByRole('button', { name: /Needs follow-up/ }).click();
    await expect(row.getByText(/Overdue/)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await row.getByRole('button', { name: 'Review delivery' }).click();
    await row.getByLabel('Outcome').selectOption('retry');
    await expect(row.getByLabel('Next attempt')).toBeVisible();
    expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const result = await db.query(
      'SELECT decision FROM private.delivery_reviews WHERE physician_id=$1 AND attempt_id=$2 ORDER BY revision',
      [owner, attempt],
    );
    expect(result.rows.map((r) => r.decision)).toEqual(['reached', 'reopen']);
  } finally {
    await db.query('BEGIN');
    await db.query("SET LOCAL app.allow_destructive_purge='on'");
    await db.query('DELETE FROM public.patients WHERE id=$1 AND physician_id=$2', [patient, owner]);
    await db.query('COMMIT');
    await db.end();
  }
});

test('the named receptionist reports a contact and the clinician closes it', async ({ page, browser }) => {
  test.setTimeout(150000);
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url || ![url, API_URL].every((s) => ['localhost', '127.0.0.1'].includes(new URL(s).hostname)))
    throw Error('Use an isolated local synthetic database and API.');
  const { clinician, staff } = CALLBACK_ACCOUNTS;
  const deskContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const desk = await deskContext.newPage();
  const db = new Client({ connectionString: url });
  await db.connect();
  const patient = randomUUID(),
    last = 'Callback-' + patient.slice(0, 8);
  const owner = (await db.query('SELECT id FROM public.users WHERE email=$1', [clinician.email])).rows[0].id;
  try {
    await db.query(
      "INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth,phone,preferred_contact_method) VALUES($1,$2,'Synthetic',$3,'1980-01-01','4165550199','phone')",
      [patient, owner, last],
    );
    await db.query(
      "INSERT INTO public.notification_log(physician_id,patient_id,channel,kind,status) VALUES($1,$2,'email','follow-up','failed')",
      [owner, patient],
    );
    await signInAs(page, clinician);
    await page.getByRole('button', { name: 'End of Day', exact: true }).first().click();
    await page.getByText('Clinical inbox and follow-up', { exact: true }).click();
    const header = page.getByRole('button', { name: 'Email and SMS delivery', exact: true });
    const log = page.locator('section').filter({ has: header }).last();
    await header.click();
    await log.getByRole('button', { name: /Needs follow-up/ }).click();
    const attempt = log.getByRole('article').filter({ hasText: last });
    await attempt.getByRole('button', { name: 'Review delivery' }).click();
    await attempt.getByLabel('Outcome').selectOption('retry');
    const date = attempt.getByLabel('Next attempt');
    await date.fill((await date.getAttribute('min'))!);
    await attempt
      .getByLabel('Assigned to')
      .selectOption({ label: CALLBACK_ACCOUNTS.practice + ' · ' + staff.fullName });
    await attempt.getByLabel('I verified the patient and authorize').check();
    await attempt.getByRole('button', { name: 'Save review' }).click();
    await expect(attempt.getByText(staff.fullName, { exact: true })).toBeVisible();

    await desk.goto('/front-desk');
    await desk.locator('#email').fill(staff.email);
    await desk.locator('#password').fill(E2E_PASSWORD);
    await desk.getByRole('button', { name: 'Sign In', exact: true }).click();
    await desk.getByRole('button', { name: 'Assigned contacts' }).click();
    const contact = desk.getByRole('article').filter({ hasText: last });
    await expect(contact.getByText('4165550199')).toBeVisible();
    expect(await contact.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await contact.getByLabel('Outcome').selectOption('reached');
    await contact.getByLabel('I verified the patient').check();
    await contact.getByRole('button', { name: 'Report to clinician' }).click();
    await expect(desk.getByText('Saved', { exact: true })).toBeVisible();
    await expect(contact).toHaveCount(0);

    await page.bringToFront();
    if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
    await log.getByRole('button', { name: /^Front desk/ }).click();
    await expect(attempt.getByText(/Needs clinician review/)).toBeVisible();
    await attempt.getByRole('button', { name: 'Review delivery' }).click();
    await attempt.getByLabel('Outcome').selectOption('reached');
    await attempt.getByLabel('I verified the patient').check();
    await attempt.getByRole('button', { name: 'Save review' }).click();
    await expect(log.getByText('Saved', { exact: true })).toBeVisible();
    await expect(attempt).toHaveCount(0);
    await log.getByRole('button', { name: 'Reviewed', exact: true }).click();
    await expect(attempt.getByText('Patient reached', { exact: true })).toBeVisible();
  } finally {
    await deskContext.close();
    await db.query('BEGIN');
    await db.query("SET LOCAL app.allow_destructive_purge='on'");
    await db.query('DELETE FROM public.patients WHERE id=$1 AND physician_id=$2', [patient, owner]);
    await db.query('COMMIT');
    await db.end();
  }
});
