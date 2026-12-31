import { auditHeaders } from '../src/lib/ontarioAudit';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { test, expect, signInAs, OHIP_ACCOUNTS, API_URL } from './fixtures';

const { Client } = createRequire(new URL('../server/package.json', import.meta.url))(
  'pg',
) as typeof import('../server/node_modules/pg');

test('Ontario clinician saves a draft, reviews a test file and records a payment after reload', async ({
  page,
}) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw Error('Use a local synthetic database only.');
  await signInAs(page, OHIP_ACCOUNTS.clinician);
  const session = (await (await page.request.post(API_URL + '/auth/refresh')).json()) as {
    user: { id: string };
    accessToken: string;
  };
  const owner = session.user.id;
  const headers = { Authorization: 'Bearer ' + session.accessToken };
  const patient = randomUUID(),
    note = randomUUID(),
    name = 'Billing ' + patient.slice(0, 8);
  const token = 'V-A' + note.slice(0, 7).toUpperCase();
  let importId: string | undefined;
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await db.query(
      "INSERT INTO public.patients (id,physician_id,first_name,last_name,date_of_birth,health_card_number,health_card_province) VALUES($1,$2,'Synthetic',$3,'1980-04-01','9876543217AB','ON')",
      [patient, owner, name],
    );
    await db.query(
      "INSERT INTO public.patient_notes (id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,$4,'Synthetic assessment completed during extended visit','approved',now(),$2)",
      [note, owner, patient, name],
    );
    const schedule = [
      {
        from: '2020-01-01',
        through: '2099-12-31',
        source: note,
        codes: [
          {
            code: 'A007A',
            description: 'Synthetic assessment',
            unitCents: 3745,
            review: { phrases: ['Synthetic assessment'] },
          },
          {
            code: 'K030A',
            description: 'Sample additional service',
            unitCents: 500,
            review: { phrases: ['extended visit'], withAny: ['A007A'] },
          },
        ],
      },
    ];
    const endpoint = API_URL + '/clinical/connected/ohip/book';
    const rates = await page.request.post(endpoint, { headers, data: { schedule } });
    expect(rates.ok()).toBe(true);
    const bookHash = (await rates.json()).hash;
    expect((await page.request.post(endpoint, { headers, data: { schedule, approve: bookHash } })).ok()).toBe(
      true,
    );
    const board = page
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: 'Visit billing and reconciliation' }) })
      .last();
    const button = (text: string) => board.getByRole('button', { name: text, exact: true });
    const visit = board.getByRole('button', { name: new RegExp(name) });
    async function review() {
      await page.getByRole('button', { name: 'End of Day', exact: true }).first().click();
      await board.locator('summary').first().click();
      await button('Review visits').click();
      await expect(visit).toBeVisible();
    }
    await review();
    const book = board
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: 'My OHIP fee book' }) })
      .last();
    await book.locator('summary').first().click();
    await book.getByText('Test fee suggestions', { exact: true }).click();
    await book.getByRole('textbox', { name: 'Fee code', exact: true }).fill('K030A');
    await button('Run examples').click();
    await expect(book.getByRole('row', { name: /Documented service/ })).toContainText('K030A');
    await expect(book.getByRole('row', { name: /Without the base fee/ })).toContainText('No match');
    await expect(book.getByRole('row', { name: /Negated service/ })).toContainText('No match');
    const proposal = {
      ...schedule[0],
      codes: [
        ...schedule[0].codes,
        {
          code: 'A006A',
          description: 'Test additional service',
          unitCents: 600,
          review: { phrases: ['Synthetic assessment'] },
        },
      ],
    };
    await book.locator('input[type=file]').setInputFiles({
      name: 'proposal.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify([proposal])),
    });
    await button('Impact on signed visits').click();
    const impact = book.getByRole('region', { name: 'Impact on signed visits' });
    await expect(button('Compare visit suggestions')).toBeDisabled();
    await impact.getByRole('checkbox').check();
    await button('Compare visit suggestions').click();
    const changed = impact.getByRole('listitem').filter({ hasText: name });
    await expect(changed).toContainText('A006A · Added');
    await expect(impact.locator('blockquote')).toHaveCount(0);
    await changed.getByRole('button', { name: 'Review changed suggestions' }).click();
    await expect(changed.locator('blockquote')).toContainText('Synthetic assessment completed');
    await expect(changed).toContainText('Test additional service');
    await button('Impact on signed visits').click();
    await expect(impact.locator('blockquote')).toHaveCount(0);
    await book.locator('summary').first().click();
    await button('Review fee opportunities').click();
    await button('Check the evidence').click();
    await expect(board.locator('blockquote')).toContainText('Synthetic assessment completed');
    await board.getByLabel('Reason to dismiss').selectOption('unsupported');
    await expect(button('Dismiss suggestion')).toBeDisabled();
    await board.getByLabel('Record this decision without changing the claim').check();
    await button('Dismiss suggestion').click();
    await expect(visit).not.toContainText('A007A');
    await button('Review fee opportunities').click();
    await button('Check the evidence').click();
    await board.getByLabel('Record this decision without changing the claim').check();
    await button('Restore for review').click();
    await expect(visit).toContainText('A007A');
    expect((await db.query('SELECT id FROM public.ohip_claims WHERE note_id=$1', [note])).rowCount).toBe(0);
    const historical = board.locator('summary').filter({ hasText: '90-day billing audit' });
    await historical.click();
    await button('Try synthetic data').click();
    await expect(board.locator('.ha-tiles')).toContainText('75.00');
    await expect(board.locator('.ha-tiles')).toContainText('24.00');
    const panel = board.locator('.ha-panel');
    await expect(panel.getByText('Save coded case')).toHaveCount(0);
    await button('Clear').click();
    const day = await panel.getByLabel('Through', { exact: true }).inputValue();
    const file = (revision: number) => ({
      name: 'coded.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        auditHeaders.services +
          '\n' +
          token +
          ',M-00AA,' +
          day +
          ',FFS,1,' +
          revision +
          ',X100A,1,,3000,' +
          (revision === 1 ? 'rejected,0,EX,' : 'paid,3000,,R-01AA'),
      ),
    });
    await panel.locator('input[type=file]').first().setInputFiles(file(1));
    await button('Run local audit').click();
    const queue = panel
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: 'Audit follow-up' }) })
      .first();
    await queue.locator('summary').first().click();
    await queue.getByRole('combobox', { name: 'Service history' }).selectOption('0');
    await button('Save coded case').click();
    const source = queue.locator('summary').filter({ hasText: token });
    await expect(source).toContainText('$0.00');
    await queue.getByLabel('Later service export').setInputFiles(file(2));
    await expect(source).toContainText('R-01AA');
    await source.click();
    await button('Verify and save this revision').click();
    await expect(source).toContainText('Closed');
    await button('Refresh cases').click();
    await expect(source).toContainText('$30.00 / $30.00');
    await historical.click();
    await expect(board.locator('.ha-panel')).toHaveCount(0);
    await expect(visit).toBeVisible();
    const calendar = board.getByText('Corrections and filing calendar', { exact: true });
    await calendar.click();
    await board.getByRole('button', { name: /Initial filing/ }).click();
    const filing = board.locator('summary').filter({ hasText: name }).first();
    await expect(filing).toBeVisible();
    await calendar.click();
    await board.getByRole('button', { name: /Potential missed billing/ }).click();
    await expect(visit).toBeVisible();
    await button('Needs attention').click();
    await visit.click();
    await button('Prepare OHIP claim').click();
    const service = board.getByRole('group', { name: /Service 1/ });
    const code = service.getByLabel('Fee code', { exact: true });
    await expect(code).toHaveValue('');
    const checks = board
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: 'Eligibility for service date' }) })
      .last();
    await checks.locator('summary').click();
    await checks.getByLabel('External check').selectOption('eligible');
    await checks.getByLabel('Confirmation reference').fill('HCV-SYNTHETIC');
    await checks.getByRole('checkbox').check();
    await button('Record eligibility result').click();
    await expect(checks.locator('summary')).toContainText('Eligible');
    await button('Find documented services').click();
    const suggestion = button('Add reviewed service · A007A');
    await expect(suggestion).toBeVisible();
    await expect(code).toHaveValue('');
    await suggestion.click();
    await expect(code).toHaveValue('A007A');
    await expect(service.getByLabel('Diagnostic code', { exact: true })).toHaveValue('');
    await expect(service.getByLabel('Total in CAD cents', { exact: true })).toHaveValue('3745');
    await service.getByLabel('Diagnostic code', { exact: true }).fill('250');
    await expect(service.getByLabel('Total in CAD cents', { exact: true })).not.toBeEditable();
    await button('Save draft').click();
    await expect(visit).toContainText('draft');
    await expect(visit).toContainText('K030A');
    await visit.click();
    await button('Review OHIP claim').click();
    await expect(code).toHaveValue('A007A');
    await expect(service.getByLabel('Diagnostic code', { exact: true })).toHaveValue('250');
    await expect(service.getByLabel('Total in CAD cents', { exact: true })).toHaveValue('3745');
    const audit = board.getByText('Audit preparation', { exact: true });
    await audit.click();
    const proof = page.waitForEvent('download');
    await button('Confirm confidential export').click();
    const auditFile = await proof;
    expect(auditFile.suggestedFilename()).toMatch(/^ohip-review-.*\.json$/);
    expect(await readFile((await auditFile.path())!, 'utf8')).not.toContain('9876543217');
    await button('Review billing details').click();
    const ready = board.getByRole('button', { name: /Mark ready/ });
    await expect(ready).toBeDisabled();
    await board.getByLabel('I verified the visit, codes, requirements and fees.').check();
    await ready.click();
    await expect(visit).toContainText('ready');
    const id = (await db.query('SELECT id FROM public.ohip_claims WHERE note_id=$1', [note])).rows[0].id;
    await page.request.patch(API_URL + '/data/ohip_claims?id=eq.' + id, {
      headers,
      data: { status: 'draft' },
    });
    const overwritten = await page.request.post(API_URL + '/data/ohip_claims?on_conflict=id', {
      headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
      data: {
        id,
        physician_id: owner,
        patient_id: patient,
        health_number: '9876543217',
        patient_dob: '1980-04-01',
        status: 'draft',
      },
    });
    expect(overwritten.status()).toBe(403);
    expect((await db.query('SELECT status FROM public.ohip_claims WHERE id=$1', [id])).rows[0].status).toBe(
      'ready',
    );
    await board.locator('summary', { hasText: 'OHIP batches' }).click();
    await board.getByLabel('Billing number', { exact: true }).fill('123456');
    await board.getByLabel('MOH office').fill('P');
    await board.getByRole('checkbox', { name: new RegExp(name) }).check();
    await board.getByLabel('I checked the provider and selected claims for testing.').check();
    const downloading = page.waitForEvent('download');
    await board.getByRole('button', { name: /Generate test file/ }).click();
    expect((await downloading).suggestedFilename()).toMatch(/^HG123456\.\d{12}\.txt$/);
    await expect(visit).toContainText('batched');
    await page.reload();
    await review();
    await button('Record upload').click();
    await board.getByLabel('Upload reference').fill('Synthetic test upload');
    await button('I uploaded this entire file through GO Secure').click();
    await expect(visit).toContainText('submitted');
    const priorities = board.locator('details').filter({ has: page.locator('summary', { hasText: 'Recovery priorities' }) }).last();
    const priorityHeader = priorities.locator('summary').first();
    await priorityHeader.click();
    await priorities.getByRole('combobox', { name: 'Filter', exact: true }).selectOption('waiting');
    await expect(priorities.getByRole('status')).toContainText('$37.45');
    await expect(priorities.getByRole('button', { name: new RegExp(name) })).toBeVisible();
    await priorityHeader.click();
    const recovery = board
      .locator('details')
      .filter({
        has: page.locator('summary', { hasText: 'OHIP revenue recovery' }),
      })
      .last();
    const dashboard = recovery.locator('summary').first();
    const imported = await page.request.post(API_URL + '/billing/ohip/remittances', {
      headers: { ...headers, 'Content-Type': 'text/plain' },
      data: JSON.stringify({
        format: 'gptdoc.synthetic-remittance.v1',
        kind: 'ra',
        period: '202609',
        sample: note,
        lines: [
          {},
          {
            healthNumber: '9876543217',
            serviceDate: '2026-09-04',
            feeCode: 'Z909A',
            submittedCents: 2700,
            paidCents: 2000,
            adjustmentCents: -700,
            rejectionText: 'Synthetic restricted detail',
          },
        ],
      }),
    });
    expect(imported.ok()).toBe(true);
    const receipt = await imported.json();
    importId = receipt.remittanceId;
    expect(receipt.unmatchedCount).toBe(1);
    await dashboard.click();
    await recovery.getByRole('button', { name: '0–29' }).click();
    await expect(recovery.getByRole('button', { name: new RegExp(name) })).toContainText(
      'Awaiting payment · $37.45',
    );
    const downloaded = page.waitForEvent('download');
    await recovery.getByRole('button', { name: 'Export summary CSV' }).click();
    const csvFile = await downloaded;
    expect(csvFile.suggestedFilename()).toMatch(/^ohip-recovery-\d{4}-\d{2}-\d{2}\.csv$/);
    const snapshot = await readFile(await csvFile.path(), 'utf8');
    expect(snapshot).toContain(',awaiting,0,29,,');
    expect(snapshot).not.toContain(name);
    expect(snapshot).not.toContain(note);
    expect(snapshot).not.toMatch(/9876543217|Z909A|Synthetic restricted detail|Synthetic test upload/);
    await recovery.getByRole('button', { name: /^Unmatched/ }).click();
    const exception = recovery.getByRole('article').filter({ hasText: 'Z909A' }).first();
    await expect(exception).toContainText('#2');
    await expect(exception).not.toContainText('9876543217');
    await expect(exception).not.toContainText('Synthetic restricted detail');
    await exception.getByRole('button', { name: 'Start review' }).click();
    await exception.getByRole('button', { name: 'Save review' }).click();
    await expect(exception).toContainText('Under review');
    await exception.getByRole('button', { name: 'Mark reviewed externally' }).click();
    await exception.getByRole('button', { name: 'I verified this line externally' }).click();
    await recovery.getByRole('button', { name: /^Reviewed externally/ }).click();
    await exception.locator('summary').click();
    await expect(exception.getByRole('list')).toContainText('Under review');
    await exception.getByRole('button', { name: 'Reopen' }).click();
    await exception.getByRole('button', { name: 'Save review' }).click();
    await recovery.getByRole('button', { name: /^Unmatched/ }).click();
    await expect(exception).toContainText('Reopened');
    await recovery.getByRole('button', { name: /^No follow-up yet/ }).click();
    const choose = recovery.getByRole('checkbox', { name: new RegExp('Select submission.*' + name) });
    await choose.check();
    const plan = recovery.getByRole('button', { name: 'Preview reminders · 1' });
    await expect(plan).toBeDisabled();
    const reviewDate = recovery.getByLabel('Next review date');
    await reviewDate.fill((await reviewDate.getAttribute('min'))!);
    await plan.click();
    await expect(recovery.getByRole('listitem').filter({ hasText: name })).toContainText('$37.45');
    await recovery.getByRole('button', { name: 'Confirm reminders · 1' }).click();
    await expect(recovery.getByText(/Reminders scheduled · 1/)).toBeVisible();
    await recovery.getByRole('button', { name: /^Due or changed/ }).click();
    await expect(recovery.getByRole('button', { name: new RegExp(name) })).toContainText('Due');
    await dashboard.click();
    const period = board.getByText('Month-end review', { exact: true });
    await period.click();
    await expect(board.getByText('By report date', { exact: true })).toBeVisible();
    await period.click();
    const reports = board.locator('summary', { hasText: 'First report and current payments' });
    await reports.click();
    const local = board
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Local OHIP' }) })
      .last();
    await local.getByRole('button', { name: /Awaiting first report/ }).click();
    await expect(visit).toBeVisible();
    await visit.click();
    await button('Review OHIP claim').click();
    const payment = board
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: 'Record remittance or batch error' }) })
      .last();
    await payment.getByLabel('Report reference').fill('Synthetic test advice');
    const report = payment.getByLabel('Report date');
    await report.fill((await report.getAttribute('max'))!);
    await payment.getByRole('combobox', { name: 'Outcome' }).selectOption('paid');
    await board.getByLabel('I verified the full payment for each service against the report.').check();
    await board.getByRole('button', { name: /Record outcome/ }).click();
    await expect(visit).toHaveCount(0);
    await button('OHIP claims').click();
    await expect(visit).toContainText('paid');
    // Compare the same clinic population before and after a revision. Other
    // visits may already be present in this synthetic database.
    async function exportMonth() {
      const download = button('Export monthly outcomes');
      if (!(await download.isVisible())) await reports.click();
      const received = page.waitForEvent('download');
      await download.click();
      const file = await received;
      expect(file.suggestedFilename()).toBe('billing-outcomes.csv');
      const csv = await readFile(await file.path(), 'utf8');
      for (const secret of [name, note, patient, '9876543217', 'A007A', 'Synthetic test advice'])
        expect(csv).not.toContain(secret);
      const [header, ...lines] = csv.trim().split(/\r?\n/);
      const row = lines.find((line) => line.includes(',ohip,'))!.split(',');
      return Object.fromEntries(header.split(',').map((key, i) => [key, row[i]]));
    }
    const first = await exportMonth();
    expect(Number(first.first_paid_as_billed)).toBeGreaterThan(0);
    await visit.click();
    await button('Review OHIP claim').click();
    await board.locator('summary', { hasText: 'Synthetic test upload' }).click();
    await expect(board.getByText(/Synthetic test advice/)).toBeVisible();
    const deposits = board
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: 'Bank deposits across all dates' }) })
      .last();
    await deposits.locator('summary').click();
    await deposits.getByText('Match bank deposits', { exact: true }).click();
    const statement = {
      name: 'synthetic.csv', mimeType: 'text/csv',
      buffer: Buffer.from('date,reference,amount\n' + day + ',' + note + ',37.00'),
    };
    await deposits.getByLabel('Import CSV').setInputFiles(statement);
    await deposits.getByRole('button', { name: 'Use bank row' }).click();
    const advice = deposits.getByRole('checkbox', { name: /Synthetic test advice/ });
    await expect(advice).not.toBeChecked();
    await expect(deposits.getByLabel('Deposit reference')).toHaveValue(note);
    await expect(deposits.getByLabel('Bank amount in CAD cents')).toHaveValue('3700');
    await advice.check();
    await deposits.getByLabel('I checked the bank statement and report totals.').check();
    await expect(button('Record deposit')).toBeDisabled();
    await deposits.getByLabel('Reason for difference').fill('Test deduction');
    await deposits.getByLabel('I checked the bank statement and report totals.').check();
    await button('Record deposit').click();
    const match = deposits.locator('summary', { hasText: note });
    await expect(match).toContainText('-$0.45');
    await deposits.getByText('Match bank deposits', { exact: true }).click();
    await deposits.getByLabel('Import CSV').setInputFiles(statement);
    await expect(deposits.getByText('Previously recorded', { exact: true })).toBeVisible();
    await expect(deposits.getByRole('button', { name: 'Use bank row' })).toHaveCount(0);
    await deposits.getByRole('button', { name: 'Clear statement' }).click();
    await match.click();
    await button('Reverse match').click();
    await deposits.getByLabel('Reason for reversal').fill('Test correction');
    await button('Release reports for matching').click();
    await expect(match).toContainText('Reversed');
    await expect(deposits.getByRole('checkbox', { name: /Synthetic test advice/ })).toBeVisible();
    // A later payment revision belongs to the original uploaded position.
    // Tracking or closing a local inquiry must never revise that amount.
    const follow = board
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: 'OHIP payment follow-up across all dates' }) })
      .last();
    const expand = () => follow.locator('summary').first().click();
    const claim = follow.getByRole('button', { name: new RegExp(name) });
    const filter = follow.getByRole('combobox', { name: 'Filter', exact: true });
    const inquiry = follow.locator('summary', { hasText: 'Track a payment inquiry' });
    const stage = follow.getByRole('combobox', { name: 'Follow-up action' });
    const save = follow.getByRole('button', { name: 'Save follow-up' });
    const checked = follow.getByLabel('I checked the file and the follow-up action.');
    await expand();
    await filter.selectOption('all');
    await claim.click();
    await inquiry.click();
    await stage.selectOption('sent');
    const due = follow.getByLabel('Next review date');
    await due.fill((await due.getAttribute('min'))!);
    await checked.check();
    await expect(save).toBeDisabled();
    await follow.getByLabel('Inquiry reference').fill('INQ-' + note);
    await expect(checked).not.toBeChecked();
    await checked.check();
    await save.click();
    await expect(claim).toContainText('Due');
    await expect(follow.locator('summary').first()).toContainText(/Due or changed · [1-9]/);
    await filter.selectOption('due');
    await claim.click();
    await expect(follow.getByText('INQ-' + note, { exact: true })).toBeVisible();
    await follow.locator('summary', { hasText: 'Record a revised payment' }).click();
    await follow.getByLabel('Report reference', { exact: true }).fill('Revision-' + note);
    const revised = follow.getByLabel('Report date', { exact: true });
    const today = (await revised.getAttribute('max'))!;
    await revised.fill(today);
    await follow.getByRole('combobox', { name: 'Outcome' }).selectOption('adjusted');
    await follow.getByLabel('Reason code', { exact: true }).fill('AD');
    const ack = follow.getByLabel('I verified the full payment for each service against the report.');
    await ack.check();
    const submit = follow.getByRole('button', { name: /Record outcome/ });
    await expect(submit).toBeDisabled();
    await follow.getByLabel('Paid in CAD cents').fill('3600');
    await expect(ack).not.toBeChecked();
    await expect(follow.getByText(/Change in payment/)).toContainText('-$1.45');
    await ack.check();
    await submit.click();
    await expect(follow).not.toHaveAttribute('open', '');
    const corrected = await exportMonth();
    expect(corrected).toEqual({
      ...first,
      current_paid_cad_cents: String(Number(first.current_paid_cad_cents) - 145),
      change_cad_cents: String(Number(first.change_cad_cents) - 145),
    });
    await dashboard.click();
    await recovery.getByRole('button', { name: /^Shortfall/ }).click();
    await expect(recovery.getByRole('button', { name: new RegExp(name) })).toContainText('Shortfall · $1.45');
    await dashboard.click();
    await expand();
    await expect(claim).toContainText('New report since last review');
    await expect(claim).toContainText('Shortfall · $1.45');
    await claim.click();
    await inquiry.click();
    await stage.selectOption('closed');
    await checked.check();
    await save.click();
    await expect(claim).toHaveCount(0);
    await filter.selectOption('closed');
    await follow.getByRole('searchbox').fill('INQ-' + note);
    await follow.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(claim).toContainText('Closed');
    await expect(claim).toContainText('Shortfall · $1.45');
    await deposits.locator('summary').first().click();
    await expect(deposits.getByRole('checkbox', { name: new RegExp('Revision-' + note) })).toBeVisible();
    expect(
      (await db.query('SELECT paid_cents FROM private.ohip_reviews WHERE claim_id=$1', [id])).rows[0]
        .paid_cents,
    ).toBe(3600);
    await claim.click();
    const worksheet = follow
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: 'Revise payments for this file' }) })
      .last();
    await worksheet.locator('summary').click();
    const readyFile = page.waitForEvent('download');
    await worksheet.getByRole('button', { name: 'Download worksheet' }).click();
    const stream = await (await readyFile).createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk);
    const sheet = Buffer.concat(chunks).toString();
    expect(sheet).toContain('payment_version,claim,line,');
    expect(sheet).toContain('A007A,3745,adjusted,3600,AD');
    expect(sheet).not.toContain(name);
    expect(sheet).not.toContain('9876543217');
    const reportRef = worksheet.getByLabel('New report reference');
    await reportRef.fill('Review-' + note);
    await worksheet.getByLabel('New report date').fill(today);
    await worksheet.getByLabel('Completed worksheet (CSV)').setInputFiles({
      name: 'review.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(sheet.replace('adjusted,3600,AD', 'paid,3745,')),
    });
    const preview = worksheet.getByRole('button', { name: 'Preview', exact: true });
    const approve = worksheet.getByRole('button', { name: /Approve reviewed payments/ });
    await preview.click();
    await expect(approve).toContainText('Change in payment $1.45');
    await reportRef.fill('Final-' + note);
    await expect(approve).toHaveCount(0);
    await preview.click();
    await approve.click();
    await expect(follow).not.toHaveAttribute('open', '');
    await expand();
    await expect(claim).toContainText('New report since last review');
    await expect(claim).toContainText('Paid · $37.45');
    await expect(claim).not.toContainText('Shortfall');
  } finally {
    await db.query('BEGIN');
    await db.query("SET LOCAL app.allow_destructive_purge='on'");
    await db.query('DELETE FROM private.audit_recovery WHERE physician_id=$1 AND visit=$2', [owner, token]);
    if (importId)
      await db.query('DELETE FROM public.ohip_remittances WHERE id=$1 AND physician_id=$2', [
        importId,
        owner,
      ]);
    await db.query("DELETE FROM private.ohip_books WHERE physician_id=$1 AND schedule->0->>'source'=$2", [
      owner,
      note,
    ]);
    await db.query('DELETE FROM private.ohip_deposits WHERE physician_id=$1 AND reference=$2', [owner, note]);
    await db.query('DELETE FROM public.ohip_claims WHERE patient_id=$1 AND physician_id=$2', [
      patient,
      owner,
    ]);
    await db.query('DELETE FROM public.patient_notes WHERE id=$1 AND physician_id=$2', [note, owner]);
    await db.query('DELETE FROM public.patients WHERE id=$1 AND physician_id=$2', [patient, owner]);
    await db.query('COMMIT');
    await db.end();
  }
});
