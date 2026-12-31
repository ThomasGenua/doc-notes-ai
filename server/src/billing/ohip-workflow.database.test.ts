import { after, before, describe, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import type { Actor } from '../db.js';
import type { displayVisit } from './ohip-visit.js';

const configured = !!(
  process.env.DATABASE_URL &&
  process.env.DATABASE_ADMIN_URL &&
  process.env.JWT_SIGNING_KEY
);
const person = (): Actor => ({ userId: randomUUID(), email: randomUUID() + '@example.invalid' });
describe('Ontario signed-visit fee-for-service workflow', { skip: !configured }, () => {
  const actor = person(),
    other = person(),
    patient = randomUUID(),
    noteId = randomUUID(),
    second = randomUUID(),
    practice = randomUUID();
  let db: typeof import('../db.js');
  let action: typeof import('./ohip-workflow.js').ohipAction;
  let board: typeof import('./visit-board.js').billingBoard;
  let day: string;
  const run = <T = unknown>(a: string, b: unknown) => action(actor, a, b) as Promise<T>;
  const open = (note = noteId) => run<ReturnType<typeof displayVisit>>('open', { noteId: note });
  const denials = async () => (await board(actor, { from: day, through: day })).billing?.denials;
  async function current() {
    const data = (await board(actor, { from: day, through: day })).billing!;
    return data.items.find((i) => i.noteId === noteId)!;
  }
  type Queue = {
    today: string;
    count: number;
    short: number;
    excess: number;
    awaiting: number;
    items: Array<{
      file: string;
      batchId: string;
      day: string;
      age: number;
      changed: boolean;
      nextDay: string | null;
      report: string | null;
      paid: number | null;
      rejected: number;
    }>;
  };
  const scope = { practiceId: practice };
  const cases = (view: string) =>
    run<{ total: number; items: { amount: number; due: string; history: { current: boolean }[] }[] }>(
      'corrections',
      { ...scope, view },
    );
  const period = (month: string) =>
    run<{
      approval: string;
      current: boolean;
      statements: { id: string }[];
      summary: {
        bank: { first: number; adjustments: number };
        services: { paid: number };
        programs: { actual: number }[];
      };
    }>('period', { ...scope, month });
  const recovery = () =>
    run<{
      aging: Array<{ minAge: number; count: number; awaiting: number; short: number; excess: number }>;
      patterns: Array<{ feeCode: string; reason: string; claims: number; latest: string }>;
      imports: { unmatched: number; ambiguous: number; resolved: number };
      followUps: { due: number; upcoming: number; unplanned: number };
      week: { from: string; first: number; increase: number; decrease: number };
    }>('recovery', scope);
  const queue = (filter = 'open', search = '', offset = 0) =>
    run<Queue>('payments', { filter, search, offset });
  const inspect = (batchId: string, note = noteId) =>
    run<{
      stamp: string;
      history: Array<{ stage: string; report: string | null; reference: string | null }>;
      advice: Array<{ reference: string; lines: unknown[] }>;
    }>('payment', { batchId, noteId: note });
  const provider = { providerNumber: '123456', groupNumber: '0000', specialtyCode: '00', mohOfficeCode: 'P' };
  const line = { feeCode: 'A007A', diagnosticCode: '250', services: 2, feeCents: 6000 };
  const lines = [line, { ...line, feeCode: 'K030A', services: 1, feeCents: 2000 }];
  const schedule = [
    {
      from: '2000-01-01',
      through: '2099-12-31',
      source: 'Synthetic fixture',
      initial: { unit: 'days', value: 30 },
      resubmitDays: 7,
      codes: [
        {
          code: 'A007A',
          description: 'Synthetic assessment',
          unitCents: 3000,
          requires: ['diagnosis'],
          requirements: ['Verify evidence'],
        },
        { code: 'K030A', description: 'Synthetic premium', unitCents: 2000 },
      ],
      rejections: { EX: 'Review details' },
    },
  ];
  const install = async () => {
    const { hash } = await run<{ hash: string }>('book', { schedule });
    await run('book', { schedule, approve: hash });
  };
  async function ready() {
    const { stamp, fields } = await open();
    const payload = { noteId, stamp, fields };
    const p = await run<{ hash: string; issues: string[] }>('preview', payload);
    assert.deepEqual(p.issues, []);
    return run('save', { ...payload, approval: p.hash });
  }
  async function selection() {
    return { provider, confirmed: true, claims: [{ noteId, revision: (await current()).localRevision }] };
  }
  type Batch = {
    batchId: string;
    fileSha256: string;
    fileName: string;
    content: string;
    totalFeeCents: number;
  };
  before(async () => {
    db = await import('../db.js');
    action = (await import('./ohip-workflow.js')).ohipAction;
    board = (await import('./visit-board.js')).billingBoard;
    await db.withoutActor(async (tx) => {
      for (const p of [actor, other])
        await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [
          p.userId,
          p.email,
        ]);
      await tx.query(
        "INSERT INTO public.practices(id,name,country,subdivision,created_by) VALUES($1,'Synthetic fee office','CA','ON',$2)",
        [practice, actor.userId],
      );
      await tx.query(
        "INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'owner',true)",
        [practice, actor.userId],
      );
      await tx.query(
        "INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth,health_card_number,health_card_province) VALUES($1,$2,'Synthetic','Fixture','1980-04-01','9876543217AB','ON')",
        [patient, actor.userId],
      );
      for (const n of [noteId, second])
        await tx.query(
          "INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic Fixture','Synthetic encounter','approved',now(),$2)",
          [n, actor.userId, patient],
        );
      day = (await tx.query("SELECT (now() AT TIME ZONE 'America/Toronto')::date AS day")).rows[0]!.day;
    });
  });
  after(async () => {
    if (!db) return;
    await db.withoutActor(async (tx) => {
      await tx.query("SET LOCAL app.allow_destructive_purge='on'");
      await tx.query('DELETE FROM public.ohip_claims WHERE physician_id=$1', [actor.userId]);
      await tx.query('DELETE FROM public.ohip_claim_batches WHERE physician_id=$1', [actor.userId]);
      await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1', [actor.userId]);
      await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [actor.userId]);
      await tx.query('DELETE FROM public.practices WHERE id=$1', [practice]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[actor.userId, other.userId]]);
    });
    await Promise.all([db.pool.end(), db.adminPool.end()]);
  });
  it('keeps coding manual, rejects stale approvals, protects duplicate bills, withdrawals and chart access', async () => {
    await assert.rejects(action(other, 'open', { noteId }), /Ontario/);
    const first = await open();
    assert.equal(first.fields.items[0]?.feeCode, '');
    assert.equal(first.fields.items[0]?.diagnosticCode, '');
    assert.equal(first.lastFour, '3217');
    assert.ok(!JSON.stringify(first).includes('9876543217'));
    await install();
    const fields = { ...first.fields, items: lines };
    await assert.rejects(run('save', { noteId, stamp: first.stamp, fields }), /Refresh/);
    const { stamp } = await open();
    const payload = { noteId, fields, stamp };
    const races = await Promise.allSettled([run('save', payload), run('save', payload)]);
    assert.equal(races.filter((r) => r.status === 'fulfilled').length, 1);
    const draft = await open();
    assert.equal(draft.status, 'draft');
    assert.deepEqual(draft.fields.items, lines);
    const p = await run<{ hash: string; checklist: string[] }>('preview', { ...payload, stamp: draft.stamp });
    assert.equal(p.checklist.length, 1);
    await assert.rejects(
      run('save', { ...payload, stamp: draft.stamp, fields: { ...fields, payee: 'S' }, approval: p.hash }),
      /Refresh/,
    );
    const duplicate = await run<{ issues: string[] }>('preview', {
      noteId: second,
      fields,
      stamp: (await open(second)).stamp,
    });
    assert.match(duplicate.issues.join(' '), /Another local/);
    await ready();
    const card = await open();
    const evidence = {
      noteId,
      confirmed: true,
      reference: 'HCV-01',
      stamp: card.stamp,
      result: 'ineligible',
    };
    const original = await selection();
    await assert.rejects(run('eligibility', { ...evidence, reference: '9876543217' }), /health number/);
    await run('eligibility', evidence);
    await assert.rejects(run('eligibility', evidence), /Refresh/);
    const blocked = await open();
    assert.equal(blocked.status, 'draft');
    const blockedPreview = await run<{ issues: string[] }>('preview', {
      noteId,
      fields,
      stamp: blocked.stamp,
    });
    assert.match(blockedPreview.issues.join(' '), /eligibility/);
    await assert.rejects(run('export', original), /Refresh/);
    await run('eligibility', { ...evidence, result: 'eligible', reference: 'HCV-02', stamp: blocked.stamp });
    assert.equal((await open()).eligibility?.result, 'eligible');
    await db.withoutActor(async (tx) => {
      await tx.query("UPDATE public.patients SET health_card_number='9876543217CD' WHERE id=$1", [patient]);
    });
    const changed = await open();
    assert.equal(changed.eligibility?.result, 'recheck');
    assert.equal(changed.eligibility?.reference, null);
    await run('eligibility', { ...evidence, result: 'eligible', reference: 'HCV-03', stamp: changed.stamp });
    await ready();
    const stale = await selection();
    await install();
    await assert.rejects(run('export', stale), /Refresh/);
    await ready();
    const pick = await selection();
    const generated = await run<Batch>('export', pick);
    assert.equal(generated.totalFeeCents, 8000);
    assert.equal((await queue('all')).count, 0);
    await assert.rejects(inspect(generated.batchId), /Refresh/);
    await assert.rejects(install(), /pending files/);
    assert.deepEqual(await run('download', { id: generated.batchId, confirmed: true }), generated);
    await assert.rejects(run('export', pick), /Refresh/);
    await assert.rejects(action(other, 'download', { id: generated.batchId, confirmed: true }), /Ontario/);
    assert.equal((await current()).firstReport, undefined);
    await run('cancelled', { id: generated.batchId, confirmed: true, reference: 'Never uploaded' });
    assert.equal((await current()).firstReport, undefined);
    await assert.rejects(
      run('submitted', { id: generated.batchId, confirmed: true, reference: 'Late upload' }),
      /Refresh/,
    );
    assert.equal((await open()).status, 'draft');
  });
  it('preserves previously settled lines across a correction and replaces a payment on adjustment', async () => {
    await ready();
    const file = await run<Batch>('export', await selection());
    await run('submitted', { id: file.batchId, confirmed: true, reference: 'Synthetic upload' });
    assert.deepEqual((await current()).firstReport, { channel: 'ohip', status: 'pending', paidCents: null });
    const pending = await queue();
    assert.equal(pending.count, 1);
    assert.equal(pending.awaiting, 8000);
    assert.deepEqual((await recovery()).followUps, { due: 0, upcoming: 0, unplanned: 1 });
    assert.deepEqual((await recovery()).aging, [
      { minAge: 0, count: 1, awaiting: 8000, short: 0, excess: 0 },
    ]);
    assert.equal(
      (await run<Queue>('payments', { ...scope, filter: 'variance', minAge: 0, maxAge: 29 })).count,
      1,
    );
    assert.equal(
      (await run<Queue>('payments', { ...scope, filter: 'variance', minAge: 30, maxAge: 59 })).count,
      0,
    );
    // Advance only the report date, keeping the actual upload immutable.
    const { recovery: snapshot } = await import('./ohip-recovery.js');
    const { payments } = await import('./ohip-payments.js');
    const { readBook } = await import('./ohip-schedule.js');
    await db.withActor(actor, async (tx) => {
      const book = await readBook(tx, actor.userId, practice);
      for (const age of [29, 30, 59, 60, 89, 90, 180]) {
        const date = new Date(pending.today + 'T12:00:00Z');
        date.setUTCDate(date.getUTCDate() + age);
        const context = { tx, actor, clinic: practice, book, today: date.toISOString().slice(0, 10) };
        const minAge = Math.min(90, Math.floor(age / 30) * 30);
        const maxAge = minAge === 90 ? undefined : minAge + 29;
        const { aging } = await snapshot(context, scope);
        assert.deepEqual(aging, [{ minAge, count: 1, awaiting: 8000, short: 0, excess: 0 }]);
        const matching = await payments(context, { ...scope, filter: 'variance', minAge, maxAge });
        assert.equal(matching.count, 1);
        const earlier = await payments(context, { ...scope, filter: 'variance', maxAge: age - 1 });
        assert.equal(earlier.count, 0);
      }
    });
    await assert.rejects(run('recovery', { practiceId: randomUUID() }), /Refresh/);
    await assert.rejects(action(other, 'recovery', scope), /membership/);
    assert.ok(!('outcomes' in pending.items[0]!));
    assert.equal((await run<Queue>('payments', { minAge: 30 })).count, 0);
    assert.equal((await queue('awaiting', 'Synthetic upload')).count, 1);
    await assert.rejects(run('payments', { minAge: -30 }), /Invalid/);
    assert.equal(pending.items[0]?.age, 0);
    assert.equal(pending.items[0]?.paid, null);
    assert.equal((await queue('awaiting', 'a007a')).count, 1);
    assert.equal((await queue('all', '%')).count, 0);
    const laterPage = await queue('all', '', 25);
    assert.equal(laterPage.count, 1);
    assert.deepEqual(laterPage.items, []);
    const target = { batchId: file.batchId, noteId, confirmed: true };
    const plan = { ...target, stamp: (await inspect(file.batchId)).stamp, stage: 'planned', nextDay: day };
    await assert.rejects(run('follow-up', { ...plan, nextDay: '2000-01-01' }), /future/);
    await assert.rejects(
      run('follow-up', { ...plan, stage: 'sent', reference: '9876543217' }),
      /health number/,
    );
    await assert.rejects(run('follow-up', { ...plan, stage: 'sent' }), /Invalid/);
    await assert.rejects(run('follow-up', { ...target, stamp: plan.stamp, stage: 'closed' }), /Refresh/);
    const concurrent = await Promise.allSettled([run('follow-up', plan), run('follow-up', plan)]);
    assert.equal(concurrent.filter((a) => a.status === 'fulfilled').length, 1);
    assert.equal((await queue('due')).count, 1);
    const outside = { from: '2001-01-01', through: '2001-01-02' };
    const distant = (await board(actor, outside)).billing!;
    assert.equal(distant.items.length, 0);
    assert.equal(distant.paymentReminders, 1);
    const sent = {
      ...plan,
      stamp: (await inspect(file.batchId)).stamp,
      stage: 'sent',
      reference: 'INQ-01',
      nextDay: '2099-01-01',
    };
    await run('follow-up', sent);
    assert.equal((await queue('unplanned')).count, 0);
    assert.equal((await queue('upcoming')).count, 1);
    assert.deepEqual((await recovery()).followUps, { due: 0, upcoming: 1, unplanned: 0 });
    assert.equal((await queue('tracked', 'inq-01')).count, 1);
    assert.equal((await queue('due')).count, 0);
    assert.equal((await board(actor, outside)).billing?.paymentReminders, 0);
    const beforeReport = await inspect(file.batchId);
    assert.equal(beforeReport.history.length, 2);
    assert.ok(!JSON.stringify([beforeReport, pending]).includes('9876543217'));
    assert.ok(!JSON.stringify([beforeReport, pending]).includes('Synthetic encounter'));
    const updated = [{ ...schedule[0]!, resubmitDays: 18, rejections: { EX: 'Different version' } }];
    const rates = await run<{ hash: string }>('book', { schedule: updated });
    await run('book', { schedule: updated, approve: rates.hash });
    const submitted = await open();
    assert.equal(submitted.schedule?.rejections.EX, 'Review details');
    const receipt = {
      noteId,
      stamp: submitted.stamp,
      confirmed: true,
      day,
      reference: 'Test report',
      lines: [
        { feeCode: line.feeCode, status: 'paid', paidCents: 6000, reason: '' },
        { feeCode: 'K030A', status: 'rejected', paidCents: 0, reason: 'EX' },
      ],
    };
    await assert.rejects(run('advice', { ...receipt, lines: receipt.lines.slice(0, 1) }), /each service/);
    const { download } = await run<{ download: string }>('worksheet', { batchId: file.batchId });
    assert.ok(
      !download.includes(patient) && !download.includes('9876543217') && !download.includes('Synthetic'),
    );
    const csv = download.replace('6000,,,', '6000,paid,6000,').replace('2000,,,', '2000,rejected,0,EX');
    const worksheet = { batchId: file.batchId, day, reference: receipt.reference, csv };
    await assert.rejects(
      run('reconcile', { ...worksheet, csv: csv.replace('6000,paid', '6001,paid') }),
      /row 2/,
    );
    await assert.rejects(
      run('reconcile', { ...worksheet, csv: csv.split('\r\n').slice(0, 2).join('\r\n') }),
      /every line/,
    );
    const { preview } = await run<{ preview: { hash: string; rows: { paid: number }[] } }>(
      'reconcile',
      worksheet,
    );
    assert.equal(preview.rows[0]?.paid, 6000);
    await assert.rejects(
      run('reconcile', { ...worksheet, reference: 'Changed', approval: preview.hash }),
      /Refresh/,
    );
    assert.equal((await current()).paid, 0);
    assert.deepEqual(await run('reconcile', { ...worksheet, approval: preview.hash }), { posted: 1 });
    await assert.rejects(run('reconcile', { ...worksheet, approval: preview.hash }), /Refresh/);
    await assert.rejects(run('advice', receipt), /Refresh/);
    await assert.rejects(
      run('follow-up', { ...target, stamp: beforeReport.stamp, stage: 'closed' }),
      /Refresh/,
    );
    const changed = await queue('due');
    assert.equal((await board(actor, outside)).billing?.paymentReminders, 1);
    assert.equal(changed.items[0]?.changed, true);
    assert.deepEqual((await recovery()).followUps, { due: 1, upcoming: 0, unplanned: 0 });
    assert.equal(changed.short, 0);
    assert.equal(changed.items[0]?.rejected, 2000);
    assert.deepEqual((await recovery()).aging, []);
    assert.deepEqual((await recovery()).patterns, []);
    const row = await current();
    assert.deepEqual(row.firstReport, { channel: 'ohip', status: 'rejected', paidCents: 6000 });
    assert.equal(row.flag, 'rejected');
    assert.equal(row.paid, 6000);
    assert.equal(row.rejectedFee, 2000);
    const pendingCorrection = await cases('open');
    assert.equal(pendingCorrection.items[0]?.amount, 2000);
    assert.equal(pendingCorrection.items[0]?.history[0]?.current, true);
    assert.equal(pendingCorrection.items[0]?.due, row.due);
    assert.equal((await cases('resolved')).total, 0);
    await assert.rejects(run('corrections', { practiceId: randomUUID(), view: 'open' }), /Refresh/);
    const packet = { ...scope, noteId, stamp: (await open()).stamp, confirmed: true };
    const audit = await run<{ history: unknown[] }>('audit-package', packet);
    assert.ok(audit.history.length);
    assert.ok(!JSON.stringify(audit).includes('9876543217'));
    await assert.rejects(run('audit-package', { ...packet, confirmed: false }));
    assert.deepEqual(await denials(), [
      { code: 'K030A', total: 1, rejected: 1, reasons: [{ code: 'EX', count: 1 }] },
    ]);
    assert.equal(row.daysLeft, 7);
    const reviseMixed = async (paidCents: number) =>
      run('payment-report', {
        ...receipt,
        batchId: file.batchId,
        stamp: (await inspect(file.batchId)).stamp,
        reference: 'Partial ' + paidCents,
        lines: [{ ...receipt.lines[0], status: 'adjusted', paidCents, reason: 'AD' }, receipt.lines[1]],
      });
    await reviseMixed(5500);
    assert.equal((await current()).paid, 5500);
    assert.equal((await current()).shortCents, 500);
    assert.equal((await current()).daysLeft, 7);
    assert.equal((await queue('short')).short, 500);
    assert.deepEqual((await recovery()).aging, [{ minAge: 0, count: 1, awaiting: 0, short: 500, excess: 0 }]);
    await reviseMixed(6000);
    const { first, increase, decrease } = (await recovery()).week;
    assert.deepEqual({ first, increase, decrease }, { first: 6000, increase: 500, decrease: 500 });
    assert.equal((await current()).shortCents, 0);
    assert.equal((await current()).daysLeft, 7);
    const fix = await open();
    assert.deepEqual(fix.fields.items, [lines[1]]);
    assert.deepEqual(fix.settled, ['A007A']);
    const double = await run<{ issues: string[] }>('preview', {
      noteId,
      stamp: fix.stamp,
      fields: { ...fix.fields, items: [line] },
    });
    assert.match(double.issues.join(' '), /previous payment/);
    await ready();
    const otherNote = await open(second);
    const alreadyPaid = await run<{ issues: string[] }>('preview', {
      noteId: second,
      stamp: otherNote.stamp,
      fields: { ...otherNote.fields, items: [line] },
    });
    assert.match(alreadyPaid.issues.join(' '), /Another local/);
    const correction = await run<Batch>('export', await selection());
    assert.ok(!correction.content.includes('A007A'));
    assert.equal(correction.totalFeeCents, 2000);
    await run('submitted', { id: correction.batchId, confirmed: true, reference: 'Test correction' });
    assert.equal((await cases('open')).total, 0);
    assert.equal((await cases('waiting')).total, 1);
    await assert.rejects(run('audit-package', packet), /Refresh/);
    const amount = async (paidCents: number) =>
      run('advice', {
        ...receipt,
        stamp: (await open()).stamp,
        reference: 'Adjustment ' + paidCents,
        lines: [{ feeCode: 'K030A', status: 'adjusted', paidCents, reason: 'AD' }],
      });
    await amount(1550);
    assert.equal((await current()).flag, 'difference');
    assert.equal((await current()).paid, 7550);
    await amount(2000);
    assert.equal((await current()).paid, 8000);
    assert.equal((await cases('resolved')).items[0]?.history[0]?.current, false);
    const monthReport = await period(day.slice(0, 7));
    assert.equal(monthReport.summary.services.paid, 8000);
    assert.equal(monthReport.summary.bank.first + monthReport.summary.bank.adjustments, 8000);
    assert.deepEqual((await current()).firstReport, row.firstReport);
    assert.equal((await current()).flag, 'closed');
    const history = (await open()).history;
    assert.equal(history.length, 3);
    assert.equal(history[0]?.advice.length, 2);
    assert.equal(history[2]?.decision, 'cancelled');
  });
  it('matches only incremental payments, requires variance reasons, and allows audited corrections', async () => {
    type Summary = {
      reports: Array<{ key: string; amount: number }>;
      totals: { actual: number; expected: number; differences: number };
      history: Array<{ id: string; reversal: string | null }>;
      statement?: { posted: { reference: string; day: string; actual: number }[]; truncated: boolean };
    };
    const list = () => run<Summary>('deposits', {});
    const start = await list();
    assert.deepEqual((await current()).depositMatch,{matched:false,movements:5,gain:2000});
    assert.deepEqual(
      start.reports.map((r) => r.amount).sort((a, b) => a - b),
      [-500, 450, 500, 1550, 6000],
    );
    assert.ok(!JSON.stringify(start).includes(patient));
    const entry = {
      reports: start.reports.map((r) => r.key),
      day,
      reference: 'Bank-01',
      actual: 8000,
      confirmed: true,
    };
    await assert.rejects(run('deposit', { ...entry, actual: 7999 }), /difference/);
    await assert.rejects(
      run('deposit', { ...entry, reports: [...entry.reports, ...entry.reports] }),
      /Refresh/,
    );
    const raced = await Promise.allSettled([run('deposit', entry), run('deposit', entry)]);
    assert.equal(raced.filter((r) => r.status === 'fulfilled').length, 1);
    const posted = await list();
    assert.deepEqual(posted.reports, []);
    assert.equal(posted.statement,undefined);
    const nextPage = await run<Summary>('deposits', { offset:25, statement:true });
    assert.equal(nextPage.history.length,0);
    assert.deepEqual(nextPage.statement?.posted,[{reference:'Bank-01',day,actual:8000}]);
    assert.equal(nextPage.statement?.truncated,false);
    assert.deepEqual((await current()).depositMatch,{matched:true,movements:5,gain:2000});
    assert.deepEqual(posted.totals, { actual: 8000, expected: 8000, differences: 0 });
    await run('advice', {
      noteId,
      stamp: (await open()).stamp,
      day,
      confirmed: true,
      reference: 'Clawback',
      lines: [{ feeCode: 'K030A', status: 'adjusted', paidCents: 1800, reason: 'AD' }],
    });
    const movements = await list();
    assert.deepEqual((await current()).depositMatch,{matched:false,movements:6,gain:1800});
    assert.deepEqual(
      movements.reports.map((r) => r.amount),
      [-200],
    );
    await assert.rejects(
      run('deposit', { ...entry, actual: -200, reference: 'bank-01', reports: [movements.reports[0]!.key] }),
      /already in use/,
    );
    const undo = { id: posted.history[0]!.id, reason: 'Wrong statement', confirmed: true };
    await run('reverse-deposit', undo);
    await assert.rejects(run('reverse-deposit', undo), /Refresh/);
    const restored = await list();
    assert.equal(restored.history[0]?.reversal, undo.reason);
    assert.deepEqual((await run<Summary>('deposits',{statement:true})).statement?.posted,[]);
    assert.equal(restored.reports.length, 6);
    await assert.rejects(run('deposit', entry), /Refresh/);
    await run('deposit', {
      ...entry,
      actual: 7700,
      reports: restored.reports.map((r) => r.key),
      reason: 'Investigate deduction',
    });
    assert.deepEqual((await list()).totals, { actual: 7700, expected: 7800, differences: 1 });
    assert.equal((await current()).paid, 7800);
    assert.equal((await current()).depositMatch?.matched,false);
  });

  it('revises the original accepted line after resubmission without duplicating the correction or reopening a rejected line', async () => {
    const all = await queue('all');
    assert.equal(all.count, 2);
    const original = all.items.find((r) => r.rejected === 2000)!;
    const correction = all.items.find((r) => r.rejected === 0)!;
    assert.equal(correction.paid, 1800);
    assert.equal(all.short, 200);
    const target = { noteId, batchId: original.batchId, confirmed: true };
    const read = () => inspect(original.batchId);
    const close = { ...target, stage: 'closed', stamp: (await read()).stamp };
    await run('follow-up', close);
    assert.equal((await queue('closed', 'INQ-01')).count, 1);
    assert.equal((await queue()).count, 1);
    const originalReport = await read();
    assert.equal(originalReport.history[0]?.report, 'Partial 6000');
    const adjustment = {
      ...target,
      day,
      reference: 'Late revision',
      stamp: originalReport.stamp,
      lines: [
        { feeCode: 'A007A', status: 'adjusted', paidCents: 5400, reason: 'AD' },
        { feeCode: 'K030A', status: 'rejected', paidCents: 0, reason: 'EX' },
      ],
    };
    await assert.rejects(run('payment-report', { ...adjustment, reference: 'Partial 5500' }), /Refresh/);
    await assert.rejects(run('payment-report', { ...adjustment, batchId: correction.batchId }), /Refresh/);
    await assert.rejects(
      run('payment-report', {
        ...adjustment,
        lines: [adjustment.lines[0], { ...adjustment.lines[1], reason: 'ZZ' }],
      }),
      /unchanged/,
    );
    await assert.rejects(
      run('payment-report', {
        ...adjustment,
        lines: [adjustment.lines[0], { feeCode: 'K030A', status: 'paid', paidCents: 2000, reason: '' }],
      }),
      /unchanged/,
    );
    await run('payment-report', adjustment);
    await assert.rejects(run('payment-report', adjustment), /Refresh/);
    assert.equal((await current()).paid, 7200);
    assert.deepEqual((await current()).firstReport, { channel: 'ohip', status: 'rejected', paidCents: 6000 });
    assert.equal((await current()).carriedPaid, 5400);
    assert.equal((await current()).local, 'paid');
    assert.equal((await queue('short')).short, 800);
    assert.equal((await queue('due')).items[0]?.batchId, original.batchId);
    assert.equal((await queue('closed')).count, 0);
    const revision = await read();
    assert.equal(revision.history.length, 3);
    assert.equal(revision.advice.length, 4);
    // Corrections count as separate attempts, revisions never count twice.
    assert.deepEqual(await denials(), [
      { code: 'K030A', total: 2, rejected: 1, reasons: [{ code: 'EX', count: 1 }] },
    ]);
    assert.equal((await inspect(correction.batchId)).advice[0]?.reference, 'Clawback');
    assert.deepEqual(
      (await run<{ reports: { amount: number }[] }>('deposits', {})).reports.map((r) => r.amount),
      [-600],
    );
    await run('follow-up', { ...close, stamp: revision.stamp });
    assert.equal((await queue()).count, 1);
    await run('follow-up', { ...target, stamp: (await read()).stamp, stage: 'planned', nextDay: day });
    assert.equal((await queue('due')).count, 1);
    await run('advice', {
      noteId,
      day,
      confirmed: true,
      stamp: (await open()).stamp,
      reference: 'Correction settled',
      lines: [{ feeCode: 'K030A', status: 'paid', paidCents: 2000, reason: '' }],
    });
    assert.equal((await current()).paid, 7400);
  });

  it('protects the corrected claim and rejected lines on a versioned revision worksheet', async () => {
    const { batchId } = (await queue('all', 'Late revision')).items[0]!;
    const file = { batchId, adjustments: true };
    await assert.rejects(run('worksheet', { batchId }), /Refresh/);
    const { download } = await run<{ download: string }>('worksheet', file);
    assert.ok(download.includes('adjusted,5400,AD') && download.includes('rejected,0,EX'));
    for (const privateData of [batchId, noteId, '9876543217', 'Late revision', 'Synthetic Fixture'])
      assert.ok(!download.includes(privateData));
    const edit = {
      ...file,
      csv: download.replace('adjusted,5400,AD', 'adjusted,5100,AD'),
      day,
      reference: 'Sheet revision',
    };
    await assert.rejects(run('reconcile', { ...edit, csv: download }), /changed service/);
    await assert.rejects(run('reconcile', { ...edit, reference: 'Late revision' }), /Refresh/);
    await assert.rejects(run('reconcile', { ...edit, day: '2001-01-01' }), /report date/);
    await assert.rejects(
      run('reconcile', { ...edit, csv: edit.csv.replace('rejected,0,EX', 'paid,2000,') }),
      /unchanged/,
    );
    const { preview } = await run<{
      preview: { hash: string; rows: { previous: { reference: string }; paid: number }[] };
    }>('reconcile', edit);
    assert.equal(preview.rows[0]?.previous.reference, 'Late revision');
    assert.equal(preview.rows[0]?.paid, 5100);
    assert.equal((await current()).paid, 7400);
    const post = { ...edit, approval: preview.hash };
    await assert.rejects(
      run('reconcile', { ...post, csv: edit.csv.replace('5100,AD', '5300,AD') }),
      /Refresh/,
    );
    assert.deepEqual(await run('reconcile', post), { posted: 1 });
    await assert.rejects(run('reconcile', post), /worksheet row/);
    assert.equal((await current()).paid, 7100);
    assert.equal((await current()).carriedPaid, 5100);
    assert.equal((await current()).local, 'paid');
    assert.equal((await queue('due', 'Sheet revision')).items[0]?.changed, true);
  });

  it('compares fee book history and restores a copy only after a fresh review', async () => {
    const versions = async () => run<{ versions: Array<{ version: string }> }>('books', {});
    const restore = (await versions()).versions[1]!.version;
    const preview = await run<{ hash: string; differences: Array<{ rulesChanged: boolean }> }>('book', {
      restore,
    });
    assert.equal(preview.differences[0]?.rulesChanged, true);
    await run('book', { restore, approve: preview.hash });
    assert.notEqual((await versions()).versions[0]?.version, restore);
    await assert.rejects(run('book', { restore, approve: preview.hash }), /Refresh/);
    const changed = await run<{
      differences: Array<{ changes: unknown[] }>;
      estimate: { changed: number; unknown: number; delta: number };
    }>('book', {
      schedule: [
        {
          ...schedule[0],
          codes: [
            { ...schedule[0]!.codes[0], unitCents: 3200 },
            { code: 'K031A', description: 'New' },
          ],
        },
      ],
    });
    // Two units of the accepted assessment and one corrected premium from two different uploads.
    assert.deepEqual(changed.estimate, { changed: 1, unknown: 1, delta: 400 });
    assert.deepEqual(changed.differences[0]?.changes, [
      { code: 'A007A', kind: 'changed', previous: 3000, next: 3200 },
      { code: 'K030A', kind: 'removed', previous: 2000, next: null },
      { code: 'K031A', kind: 'added', previous: null, next: null },
    ]);
  });

  it('rechecks a month review and separates supplemental statements from claim payments', async () => {
    const month = '2021-02',
      target = { ...scope, month, confirmed: true };
    const record = {
      ...target,
      program: 'capitation',
      paidOn: month + '-14',
      reference: 'pilot-2',
      expected: 4200,
      actual: 4100,
    };
    const before = await period(month);
    await run('statement', record);
    await assert.rejects(run('statement', { ...record, reference: 'PILOT-2' }), /already/);
    await assert.rejects(run('close-period', { ...target, approval: before.approval }), /Refresh/);
    const fresh = await period(month);
    assert.equal(fresh.summary.programs[0]?.actual, 4100);
    assert.equal(fresh.summary.services.paid, 0);
    const review = { ...target, approval: fresh.approval };
    assert.deepEqual(await run('close-period', review), { version: 1 });
    await assert.rejects(run('close-period', review), /Refresh/);
    assert.equal((await period(month)).current, true);
    const reverse = { ...target, id: fresh.statements[0]?.id };
    await assert.rejects(action(other, 'reverse-statement', reverse));
    await run('reverse-statement', reverse);
    await assert.rejects(run('reverse-statement', reverse), /Refresh/);
    const changed = await period(month);
    assert.equal(changed.current, false);
    assert.deepEqual(await run('close-period', { ...target, approval: changed.approval }), { version: 2 });
    const currentMonth = day.slice(0, 7);
    await assert.rejects(
      run('close-period', {
        ...target,
        month: currentMonth,
        approval: (await period(currentMonth)).approval,
      }),
    );
  });

  it('discards only an initial draft and denies another clinician in the same Ontario office', async () => {
    const visit = await open(second);
    const draft = await run<{ id: string }>('save', {
      noteId: second,
      stamp: visit.stamp,
      fields: visit.fields,
    });
    await db.withoutActor(async (tx) => {
      await tx.query(
        "INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'provider',true)",
        [practice, other.userId],
      );
    });
    await assert.rejects(action(other, 'open', { noteId: second }), /signed visit/);
    const otherBoard = await board(other, { from: day, through: day });
    assert.equal(otherBoard.billing?.items.length, 0);
    assert.equal(((await action(other, 'payments', { filter: 'all' })) as Queue).count, 0);
    await assert.rejects(
      action(other, 'payment', { batchId: (await queue('all')).items[0]!.batchId, noteId }),
      /signed visit/,
    );
    assert.equal(otherBoard.billing?.feeBook.version, null);
    assert.deepEqual(((await action(other, 'deposits', {})) as { history: unknown[] }).history, []);
    assert.deepEqual(((await action(other, 'books', {})) as { versions: unknown[] }).versions, []);
    await db.withActor(other, async (tx) => {
      assert.equal(
        (await tx.query('SELECT 1 FROM private.ohip_followups WHERE physician_id=$1', [actor.userId]))
          .rowCount,
        0,
      );
      assert.equal(
        (await tx.query('SELECT 1 FROM private.ohip_eligibility WHERE note_id=$1', [noteId])).rowCount,
        0,
      );
      assert.equal(
        (await tx.query('SELECT 1 FROM private.ohip_allocations WHERE physician_id=$1', [actor.userId]))
          .rowCount,
        0,
      );
      assert.equal(
        (await tx.query('SELECT 1 FROM private.ohip_reviews WHERE claim_id=$1', [draft.id])).rowCount,
        0,
      );
    });
    const reopened = await open(second);
    await run('discard', { noteId: second, stamp: reopened.stamp, confirmed: true });
    assert.equal((await open(second)).status, null);
    await assert.rejects(run('discard', { noteId, stamp: (await open()).stamp, confirmed: true }), /Refresh/);
  });

  it('keeps balancing overpayments and shortfalls visible on a net-paid file', async () => {
    const book = [
      {
        ...schedule[0]!,
        codes: [
          ...schedule[0]!.codes,
          { code: 'A008A', description: 'Example one', unitCents: 1000 },
          {
            code: 'K031A',
            description: 'Example two',
            unitCents: 1000,
            review: { phrases: ['Synthetic encounter'], withAny: ['A008A'] },
          },
        ],
      },
    ];
    const { hash } = await run<{ hash: string }>('book', { schedule: book });
    await run('book', { schedule: book, approve: hash });
    const visit = await open(second);
    const fields = {
      ...visit.fields,
      items: ['A008A', 'K031A'].map((feeCode) => ({ ...line, feeCode, services: 1, feeCents: 1000 })),
    };
    const find = async () =>
      (await board(actor, { from: day, through: day })).billing!.items.find((r) => r.noteId === second)!;
    assert.equal((await find()).unbilled, true);
    const input = { noteId: second, stamp: visit.stamp, selected: ['A008A'] };
    const { matches } = await run<{ matches: { code: string; quote: string }[] }>('suggestions', input);
    assert.equal(matches[0]?.code, 'K031A');
    assert.equal(matches[0]?.quote, 'Synthetic encounter');
    assert.equal((await open(second)).fields.items[0]?.feeCode, '');
    await assert.rejects(run('suggestions', { ...input, note: 'injected' }));
    await run('save', {
      noteId: second,
      fields: { ...fields, items: fields.items.slice(0, 1) },
      stamp: visit.stamp,
    });
    await assert.rejects(run('suggestions', input), /Refresh/);
    const draft = await find();
    assert.deepEqual(draft.missingServices, [{ code: 'K031A', unitCents: 1000 }]);
    assert.ok(!JSON.stringify(draft).includes('Synthetic encounter'));
    const edit = { noteId: second, fields, stamp: (await open(second)).stamp };
    const review = await run<{ hash: string; issues: string[] }>('preview', edit);
    assert.deepEqual(review.issues, []);
    await run('save', { ...edit, approval: review.hash });
    const row = (await board(actor, { from: day, through: day })).billing!.items.find(
      (r) => r.noteId === second,
    )!;
    const { batchId } = await run<Batch>('export', {
      provider,
      confirmed: true,
      claims: [{ noteId: second, revision: row.localRevision }],
    });
    await run('submitted', { id: batchId, confirmed: true, reference: 'Testing split' });
    const payment = {
      noteId: second,
      batchId,
      stamp: (await inspect(batchId, second)).stamp,
      confirmed: true,
      reference: 'Split payment',
      day,
      lines: fields.items.map(({ feeCode }, i) => ({
        feeCode,
        status: 'adjusted',
        paidCents: i ? 1200 : 800,
        reason: 'DIFF',
      })),
    };
    await run('payment-report', payment);
    await assert.rejects(run('payment-report', payment), /Refresh/);
    const result = await queue('open', 'K031A');
    assert.equal(result.count, 1);
    assert.equal(result.items[0]?.paid, 2000);
    assert.equal(result.short, 200);
    const posted = await find();
    assert.deepEqual(posted.missingServices, []);
    assert.deepEqual(posted.firstReport, { channel: 'ohip', status: 'adjusted', paidCents: 2000 });
    assert.equal(posted.shortCents, 200);
    assert.equal(posted.flag, 'difference');
    assert.equal(result.excess, 200);
    const [bucket] = (await recovery()).aging;
    const all = await queue('variance');
    assert.equal(bucket?.count, all.count);
    assert.equal(bucket?.short, all.short);
    assert.equal(bucket?.excess, all.excess);
    assert.equal(result.awaiting, 0);
    assert.equal((await queue('excess', 'diff')).count, 1);
    assert.equal((await queue('short', 'Split payment')).count, 1);
  });

  it('applies only reviewed revisions across a file and refuses every row if one payment has changed', async () => {
    const notes = [randomUUID(), randomUUID()];
    const codes = ['A101A', 'A102A'];
    const fresh = [
      { ...schedule[0]!, codes: codes.map((code) => ({ code, description: 'Test item', unitCents: 1000 })) },
    ];
    const book = await run<{ hash: string }>('book', { schedule: fresh });
    await run('book', { schedule: fresh, approve: book.hash });
    for (const [i, n] of notes.entries()) {
      await db.withoutActor(async (tx) => {
        await tx.query(
          "INSERT INTO public.patient_notes (id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic Fixture','Synthetic encounter','approved',now(),$2)",
          [n, actor.userId, patient],
        );
      });
      const visit = await open(n);
      const payload = {
        noteId: n,
        stamp: visit.stamp,
        fields: { ...visit.fields, items: [{ ...line, feeCode: codes[i]!, services: 1, feeCents: 1000 }] },
      };
      const preview = await run<{ hash: string; issues: string[] }>('preview', payload);
      assert.deepEqual(preview.issues, []);
      await run('save', { ...payload, approval: preview.hash });
    }
    const visits = (await board(actor, { from: day, through: day })).billing!.items;
    const claims = notes.map((n) => ({
      noteId: n,
      revision: visits.find((v) => v.noteId === n)!.localRevision,
    }));
    const { batchId } = await run<Batch>('export', { provider, confirmed: true, claims });
    await run('submitted', { id: batchId, confirmed: true, reference: 'Test paired upload' });
    const items = notes.map((noteId) => ({ batchId, noteId }));
    const selected = { ...scope, items, nextDay: day };
    const plan = () =>
      run<{ approval: string; items: Array<{ awaiting: number; short: number; excess: number }> }>(
        'payment-plan',
        selected,
      );
    const initial = await plan();
    assert.equal(initial.items.length, 2);
    assert.equal(initial.items[0]?.awaiting, 1000);
    assert.equal((await queue('unplanned', 'Test paired upload')).count, 2);
    await assert.rejects(run('payment-plan', { ...selected, nextDay: '2000-01-01' }), /future/);
    await assert.rejects(run('payment-plan', { ...selected, items: [] }), /Invalid/);
    await assert.rejects(run('payment-plan', { ...selected, items: [items[0], items[0]] }), /Invalid/);
    await assert.rejects(
      run('payment-plan', {
        ...selected,
        items: Array.from({ length: 26 }, () => ({ noteId: randomUUID(), batchId })),
      }),
      /Invalid/,
    );
    await assert.rejects(run('payment-plan', { ...selected, practiceId: randomUUID() }), /Refresh/);
    await assert.rejects(action(other, 'payment-plan', selected), /Refresh/);
    const sheet = async (adjustments?: true) =>
      (await run<{ download: string }>('worksheet', { batchId, adjustments })).download;
    const preview = async (input: unknown) =>
      (await run<{ preview: { hash: string; rows: unknown[] } }>('reconcile', input)).preview;
    const first = {
      batchId,
      csv: (await sheet()).replaceAll('1000,,,', '1000,paid,1000,'),
      day,
      reference: 'Paired initial payment',
    };
    assert.deepEqual(await run('reconcile', { ...first, approval: (await preview(first)).hash }), {
      posted: 2,
    });
    const original = await sheet(true);
    const edits = {
      batchId,
      adjustments: true,
      day,
      reference: 'Paired revision',
      csv: original
        .replace('A101A,1000,paid,1000,', 'A101A,1000,adjusted,750,AD')
        .replace('A102A,1000,paid,1000,', 'A102A,1000,adjusted,1100,AD'),
    };
    const approval = await preview(edits);
    assert.equal(approval.rows.length, 2);
    await assert.rejects(action(other, 'worksheet', { batchId, adjustments: true }), /Refresh/);
    const intermediate = {
      ...edits,
      reference: 'Interim revision',
      csv: original.replace('A102A,1000,paid,1000,', 'A102A,1000,adjusted,950,AD'),
    };
    const interim = await preview(intermediate);
    assert.equal(interim.rows.length, 1);
    assert.deepEqual(await run('reconcile', { ...intermediate, approval: interim.hash }), { posted: 1 });
    await assert.rejects(run('reconcile', { ...edits, approval: approval.hash }), /worksheet row/);
    assert.equal((await inspect(batchId, notes[0]!)).advice.length, 1);
    const updated = {
      ...edits,
      csv: (await sheet(true))
        .replace('A101A,1000,paid,1000,', 'A101A,1000,adjusted,750,AD')
        .replace('adjusted,950,AD', 'adjusted,1100,AD'),
    };
    assert.deepEqual(await run('reconcile', { ...updated, approval: (await preview(updated)).hash }), {
      posted: 2,
    });
    const rows = await queue('all', 'Paired revision');
    assert.equal(rows.count, 2);
    assert.equal(rows.short, 250);
    assert.equal(rows.excess, 100);
    const { reports } = await run<{ reports: { reference: string; amount: number }[] }>('deposits', {});
    assert.equal(reports.find((r) => r.reference === 'Paired revision')?.amount, -100);

    // Both submissions still have differences. The old preview is nevertheless
    // stale because the reports and balances changed.
    const before = (await recovery()).followUps;
    const commit = { ...selected, confirmed: true, approval: initial.approval };
    await assert.rejects(run('payment-plan', commit), /Refresh/);
    const freshPlan = await plan();
    assert.equal(
      freshPlan.items.reduce((sum, i) => sum + i.short, 0),
      250,
    );
    assert.equal(
      freshPlan.items.reduce((sum, i) => sum + i.excess, 0),
      100,
    );
    const save = { ...commit, approval: freshPlan.approval };
    await assert.rejects(run('payment-plan', { ...save, confirmed: false }), /Invalid/);
    await assert.rejects(run('payment-plan', { ...save, nextDay: '2099-12-31' }), /Refresh/);
    await assert.rejects(run('payment-plan', { ...save, items: [items[0]] }), /Refresh/);
    assert.equal((await queue('unplanned', 'Paired revision')).count, 2);
    const race = await Promise.allSettled([run('payment-plan', save), run('payment-plan', save)]);
    assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
    assert.deepEqual((await recovery()).followUps, {
      ...before,
      unplanned: before.unplanned - 2,
      due: before.due + 2,
    });
    assert.equal((await queue('due', 'Paired revision')).count, 2);
    assert.equal((await queue('unplanned', 'Paired revision')).count, 0);
    assert.deepEqual((await queue('all', 'Paired revision')).short, rows.short);
    for (const note of notes) {
      const history = (await inspect(batchId, note)).history;
      assert.equal(history.length, 1);
      assert.equal(history[0]?.stage, 'planned');
      assert.equal(history[0]?.report, 'Paired revision');
    }
    await assert.rejects(plan(), /Refresh/);
  });

  it('counts distinct claims with a recurring rejection and drills into the matching attempts', async () => {
    await install();
    const n = randomUUID(),
      p = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        "INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth,health_card_number,health_card_province) VALUES($1,$2,'Synthetic','Second','1980-04-01','1234567897AB','ON')",
        [p, actor.userId],
      );
      await tx.query(
        "INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic Second','Synthetic encounter','approved',now(),$2)",
        [n, actor.userId, p],
      );
    });
    const visit = await open(n);
    const input = { noteId: n, stamp: visit.stamp, fields: { ...visit.fields, items: [lines[1]] } };
    const preview = await run<{ hash: string; issues: string[]; checklist: string[] }>('preview', input);
    assert.deepEqual(preview.issues, []);
    const reminder = 'K030A · EX · Review details';
    assert.ok(!preview.checklist.includes(reminder));
    await run('save', { ...input, approval: preview.hash });
    const revision = (await board(actor, { from: day, through: day })).billing!.items.find(
      (i) => i.noteId === n,
    )!.localRevision;
    const { batchId } = await run<Batch>('export', {
      provider,
      confirmed: true,
      claims: [{ noteId: n, revision }],
    });
    await run('submitted', { id: batchId, confirmed: true, reference: 'Synthetic upload 2' });
    const pattern = { feeCode: 'K030A', reason: 'EX' };
    await run('advice', {
      noteId: n,
      stamp: (await open(n)).stamp,
      confirmed: true,
      day,
      reference: 'Another rejection',
      lines: [{ ...pattern, status: 'rejected', paidCents: 0 }],
    });
    assert.deepEqual((await recovery()).patterns, [{ ...pattern, claims: 2, latest: day }]);
    const next = await open(n);
    const reviewed = await run<{ checklist: string[] }>('preview', { ...input, stamp: next.stamp });
    assert.ok(reviewed.checklist.includes(reminder));
    assert.deepEqual(next.fields.items, input.fields.items);
    const matched = await run<Queue>('payments', { ...scope, filter: 'all', pattern });
    assert.equal(matched.count, 2);
    assert.ok(matched.items.every((i) => i.rejected === 2000));
    await db.withoutActor((tx) => tx.query('UPDATE public.patients SET archived_at=now() WHERE id=$1', [p]));
    assert.deepEqual((await recovery()).patterns, []);
  });

  it('scopes new imports, protects identities and appends confirmed, versioned review events only', async () => {
    const report = randomUUID(),
      lineId = randomUUID(),
      legacy = randomUUID();
    const addReport = `INSERT INTO public.ohip_remittances
      (id,physician_id,imported_by,kind,file_sha256,period,line_count,matched_count,unmatched_count,ambiguous_count)
      VALUES ($1,$2,$2,'ra',$3,'202611',2,0,1,1)`;
    const addLines = `INSERT INTO public.ohip_remittance_lines
      (id,remittance_id,physician_id,health_number,service_date,fee_code,submitted_cents,paid_cents,rejection_text,match_status)
      VALUES ($1,$2,$3,'9876543217',$4,'A007A',6000,5000,'Sensitive detail','unmatched'),
        (gen_random_uuid(),$2,$3,'9876543217',$4,'K030A',2000,0,'Sensitive detail','ambiguous')`;
    // Without a signed-in importer, a report has no verifiable practice.
    await db.withoutActor(async (tx) => {
      await tx.query(addReport, [legacy, actor.userId, 'b'.repeat(64)]);
      await tx.query(addLines, [randomUUID(), legacy, actor.userId, day]);
    });
    const before = await recovery();
    await db.withActor(actor, async (tx) => {
      await tx.query(addReport, [report, actor.userId, 'a'.repeat(64)]);
      await tx.query(addLines, [lineId, report, actor.userId, day]);
    });
    const summary = await recovery();
    assert.deepEqual(summary.imports, { unmatched: 1, ambiguous: 1, resolved: 0 });
    assert.deepEqual(summary.week, before.week);
    assert.deepEqual(summary.aging, before.aging);
    const list = (filter = 'open') =>
      run<{ count: number; items: Array<{ lineId: string; stage: string; history: { stage: string }[] }> }>(
        'remittance-lines',
        { ...scope, filter },
      );
    assert.equal((await list()).count, 2);
    const page = await list('unmatched');
    assert.equal(page.items[0]?.lineId, lineId);
    assert.doesNotMatch(JSON.stringify(page), /9876543217|Sensitive detail|health_number/);
    assert.equal(((await action(other, 'remittance-lines', scope)) as typeof page).count, 0);
    const check = { ...scope, lineId, confirmed: true, version: 0, stage: 'checking' };
    await assert.rejects(action(other, 'review-line', check), /Refresh/);
    await assert.rejects(run('review-line', { ...check, practiceId: randomUUID() }), /Refresh/);
    await assert.rejects(run('review-line', { ...check, confirmed: false }), /Invalid/);
    await assert.rejects(run('review-line', { ...check, stage: 'reopened' }), /Refresh/);
    const race = await Promise.allSettled([run('review-line', check), run('review-line', check)]);
    assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
    await assert.rejects(run('review-line', { ...check, version: 1 }), /Refresh/);
    await run('review-line', { ...check, stage: 'resolved', version: 1 });
    assert.deepEqual((await recovery()).imports, { unmatched: 0, ambiguous: 1, resolved: 1 });
    assert.equal((await list('resolved')).count, 1);
    await run('review-line', { ...check, stage: 'reopened', version: 2 });
    const line = (await list('unmatched')).items[0]!;
    assert.deepEqual(
      line.history.map((h) => h.stage),
      ['reopened', 'resolved', 'checking'],
    );
    await db.withActor(actor, async (tx) => {
      assert.deepEqual(
        (
          await tx.query('SELECT claim_id,match_status FROM public.ohip_remittance_lines WHERE id=$1', [
            lineId,
          ])
        ).rows[0],
        { claim_id: null, match_status: 'unmatched' },
      );
    });
    await db.withoutActor(async (tx) => {
      assert.equal(
        (
          await tx.query(
            "SELECT FROM public.audit_logs WHERE record_id=$1 AND new_values->>'event'='review-line'",
            [lineId],
          )
        ).rowCount,
        3,
      );
    });
    await db.withActor(other, async (tx) => {
      assert.equal(
        (await tx.query('SELECT FROM private.ohip_line_reviews WHERE line_id=$1', [lineId])).rowCount,
        0,
      );
    });
    const alternate = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        "INSERT INTO public.practices(id,name,country,subdivision,created_by) VALUES($1,'Other office','CA','ON',$2)",
        [alternate, actor.userId],
      );
      await tx.query(
        "INSERT INTO public.practice_members(practice_id,user_id,role,is_active,joined_at) VALUES($1,$2,'owner',true,'2000-01-01')",
        [alternate, actor.userId],
      );
    });
    try {
      await assert.rejects(recovery(), /Refresh/);
      const switched = await run<Awaited<ReturnType<typeof recovery>>>('recovery', { practiceId: alternate });
      assert.deepEqual(switched.imports, { unmatched: 0, ambiguous: 0, resolved: 0 });
      assert.deepEqual(switched.aging, []);
      await assert.rejects(run('review-line', { ...check, practiceId: alternate, version: 3 }), /Refresh/);
      await db.withActor(actor, async (tx) => {
        assert.equal(
          (await tx.query('SELECT FROM private.ohip_line_reviews WHERE line_id=$1', [lineId])).rowCount,
          0,
        );
      });
    } finally {
      await db.withoutActor((tx) => tx.query('DELETE FROM public.practices WHERE id=$1', [alternate]));
    }
  });

  it('finds explicit evidence before drafting, never preselects fees and retires a decision after source changes', async () => {
    const service = 'A009A',
      otherCode = 'K099A';
    const book = [
      {
        ...schedule[0]!,
        codes: [
          {
            code: service,
            description: 'Synthetic assessment',
            unitCents: 2100,
            review: { phrases: ['Test service performed'] },
            requirements: ['Verify duration'],
          },
          {
            code: otherCode,
            description: 'Additional premium',
            unitCents: 300,
            review: { phrases: ['Test service performed'], withAny: [service] },
          },
        ],
      },
    ];
    const { hash, checksum, version } = await run<{ hash: string; checksum: string; version: string | null }>(
      'book',
      { schedule: book },
    );
    const probe = {
      practiceId: practice,
      day,
      code: otherCode,
      version,
      proposal: { schedule: book, checksum },
    };
    type Preview = {
      rule: { cases: { current: string[]; proposed: string[] }[] };
      proposed: { shared: number };
    };
    const preview = await run<Preview>('fee-probe', probe);
    assert.equal(preview.proposed.shared, 1);
    assert.deepEqual(preview.rule.cases[0]!.proposed, [otherCode]);
    assert.deepEqual(preview.rule.cases[0]!.current, []);
    await assert.rejects(run('fee-probe', { ...probe, practiceId: randomUUID() }), /Refresh/);
    await assert.rejects(run('fee-probe', { ...probe, patientId: patient }), { status: 400 });
    await assert.rejects(
      run('fee-probe', { ...probe, proposal: { schedule: book, checksum: '0'.repeat(64) } }),
      /Refresh/,
    );
    await run('book', { schedule: book, approve: hash });
    await assert.rejects(run('fee-probe', probe), /Refresh/);
    const activeVersion = (await board(actor, { from: day, through: day })).billing!.feeBook.version;
    const sample = await run<Preview>('fee-probe', {
      practiceId: practice,
      day,
      version: activeVersion,
      code: otherCode,
    });
    assert.deepEqual(sample.rule.cases[0]!.current, [otherCode]);
    const candidate = randomUUID(),
      duplicate = randomUUID(),
      never = randomUUID();
    for (const id of [candidate, duplicate, never]) {
      await db.adminPool.query(
        `INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by)
            VALUES($1,$2,$3,'Test',$4,'approved',now(),$2)`,
        [
          id,
          actor.userId,
          patient,
          id === never ? 'Plan:\nTest service performed' : 'Test service performed',
        ],
      );
    }
    const find = async (id = candidate) =>
      (await board(actor, { from: day, through: day })).billing!.items.find((r) => r.noteId === id)!;
    const initial = await find();
    assert.equal(initial.unbilled, true);
    assert.deepEqual(initial.missingServices, [{ code: service, unitCents: 2100 }]);
    assert.doesNotMatch(JSON.stringify(initial), /Test service performed/);
    assert.deepEqual((await find(never)).missingServices, []);
    // Run the same visit through both schedules before approval. Patient text
    // stays behind an explicit, fresh, single-visit evidence request.
    const changedBook = [
      {
        ...book[0]!,
        codes: [
          { ...book[0]!.codes[0]!, unitCents: 2200 },
          {
            code: 'A006A',
            description: 'Synthetic second assessment',
            review: { phrases: ['Test service performed'] },
          },
        ],
      },
    ];
    const previewBook = await run<{ checksum: string }>('book', { schedule: changedBook });
    const comparison = {
      practiceId: practice,
      version: activeVersion,
      confirmed: true,
      proposal: { schedule: changedBook, checksum: previewBook.checksum },
    };
    const scan = { ...comparison, noteIds: [candidate, never, randomUUID()] };
    type Impact = {
      checked: number;
      omitted: number;
      uncovered: number;
      capped: number;
      items: { noteId: string; snapshot: string; changes: { code: string; kind: string }[] }[];
    };
    await assert.rejects(run('fee-impact', { ...scan, confirmed: false }), { status: 400 });
    await assert.rejects(run('fee-impact', { ...scan, noteIds: [candidate, candidate] }), { status: 400 });
    await assert.rejects(run('fee-impact', { ...scan, version: null }), { status: 409 });
    await assert.rejects(run('fee-impact', { ...scan, practiceId: randomUUID() }), { status: 409 });
    await assert.rejects(action(other, 'fee-impact', scan));
    const summary = await run<Impact>('fee-impact', scan);
    assert.equal(summary.checked, 2);
    assert.equal(summary.omitted, 1);
    assert.equal(summary.items.length, 1);
    assert.equal(summary.items[0]!.noteId, candidate);
    assert.deepEqual(summary.items[0]!.changes, [
      { code: 'A006A', kind: 'added' },
      { code: service, kind: 'changed' },
    ]);
    assert.doesNotMatch(JSON.stringify(summary), /Test service performed|Verify duration/);
    const compareOne = async (schedule: unknown[]) => {
      const { checksum } = await run<{ checksum: string }>('book', { schedule });
      return run<Impact>('fee-impact', {
        ...comparison,
        proposal: { schedule, checksum },
        noteIds: [candidate],
      });
    };
    const expired = await compareOne([{ ...book[0]!, through: '2001-01-01' }]);
    assert.equal(expired.uncovered, 1);
    assert.deepEqual(expired.items[0]!.changes, [{ code: service, kind: 'removed' }]);
    const crowded = await compareOne([
      {
        ...book[0]!,
        codes: Array.from({ length: 20 }, (_, i) => ({ ...book[0]!.codes[0]!, code: `K${500 + i}A` })),
      },
    ]);
    assert.equal(crowded.capped, 1);
    assert.deepEqual(crowded.items, []);
    const detail = { ...comparison, noteId: candidate, snapshot: summary.items[0]!.snapshot };
    const evidenceChange = await run<{ changes: { proposed: { quote: string; unitCents: number } }[] }>(
      'impact-evidence',
      detail,
    );
    assert.equal(evidenceChange.changes[0]!.proposed.quote, 'Test service performed');
    assert.equal(evidenceChange.changes[1]!.proposed.unitCents, 2200);
    await assert.rejects(run('impact-evidence', { ...detail, noteId: duplicate }), { status: 409 });
    assert.equal((await find()).serviceReview!.snapshot, initial.serviceReview!.snapshot);
    assert.equal(
      (await db.adminPool.query('SELECT FROM public.ohip_claims WHERE note_id=$1', [candidate])).rowCount,
      0,
    );
    const target = { practiceId: practice, noteId: candidate, snapshot: initial.serviceReview!.snapshot };
    const evidence = await run<{ matches: { quote: string; requirements: string[] }[] }>(
      'service-evidence',
      target,
    );
    assert.equal(evidence.matches[0]?.quote, 'Test service performed');
    assert.deepEqual(evidence.matches[0]?.requirements, ['Verify duration']);
    await assert.rejects(action(other, 'service-evidence', target));
    await assert.rejects(run('service-evidence', { ...target, practiceId: randomUUID() }));
    const decision = { ...target, code: service, decision: 'included', confirmed: true };
    await assert.rejects(run('review-service', { ...decision, code: otherCode }));
    await assert.rejects(run('review-service', { ...decision, confirmed: false }));
    const saves = await Promise.allSettled([
      run('review-service', decision),
      run('review-service', decision),
    ]);
    assert.equal(saves.filter((r) => r.status === 'fulfilled').length, 1);
    const reviewed = await find();
    assert.deepEqual(reviewed.missingServices, []);
    await assert.rejects(run('impact-evidence', detail), { status: 409 });
    const repeated = await run<Impact>('fee-impact', scan);
    assert.equal(repeated.items[0]!.changes[1]!.kind, 'recheck');
    assert.equal(reviewed.serviceReview?.reviewed, 1);
    assert.equal(reviewed.unbilled, true);
    assert.equal((await open(candidate)).fields.items[0]?.feeCode, '');
    await run('review-service', {
      ...decision,
      snapshot: reviewed.serviceReview!.snapshot,
      decision: 'restore',
    });
    const restored = await find();
    assert.deepEqual(restored.missingServices, initial.missingServices);
    await run('review-service', {
      ...decision,
      snapshot: restored.serviceReview!.snapshot,
      decision: 'unsupported',
    });
    const stale = (await find()).serviceReview!.snapshot;
    await db.withActor(actor, (tx) =>
      tx.query(
        "INSERT INTO public.note_addenda(note_id,physician_id,body,reason) VALUES($1,$2,'Extra detail','Correction')",
        [candidate, actor.userId],
      ),
    );
    await assert.rejects(run('service-evidence', { ...target, snapshot: stale }), { status: 409 });
    assert.deepEqual((await find()).missingServices, initial.missingServices);
    const sameDay = await open(duplicate);
    await run('save', {
      noteId: duplicate,
      stamp: sameDay.stamp,
      fields: { ...sameDay.fields, items: [{ ...line, feeCode: service, services: 1, feeCents: 2100 }] },
    });
    assert.equal((await find()).serviceReview, undefined);
    const extra = await find(duplicate);
    assert.deepEqual(extra.missingServices, [{ code: otherCode, unitCents: 300 }]);
    const amended = await run<Impact>('fee-impact', { ...comparison, noteIds: [candidate, duplicate] });
    assert.deepEqual(amended.items.find((i) => i.noteId === candidate)!.changes, [
      { code: 'A006A', kind: 'added' },
    ]);
    const draftChange = amended.items.find((i) => i.noteId === duplicate)!;
    assert.deepEqual(draftChange.changes, [
      { code: 'A006A', kind: 'added' },
      { code: otherCode, kind: 'removed' },
    ]);
    const active = { ...target, noteId: duplicate, snapshot: extra.serviceReview!.snapshot };
    await run('service-evidence', active);
    await db.withActor(actor, (tx) =>
      tx.query(
        "INSERT INTO public.consent_directives(physician_id,patient_id,directive,scope,effective_on) VALUES($1,$2,'withhold_records','Synthetic',public.clinic_today())",
        [actor.userId, patient],
      ),
    );
    const hidden = await run<Impact>('fee-impact', scan);
    assert.equal(hidden.checked, 0);
    assert.deepEqual(hidden.items, []);
    await assert.rejects(
      run('impact-evidence', { ...comparison, noteId: duplicate, snapshot: draftChange.snapshot }),
      { status: 409 },
    );
    assert.equal((await find(duplicate)).serviceReview, undefined);
    await assert.rejects(run('review-service', { ...decision, ...active, code: otherCode }));
  });
});
