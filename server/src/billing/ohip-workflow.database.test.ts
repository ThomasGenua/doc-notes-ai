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
  async function current() {
    const data = (await board(actor, { from: day, through: day })).billing!;
    return data.items.find((i) => i.noteId === noteId)!;
  }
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
    await assert.rejects(install(), /pending files/);
    assert.deepEqual(await run('download', { id: generated.batchId, confirmed: true }), generated);
    await assert.rejects(run('export', pick), /Refresh/);
    await assert.rejects(action(other, 'download', { id: generated.batchId, confirmed: true }), /Ontario/);
    await run('cancelled', { id: generated.batchId, confirmed: true, reference: 'Never uploaded' });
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
    const row = await current();
    assert.equal(row.flag, 'rejected');
    assert.equal(row.paid, 6000);
    assert.equal(row.rejectedFee, 2000);
    assert.equal(row.daysLeft, 7);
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
    };
    const list = () => run<Summary>('deposits', {});
    const start = await list();
    assert.deepEqual(
      start.reports.map((r) => r.amount).sort((a, b) => a - b),
      [450, 1550, 6000],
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
    assert.equal(restored.reports.length, 4);
    await assert.rejects(run('deposit', entry), /Refresh/);
    await run('deposit', {
      ...entry,
      actual: 7700,
      reports: restored.reports.map((r) => r.key),
      reason: 'Investigate deduction',
    });
    assert.deepEqual((await list()).totals, { actual: 7700, expected: 7800, differences: 1 });
    assert.equal((await current()).paid, 7800);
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
    const changed = await run<{ differences: Array<{ changes: unknown[] }> }>('book', {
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
    assert.deepEqual(changed.differences[0]?.changes, [
      { code: 'A007A', kind: 'changed', previous: 3000, next: 3200 },
      { code: 'K030A', kind: 'removed', previous: 2000, next: null },
      { code: 'K031A', kind: 'added', previous: null, next: null },
    ]);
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
    assert.equal(otherBoard.billing?.feeBook.version, null);
    assert.deepEqual(((await action(other, 'deposits', {})) as { history: unknown[] }).history, []);
    assert.deepEqual(((await action(other, 'books', {})) as { versions: unknown[] }).versions, []);
    await db.withActor(other, async (tx) => {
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
});
