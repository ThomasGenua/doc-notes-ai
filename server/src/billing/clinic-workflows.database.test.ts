import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Actor } from '../db.js';
// Unit tests use pure helpers from route modules even in the API-only job.
const hasDatabase = Boolean(
  process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL && process.env.JWT_SIGNING_KEY,
);
process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
process.env.JWT_SIGNING_KEY ??= 'synthetic-test-key-for-clinic-workflows-only';
const { receptionIntent } = await import('../frontdesk/reception.js');
const { classifyBilling } = await import('./visit-board.js');
const { deadline } = await import('./visit-review.js');
const { confirmSuggestion } = await import('../clinical/connected/continuity.js');

it('keeps draft claims outstanding, flags discrepancies and clamps monthly windows', () => {
  const row = {
    stage: null,
    local: 'draft',
    claims: 1,
    noteId: 'n',
    signed: true,
    amount: 0,
    paid: 0,
    age: 8,
  };
  assert.equal(classifyBilling(row), 'stalled');
  assert.equal(classifyBilling({ ...row, stage: 'paid', claims: 0, amount: 500, paid: 400 }), 'difference');
  assert.equal(deadline('2028-01-31', { unit: 'months', value: 1 }), '2028-02-29');
  assert.equal(deadline('2026-12-31', { unit: 'days', value: 10 }), '2027-01-10');
});
it('routes ambiguous calls to staff and checks AI grounding', () => {
  assert.equal(receptionIntent('3'), 3);
  assert.equal(receptionIntent(undefined, 'What are your hours?'), 5);
  assert.equal(receptionIntent(undefined, 'book or cancel'), 0);
  assert.equal(receptionIntent(undefined, 'urgent booking'), 0);
  assert.throws(() =>
    confirmSuggestion({ action: 'call', category: 'question', quote: 'missing' }, 'A question.'),
  );
  assert.throws(() =>
    confirmSuggestion({ action: 'verify', category: 'result', quote: 'test' }, 'test test'),
  );
});

const clinician = (): Actor => ({ userId: randomUUID(), email: randomUUID() + '@example.invalid' });
describe('clinic operations with restricted database access', { skip: !hasDatabase }, () => {
  const actor = clinician(),
    other = clinician(),
    practice = randomUUID(),
    patient = randomUUID(),
    note = randomUUID(),
    second = randomUUID(),
    appt = randomUUID(),
    lab = randomUUID();
  const keys = generateKeyPairSync('ed25519');
  const old = process.env.CLINIC_PARTNERS_FILE;
  const fields = {
    model: 'fee',
    code: 'A007A',
    diagnosis: '123',
    referring: '',
    amount: 4000,
    units: 1,
    description: '',
  };
  let dir: string, db: typeof import('../db.js'), day: string;
  before(async () => {
    db = await import('../db.js');
    dir = await mkdtemp(join(tmpdir(), 'visit-accounts-'));
    process.env.CLINIC_PARTNERS_FILE = join(dir, 'test.json');
    await writeFile(
      process.env.CLINIC_PARTNERS_FILE,
      JSON.stringify([
        {
          code: 'sample',
          name: 'Test integration',
          basisPoints: 1200,
          clinics: [
            {
              practiceId: practice,
              approval: 'synthetic',
              account: 'test',
              issuerKey: keys.publicKey.export({ type: 'spki', format: 'pem' }),
              rules: [
                {
                  from: '2020-01-01',
                  through: '2100-01-01',
                  initial: { unit: 'months', value: 3 },
                  source: 'fixture',
                  codes: [{ code: 'A007A', requirements: ['Test evidence'] }],
                },
              ],
            },
          ],
        },
      ]),
    );
    await db.withoutActor(async (tx) => {
      for (const a of [actor, other])
        await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [
          a.userId,
          a.email,
        ]);
      await tx.query(
        "INSERT INTO public.practices(id,name,country,subdivision,created_by) VALUES($1,'Fixture','CA','ON',$2)",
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
      for (const n of [note, second])
        await tx.query(
          "INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic Fixture','Synthetic encounter evidence','approved',now(),$2)",
          [n, actor.userId, patient],
        );
      await tx.query(
        "INSERT INTO public.appointments(id,physician_id,patient_id,patient_name,scheduled_at,status) VALUES($1,$2,$3,'Synthetic Fixture',now(),'confirmed')",
        [appt, actor.userId, patient],
      );
      await tx.query(
        "INSERT INTO public.lab_results(id,physician_id,patient_id,patient_name,test_name,test_date,value) VALUES($1,$2,$3,'Synthetic Fixture','Test marker',current_date,'42')",
        [lab, actor.userId, patient],
      );
      day = (await tx.query("SELECT (now() AT TIME ZONE 'America/Toronto')::date AS day")).rows[0].day;
    });
  });
  after(async () => {
    if (old === undefined) delete process.env.CLINIC_PARTNERS_FILE;
    else process.env.CLINIC_PARTNERS_FILE = old;
    if (dir) await rm(dir, { recursive: true, force: true });
    if (!db) return;
    await db.withoutActor(async (tx) => {
      await tx.query("SET LOCAL app.allow_destructive_purge='on'");
      await tx.query('DELETE FROM public.tasks WHERE physician_id=$1', [actor.userId]);
      await tx.query('DELETE FROM public.appointments WHERE physician_id=$1', [actor.userId]);
      await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1', [actor.userId]);
      await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [actor.userId]);
      await tx.query('DELETE FROM public.practices WHERE id=$1', [practice]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[actor.userId, other.userId]]);
    });
    await Promise.all([db.pool.end(), db.adminPool.end()]);
  });
  it('credits only paid software subscriptions and counts a recurring invoice once', async () => {
    const { enrolPartner, recordEarning } = await import('./partners.js');
    const subscription = randomUUID(),
      invoice = randomUUID();
    await db.withoutActor(async (tx) => {
      await enrolPartner(tx, actor.userId, 'sample');
      await tx.query(
        "INSERT INTO public.practice_subscriptions(practice_id,seats,purchased_by,stripe_subscription_id,status) VALUES($1,2,$2,$3,'active')",
        [practice, actor.userId, subscription],
      );
      const paid = Math.ceil(Date.now() / 1000);
      await recordEarning(tx, randomUUID(), invoice, 'cad', 9999, paid);
      for (let i = 0; i < 2; i++) await recordEarning(tx, subscription, invoice, 'cad', 12000, paid);
      assert.deepEqual(
        (
          await tx.query(
            'SELECT partner,commission_cents::int AS cents,currency FROM private.channel_earnings WHERE invoice_id=$1',
            [invoice],
          )
        ).rows,
        [{ partner: 'sample', cents: 1440, currency: 'CAD' }],
      );
      await tx.query('DELETE FROM private.channel_earnings WHERE invoice_id=$1', [invoice]);
    });
  });
  it('detects missing billing, verifies a partner status and refuses duplicate claims', async () => {
    const { billingBoard } = await import('./visit-board.js');
    const { accountAction } = await import('./visit-accounts.js');
    const range = { from: day, through: day };
    const { billing } = await billingBoard(actor, range);
    assert.equal(billing?.items.length, 2);
    assert.equal(billing?.scheduled.length, 1);
    assert.equal(billing?.items[0]?.flag, 'missing');
    assert.equal((await billingBoard(other, range)).billing, null);
    const input = { id: note, kind: 'claim', fields };
    const review = (await accountAction(actor, 'preview', input)) as { hash: string; issues: string[] };
    assert.deepEqual(review.issues, []);
    const requestId = randomUUID();
    const reserve = {
      ...input,
      requestId,
      hash: review.hash,
      evidence: ['encounter evidence'],
      approved: true,
    };
    await assert.rejects(accountAction(actor, 'prepare', { ...reserve, evidence: ['invented'] }));
    await accountAction(actor, 'prepare', reserve);
    await accountAction(actor, 'prepare', reserve);
    await assert.rejects(accountAction(actor, 'prepare', { ...reserve, requestId: randomUUID() }));
    await assert.rejects(accountAction(other, 'export', { id: requestId }));
    const out = (await accountAction(actor, 'export', { id: requestId })) as {
      requestHash: string;
      packet: unknown;
    };
    assert.equal(JSON.stringify(out).includes('encounter evidence'), false);
    const seal = (requestHash: string) =>
      new SignJWT({ requestId, requestHash, revision: 1, reference: 'S1', stage: 'paid', paidCents: 3800 })
        .setIssuer('sample')
        .setAudience('gptdoc-visit-v1')
        .setIssuedAt()
        .setExpirationTime('1h')
        .setProtectedHeader({ alg: 'EdDSA' })
        .sign(keys.privateKey);
    await assert.rejects(
      accountAction(actor, 'receipt', { id: requestId, signed: await seal('x'.repeat(64)) }),
    );
    const signed = await seal(out.requestHash);
    for (let i = 0; i < 2; i++) await accountAction(actor, 'receipt', { id: requestId, signed });
    assert.equal(
      (await billingBoard(actor, range)).billing?.items.find((r) => r.accountId === requestId)?.flag,
      'difference',
    );
  });
  it('supports partial invoice payments, exact retries and eligibility checks', async () => {
    const { accountAction } = await import('./visit-accounts.js');
    for (const [kind, subject] of [
      ['eligibility', appt],
      ['invoice', second],
    ] as const) {
      const input = { id: subject, kind, fields: { ...fields, description: 'Form completion' } };
      const review = (await accountAction(actor, 'preview', input)) as { hash: string; issues: string[] };
      assert.deepEqual(review.issues, []);
      const requestId = randomUUID();
      await accountAction(actor, 'prepare', {
        ...input,
        requestId,
        hash: review.hash,
        evidence: [],
        approved: true,
      });
      if (kind === 'invoice') {
        const pay = { id: requestId, revision: 1, amount: 2500, reference: 'temporary-ref' };
        await accountAction(actor, 'payment', pay);
        await accountAction(actor, 'payment', pay);
        await assert.rejects(accountAction(actor, 'payment', { ...pay, revision: 2 }));
        await accountAction(actor, 'payment', { ...pay, revision: 2, amount: 1500, reference: 'second' });
        const h = (await accountAction(actor, 'history', { id: requestId })) as { events: unknown[] };
        assert.equal(h.events.length, 2);
      }
    }
  });
  it('links a replacement to a signed rejection and refuses to reopen the old request', async () => {
    const { accountAction } = await import('./visit-accounts.js');
    const id = randomUUID(),
      requestId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        "INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic Fixture','Synthetic encounter evidence','approved',now(),$2)",
        [id, actor.userId, patient],
      );
    });
    const input = { id, kind: 'claim', fields };
    const preview = async () =>
      (await accountAction(actor, 'preview', input)) as {
        hash: string;
        issues: string[];
        packet: Record<string, unknown>;
      };
    const review = await preview();
    const submit = {
      ...input,
      requestId,
      hash: review.hash,
      evidence: ['encounter evidence'],
      approved: true,
    };
    await accountAction(actor, 'prepare', submit);
    const { requestHash } = (await accountAction(actor, 'export', { id: requestId })) as {
      requestHash: string;
    };
    const response = (revision: number, stage: string) =>
      new SignJWT({
        requestId,
        requestHash,
        revision,
        reference: 'R1',
        stage,
        rejectedOn: day,
        reason: 'Check record',
      })
        .setIssuer('sample')
        .setAudience('gptdoc-visit-v1')
        .setIssuedAt()
        .setExpirationTime('1h')
        .setProtectedHeader({ alg: 'EdDSA' })
        .sign(keys.privateKey);
    await accountAction(actor, 'receipt', { id: requestId, signed: await response(1, 'rejected') });
    await assert.rejects(
      accountAction(actor, 'receipt', { id: requestId, signed: await response(2, 'submitted') }),
    );
    const replacement = await preview();
    assert.equal(replacement.packet.corrects, requestId);
    assert.equal(replacement.packet.priorReference, 'R1');
    assert.deepEqual(replacement.issues, []);
    await accountAction(actor, 'prepare', { ...submit, requestId: randomUUID(), hash: replacement.hash });
  });
  it('binds inbox tasks to a particular version of a source and chart', async () => {
    const { continuity } = await import('../clinical/connected/continuity.js');
    const b = { sourceId: lab, patientId: patient, kind: 'lab' };
    const list = (await continuity(actor, 'list', {})) as { items: { sourceId: string }[] };
    assert.equal(list.items[0]?.sourceId, lab);
    await continuity(actor, 'timeline', { patientId: patient });
    await assert.rejects(continuity(other, 'read', b));
    const detail = (await continuity(actor, 'read', b)) as { hash: string };
    const action = {
      ...b,
      hash: detail.hash,
      confirmed: true,
      title: 'Review source',
      priority: 'high',
      due: day,
    };
    await assert.rejects(continuity(actor, 'track', { ...action, hash: '1'.repeat(64) }));
    await continuity(actor, 'track', action);
    await assert.rejects(continuity(actor, 'track', action));
  });
});
