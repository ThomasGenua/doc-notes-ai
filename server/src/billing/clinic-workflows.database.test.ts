import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Actor } from '../db.js';
// Unit tests use pure helpers from route modules even in the API-only job.
const hasDatabase = Boolean(
  process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL && process.env.JWT_SIGNING_KEY,
);
process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
process.env.JWT_SIGNING_KEY ??= 'synthetic-test-key-for-clinic-workflows-only';
const { receptionIntent, receptionStep } = await import('../frontdesk/reception.js');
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
  const route = '/telephony/reception';
  assert.deepEqual(receptionStep(route, { Digits: '3' }, false), { intent: 3, confirmed: false });
  assert.deepEqual(receptionStep(route + '?confirm=3', { Digits: '1' }, false), {
    intent: 3,
    confirmed: true,
  });
  assert.equal(receptionStep(route + '?confirm=3', { Digits: '0' }, false)?.intent, 0);
  assert.equal(receptionStep(route + '?confirm=3', { SpeechResult: 'book' }, true)?.intent, 0);
  assert.equal(receptionStep(route + '?confirm=1&confirm=3', { Digits: '1' }, true), null);
  assert.equal(receptionStep(route, { SpeechResult: 'cancel', Confidence: '0.31' }, true)?.intent, 0);
  assert.equal(receptionIntent(undefined, 'Déplacer mon rendez-vous'), 2);
  assert.equal(receptionIntent(undefined, 'Ne pas annuler'), 0);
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
    desk = clinician(),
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
          managers: [other.userId],
          basisPoints: 1200,
          clinics: [
            {
              practiceId: practice,
              approval: 'synthetic',
              billingStaff: [desk.userId],
              endpoint: 'https://billing-sandbox.invalid',
              tokenEnv: 'PARTNER_SYNTHETIC_GATEWAY',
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
      for (const a of [actor, other, desk])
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
      // Deleting the appointment first would try to null a link on an immutable signed note.
      await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1', [actor.userId]);
      await tx.query('DELETE FROM public.appointments WHERE physician_id=$1', [actor.userId]);
      await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [actor.userId]);
      await tx.query('DELETE FROM public.practices WHERE id=$1', [practice]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [
        [actor.userId, other.userId, desk.userId],
      ]);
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
      const { channels, onboarding, partnerPerformance } = await import('./partners.js');
      const channel = (await channels())[0]!;
      const stage = { partner: 'sample', practiceId: practice, stage: 'training', version: 0 };
      assert.equal(await onboarding(tx, actor.userId, stage), 403);
      assert.equal(await onboarding(tx, other.userId, stage), 200);
      assert.equal(await onboarding(tx, other.userId, stage), 409);
      const renewal = randomUUID();
      await recordEarning(tx, subscription, renewal, 'cad', 12000, paid, true);
      const { manageChannel } = await import('./channel-operations.js');
      const r = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
      const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
      const lead = {
        partner: 'sample',
        kind: 'lead',
        lead: 'L-' + r,
        version: 0,
        confirmed: true,
        stage: 'new',
        nextContact: tomorrow,
      };
      const save = (input: unknown) => manageChannel(tx, other.userId, [channel], input);
      assert.equal(await manageChannel(tx, actor.userId, [channel], lead), 403);
      assert.equal(await save({ ...lead, name: 'Do not store patient names' }), 400);
      assert.equal(await save(lead), 200);
      assert.equal(await save(lead), 409);
      assert.equal(await save({ ...lead, version: 1, stage: 'pilot' }), 200);
      assert.equal(await save({ ...lead, version: 1, stage: 'lost', nextContact: null }), 409);
      const old = '2002-02';
      const older = randomUUID();
      await tx.query("UPDATE private.channel_referrals SET created_at='2001-01-01' WHERE user_id=$1", [
        actor.userId,
      ]);
      await recordEarning(tx, subscription, older, 'cad', 10000, Date.parse(old + '-03') / 1000, true);
      const check = {
        partner: 'sample',
        kind: 'settlement',
        month: old,
        currency: 'CAD',
        version: 0,
        confirmed: true,
        reference: 'S-' + r,
        invoices: 1,
        commission: 1200,
        deductions: 120,
        received: 1080,
      };
      assert.equal(await save({ ...check, commission: 1199 }), 409);
      assert.equal(await save({ ...check, deductions: 1201 }), 400);
      assert.equal(await save(check), 200);
      assert.equal(await save(check), 409);
      const report = await partnerPerformance(tx, channel);
      assert.equal(report.leads.find((row) => row.lead === lead.lead)?.stage, 'pilot');
      assert.equal(report.settlements.find((row) => row.reference === check.reference)?.received, '1080');
      await tx.query('DELETE FROM private.partner_leads WHERE partner=$1 AND lead=$2', ['sample', lead.lead]);
      await tx.query('DELETE FROM private.partner_settlements WHERE partner=$1 AND reference=$2', [
        'sample',
        check.reference,
      ]);
      assert.equal(report.clinics[0]?.stage, 'training');
      assert.equal(report.periods[0]?.renewals, 1);
      assert.equal(JSON.stringify(report).includes(actor.userId), false);
      await tx.query('DELETE FROM private.channel_earnings WHERE invoice_id=ANY($1::text[])', [
        [invoice, renewal, older],
      ]);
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
    const seal = (requestHash: string, revision = 1, paidCents = 3800) =>
      new SignJWT({ requestId, requestHash, revision, reference: 'S1', stage: 'paid', paidCents })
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
    const { recoveryAction } = await import('./visit-board.js');
    const latest = async () =>
      (await billingBoard(actor, range)).billing!.items.find((r) => r.noteId === note)!;
    const track = { noteId: note, day, stamp: (await latest()).stamp, close: false, assignee: null };
    await assert.rejects(recoveryAction(other, track));
    await assert.rejects(recoveryAction(actor, { ...track, assignee: other.userId }));
    await recoveryAction(actor, track);
    await assert.rejects(recoveryAction(actor, track));
    assert.equal((await latest()).recovered, 0);
    const paid = await seal(out.requestHash, 2, 4000);
    for (let i = 0; i < 2; i++) await accountAction(actor, 'receipt', { id: requestId, signed: paid });
    assert.equal((await latest()).recovered, 200);
    await recoveryAction(actor, { ...track, stamp: (await latest()).stamp, close: true });
    await accountAction(actor, 'receipt', { id: requestId, signed: await seal(out.requestHash, 3, 3900) });
    assert.equal((await latest()).recovered, 100);
    assert.deepEqual((await latest()).firstReport, {
      channel: 'partner',
      status: 'adjusted',
      paidCents: 3800,
    });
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
      if (kind === 'eligibility') {
        const { ohipAction } = await import('./ohip-workflow.js');
        const { requestHash } = (await accountAction(actor, 'export', { id: requestId })) as {
          requestHash: string;
        };
        const signed = await new SignJWT({
          requestId,
          requestHash,
          revision: 1,
          reference: 'HCV-TEST',
          stage: 'ineligible',
        })
          .setIssuer('sample')
          .setAudience('gptdoc-visit-v1')
          .setIssuedAt()
          .setExpirationTime('1h')
          .setProtectedHeader({ alg: 'EdDSA' })
          .sign(keys.privateKey);
        await accountAction(actor, 'receipt', { id: requestId, signed });
        const visit = randomUUID();
        await db.withoutActor(async (tx) => {
          await tx.query(
            "INSERT INTO public.patient_notes(id,physician_id,patient_id,appointment_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,$4,'Synthetic Fixture','Synthetic eligibility','approved',now(),$2)",
            [visit, actor.userId, patient, appt],
          );
        });
        const opened = (await ohipAction(actor, 'open', { noteId: visit })) as ReturnType<
          typeof import('./ohip-visit.js').displayVisit
        >;
        assert.equal(opened.eligibility?.method, 'partner');
        assert.equal(opened.eligibility?.result, 'ineligible');
        assert.equal(opened.eligibility?.reference, 'HCV-TEST');
        const preview = (await ohipAction(actor, 'preview', {
          noteId: visit,
          stamp: opened.stamp,
          fields: opened.fields,
        })) as { issues: string[] };
        assert.ok(preview.issues.some((issue) => issue.includes('eligibility')));
      }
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
    const { clinicOutcomes } = await import('../clinical/connected/clinic-outcomes.js');
    const monthly = async () =>
      (
        (await clinicOutcomes(actor, 'finance', {
          practiceId: practice,
          month: day.slice(0, 7),
        })) as { rows: Array<{ claims: number; paid: number; conflicts: number }> }
      ).rows[0]!;
    const baseline = await monthly();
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
    const { billingBoard } = await import('./visit-board.js');
    const first = async () =>
      (await billingBoard(actor, { from: day, through: day })).billing!.items.find((r) => r.noteId === id)!
        .firstReport;
    assert.equal(await first(), undefined);
    await accountAction(actor, 'receipt', { id: requestId, signed: await response(1, 'received') });
    assert.equal(await first(), undefined);
    await accountAction(actor, 'receipt', { id: requestId, signed: await response(2, 'submitted') });
    assert.deepEqual(await first(), { channel: 'partner', status: 'pending', paidCents: null });
    await accountAction(actor, 'receipt', { id: requestId, signed: await response(3, 'rejected') });
    await assert.rejects(
      accountAction(actor, 'receipt', { id: requestId, signed: await response(4, 'submitted') }),
    );
    const replacement = await preview();
    assert.equal(replacement.packet.corrects, requestId);
    assert.equal(replacement.packet.priorReference, 'R1');
    assert.deepEqual(replacement.issues, []);
    const corrected = randomUUID();
    await accountAction(actor, 'prepare', { ...submit, requestId: corrected, hash: replacement.hash });
    const original = { channel: 'partner', status: 'rejected', paidCents: 0 };
    assert.deepEqual(await first(), original);
    const packet = (await accountAction(actor, 'export', { id: corrected })) as { requestHash: string };
    const signed = await new SignJWT({
      requestId: corrected,
      requestHash: packet.requestHash,
      revision: 1,
      reference: 'R2',
      stage: 'paid',
      paidCents: fields.amount,
    })
      .setIssuer('sample')
      .setAudience('gptdoc-visit-v1')
      .setIssuedAt()
      .setExpirationTime('1h')
      .setProtectedHeader({ alg: 'EdDSA' })
      .sign(keys.privateKey);
    await accountAction(actor, 'receipt', { id: corrected, signed });
    assert.deepEqual(await first(), original);
    const revised = await monthly();
    assert.equal(revised.claims, baseline.claims + 1);
    assert.equal(revised.paid, baseline.paid + fields.amount);
    assert.equal(revised.conflicts, baseline.conflicts);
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
  it('previews Toronto tomorrow, excludes stale approvals and never assumes eligibility', async () => {
    const { eligibilityBatch } = await import('./precheck.js');
    const appointment = randomUUID();
    await db.withoutActor((tx) =>
      tx.query(
        `INSERT INTO public.appointments(id,physician_id,patient_id,patient_name,scheduled_at,status)
      VALUES($1,$2,$3,'Synthetic Fixture',((now() AT TIME ZONE 'America/Toronto')::date+1+time '11:00') AT TIME ZONE 'America/Toronto','scheduled')`,
        [appointment, actor.userId, patient],
      ),
    );
    const preview = (await eligibilityBatch(actor, 'tomorrow', {})) as {
      direct: boolean;
      items: Array<{ id: string; hash: string; requestId: string; ending: string; issues: string[] }>;
      day: string;
    };
    assert.equal(preview.direct, false);
    assert.equal(preview.items.length, 1);
    const { id, hash, requestId, issues, ending } = preview.items[0]!;
    assert.equal(id, appointment);
    assert.equal(ending, '3217');
    assert.deepEqual(issues, []);
    const approve = { items: [{ id, hash, requestId }], approved: true, day: preview.day };
    await assert.rejects(eligibilityBatch(actor, 'check-cards', { ...approve, approved: false }));
    await assert.rejects(eligibilityBatch(other, 'tomorrow', {}));
    await db.withoutActor((tx) =>
      tx.query("UPDATE public.appointments SET scheduled_at=scheduled_at+interval '2 days' WHERE id=$1", [
        id,
      ]),
    );
    assert.deepEqual(await eligibilityBatch(actor, 'check-cards', approve), {
      results: [{ id, stage: 'review' }],
    });
    assert.equal(
      (await db.adminPool.query('SELECT FROM private.visit_accounts WHERE id=$1', [requestId])).rowCount,
      0,
    );
  });
  it('assigns work to a covered desk, exposes minimum data and verifies tomorrow’s signed responses', async () => {
    const { billingBoard, recoveryAction } = await import('./visit-board.js');
    const { eligibilityBatch } = await import('./precheck.js');
    const { buildApp } = await import('../app.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    const appointment = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        "INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'staff',true)",
        [practice, desk.userId],
      );
      await tx.query(
        'INSERT INTO public.practice_front_desk_access(practice_id,physician_id) VALUES($1,$2)',
        [practice, actor.userId],
      );
      await tx.query(
        "INSERT INTO public.practice_staff_subscriptions(practice_id,seats,status,current_period_start) VALUES($1,1,'active',now()-interval '1 day')",
        [practice],
      );
      await tx.query(
        `INSERT INTO public.appointments(id,physician_id,patient_id,patient_name,scheduled_at,status)
        VALUES($1,$2,$3,'Synthetic Fixture',((now() AT TIME ZONE 'America/Toronto')::date+1+time '10:00') AT TIME ZONE 'America/Toronto','scheduled')`,
        [appointment, actor.userId, patient],
      );
    });
    const range = { from: day, through: day };
    const row = (await billingBoard(actor, range)).billing!.items.find((r) => r.noteId === note)!;
    await recoveryAction(actor, { noteId: note, day, stamp: row.stamp, close: false, assignee: desk.userId });
    const api = createServer(buildApp());
    await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok));
    const address = api.address();
    assert.ok(address && typeof address !== 'string');
    const token = await issueAccessToken(desk);
    const { auditRecovery } = await import('./audit-recovery.js');
    const service = {
      visit: 'V-001A',
      member: 'M-01AA',
      date: day,
      model: 'FFS',
      line: 1,
      revision: 1,
      code: 'X100A',
      units: 1,
      billed_cents: 4000,
      paid_cents: 500,
      outcome: 'adjusted',
      remit: 'R-00AA',
    };
    const follow = (change?: object) => auditRecovery(actor, { practiceId: practice, change });
    const open = { type: 'open', confirmed: true, due: '2099-01-01', assignee: desk.userId, service };
    await assert.rejects(follow({ ...open, assignee: other.userId }));
    await assert.rejects(follow({ ...open, service: { ...service, member: 'M-1234567890' } }));
    await assert.rejects(auditRecovery(other, { practiceId: practice, change: open }));
    const first = (await follow(open)).items[0]!;
    await assert.rejects(follow(open));
    const inbox = async (
      acknowledge?: { note: string; version: number },
      audit?: { id: string; version: number },
    ) =>
      fetch(`http://127.0.0.1:${address.port}/front-desk/reception`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          practiceId: practice,
          clinicianId: actor.userId,
          acknowledge,
          audit,
          team: true,
        }),
      });
    const original = globalThis.fetch;
    const saved = process.env.PARTNER_SYNTHETIC_GATEWAY;
    try {
      const response = await inbox();
      assert.equal(response.status, 200);
      const queue = (await response.json()) as {
        audits: { id: string; version: number; visit: string }[];
        team: { id: string; unseen: number }[];
        followups: { note: string; version: number }[];
        exceptions: { id: string }[];
      };
      assert.ok(!JSON.stringify(queue).includes('9876543217'));
      assert.ok(!JSON.stringify(queue).includes('encounter evidence'));
      assert.equal(queue.audits[0]?.visit, service.visit);
      assert.ok(!JSON.stringify(queue.audits).includes(service.member));
      assert.ok(!JSON.stringify(queue.audits).includes(service.code));
      const audited = { id: first.id, version: first.version };
      assert.equal((await inbox(undefined, audited)).status, 200);
      assert.equal((await inbox(undefined, audited)).status, 409);
      const next = { ...service, revision: 2, paid_cents: 4000, remit: 'R-00AB', outcome: 'paid' };
      const review = { ...audited, type: 'review', service: next, confirmed: true, version: 2 };
      await assert.rejects(follow({ ...review, version: 1 }));
      await assert.rejects(follow({ ...review, service: { ...next, member: 'M-01BB' } }));
      await assert.rejects(follow({ ...review, service: { ...next, remit: '' } }));
      const paid = await follow(review);
      assert.equal(paid.totals.recovered, 3500);
      assert.equal(paid.totals.open, 0);
      await assert.rejects(follow({ ...review, version: 3 }));
      const reversal = await follow({
        ...review,
        version: 3,
        service: { ...service, revision: 3, outcome: 'void', remit: '', paid_cents: 0 },
      });
      assert.equal(reversal.totals.open, 1);
      assert.equal(reversal.totals.recovered, 0);
      await follow({ ...review, version: 4, service: { ...next, revision: 4 } });
      assert.equal(queue.exceptions[0]?.id, appointment);
      assert.equal(queue.team[0]?.id, actor.userId);
      assert.ok(queue.team[0]!.unseen > 0);
      const target = queue.followups[0]!;
      const ack = { note: target.note, version: target.version };
      assert.equal((await inbox(ack)).status, 200);
      assert.equal((await inbox(ack)).status, 409);
      process.env.PARTNER_SYNTHETIC_GATEWAY = 'synthetic';
      const batch = (await eligibilityBatch(actor, 'tomorrow', {})) as {
        items: { id: string; hash: string; requestId: string }[];
        day: string;
      };
      const { id, hash, requestId } = batch.items[0]!;
      const chosen = { approved: true, day: batch.day, items: [{ id, hash, requestId }] };
      let sent = 0;
      globalThis.fetch = async (url, init) => {
        assert.equal(url, 'https://billing-sandbox.invalid');
        const packet = JSON.parse(String(init?.body));
        assert.equal(packet.requestId, requestId);
        sent++;
        if (sent === 1) throw Error('lost receipt');
        const signed = await new SignJWT({
          requestId,
          requestHash: packet.requestHash,
          revision: 1,
          reference: 'OK',
          stage: 'eligible',
        })
          .setIssuer('sample')
          .setAudience('gptdoc-visit-v1')
          .setIssuedAt()
          .setExpirationTime('1h')
          .setProtectedHeader({ alg: 'EdDSA' })
          .sign(keys.privateKey);
        return Response.json({ signed });
      };
      assert.deepEqual(await eligibilityBatch(actor, 'check-cards', chosen), {
        results: [{ id, stage: 'unconfirmed' }],
      });
      assert.deepEqual(await eligibilityBatch(actor, 'check-cards', chosen), {
        results: [{ id, stage: 'eligible' }],
      });
      await eligibilityBatch(actor, 'check-cards', chosen);
      assert.equal(sent, 2);
      globalThis.fetch = original;
      assert.equal(((await (await inbox()).json()) as { exceptions: unknown[] }).exceptions.length, 0);
      await db.adminPool.query('DELETE FROM public.practice_front_desk_access WHERE practice_id=$1', [
        practice,
      ]);
      assert.equal((await inbox()).status, 404);
    } finally {
      globalThis.fetch = original;
      if (saved === undefined) delete process.env.PARTNER_SYNTHETIC_GATEWAY;
      else process.env.PARTNER_SYNTHETIC_GATEWAY = saved;
      api.closeAllConnections();
      await new Promise<void>((ok) => api.close(() => ok()));
    }
  });
  it('routes clinical counts only to accepted coverage, invalidates acknowledgement and limits aggregate sharing', async () => {
    const { billingBoard } = await import('./visit-board.js');
    const { clinicOutcomes } = await import('../clinical/connected/clinic-outcomes.js');
    const { inboxAction } = await import('../clinical/connected/inbox.js');
    const { coverageAction } = await import('../clinical/connected/coverage.js');
    assert.equal((await clinicOutcomes(other, 'list', {})).clinic, null);
    await db.withoutActor(async (tx) => {
      await tx.query(
        "INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'provider',true)",
        [practice, other.userId],
      );
      await tx.query(
        "INSERT INTO public.lab_results(physician_id,patient_id,patient_name,test_name,test_date,value,is_abnormal) VALUES($1,$2,'Synthetic Fixture','Abnormal marker',public.clinic_today()-2,42,true)",
        [actor.userId, patient],
      );
    });
    await db.withoutActor((tx) =>
      tx.query(
        `INSERT INTO public.pilot_metric_events(physician_id,note_id,event,duration_ms,edited_sections)
       VALUES($1,$2,'note_approved',120000,8),($1,$2,'note_approved',120000,8)`,
        [actor.userId, note],
      ),
    );
    const list = async (a: Actor) =>
      (await clinicOutcomes(a, 'list', {})) as {
        alerts: { owner: string; fingerprint: string; seen: string | null }[];
        metrics: {
          recovered: string;
          measured: number;
          edited: number;
          reviewedMinutes: number;
          unbilled: number;
        }[];
      };
    const finance = async (a: Actor, share?: boolean) =>
      (await clinicOutcomes(a, 'finance', { practiceId: practice, month: day.slice(0, 7), share })) as {
        rows: { mine: boolean; additional: number; claims: number }[];
      };
    const totals = await finance(actor);
    assert.equal(totals.rows.length, 1);
    assert.equal(totals.rows[0]?.additional, 3500);
    assert.ok(!JSON.stringify(totals.rows).includes('V-001A'));
    assert.equal((await finance(other, true)).rows.length, 1);
    assert.equal((await finance(actor, true)).rows.length, 2);
    assert.equal((await finance(other)).rows.length, 1);
    await finance(other, false);
    assert.equal((await finance(actor)).rows.length, 1);
    await assert.rejects(
      clinicOutcomes(actor, 'finance', { practiceId: randomUUID(), month: day.slice(0, 7) }),
    );
    const own = (await list(actor)).metrics;
    assert.equal(own.length, 1);
    assert.equal(own[0]?.measured, 1);
    assert.equal(own[0]?.edited, 1);
    assert.equal(own[0]?.reviewedMinutes, 2);
    const { billing } = await billingBoard(actor, { from: day, through: day });
    assert.equal(billing?.items.find((row) => row.noteId === note)?.reviewMs, 120000);
    assert.equal(typeof own[0]?.unbilled, 'number');
    await clinicOutcomes(other, 'sharing', { practiceId: practice, enabled: true });
    assert.equal((await list(actor)).metrics.length, 2);
    assert.equal((await list(other)).metrics.length, 1);
    await clinicOutcomes(other, 'sharing', { practiceId: practice, enabled: false });
    assert.equal((await list(actor)).metrics.length, 1);
    await inboxAction(actor, 'save-coverage', {
      practiceId: practice,
      backupId: other.userId,
      startsOn: day,
      endsOn: day,
      version: 0,
      mutationId: randomUUID(),
      confirmed: true,
    });
    assert.equal((await list(other)).alerts.length, 0);
    await coverageAction(other, 'respond', {
      ownerId: actor.userId,
      decision: 'accepted',
      version: 1,
      mutationId: randomUUID(),
      confirmed: true,
    });
    const { continuity } = await import('../clinical/connected/continuity.js');
    const chart = (await continuity(actor, 'timeline', { patientId: patient })) as {
      brief: { anchor: { id: string }; items: Array<{ stamp: string; label: string }> };
    };
    assert.ok(chart.brief.anchor.id);
    const stamp = chart.brief.items.find((i) => i.label === 'Abnormal marker')!.stamp;
    const request = { patientId: patient, stamp };
    await assert.rejects(continuity(other, 'brief-source', request));
    assert.ok(JSON.stringify(await continuity(actor, 'brief-source', request)).includes('Flagged'));
    const first = await list(other);
    assert.ok(first.alerts.length);
    assert.ok(!JSON.stringify(first).includes('Abnormal marker'));
    assert.ok(!JSON.stringify(first).includes(patient));
    const { owner, fingerprint } = first.alerts[0]!;
    await clinicOutcomes(other, 'acknowledge', { owner, fingerprint });
    assert.ok((await list(actor)).alerts[0]?.seen);
    await db.withoutActor((tx) =>
      tx.query(
        "UPDATE public.lab_results SET is_abnormal=false WHERE physician_id=$1 AND test_name='Abnormal marker'",
        [actor.userId],
      ),
    );
    await assert.rejects(clinicOutcomes(other, 'acknowledge', { owner, fingerprint }));
    await assert.rejects(continuity(actor, 'brief-source', request));
  });
  it('verifies external chart identity before linking and importing, refuses chart substitution and preserves a single booking', async () => {
    const { emrContext } = await import('../clinical/connected/emr-context.js');
    const { continuity } = await import('../clinical/connected/continuity.js');
    const { identity } = (await continuity(actor, 'timeline', { patientId: patient })) as {
      identity: string;
    };
    const file = process.env.FHIR_CONNECTIONS_FILE,
      token = process.env.FHIR_TOKEN_SYNTHETIC;
    const original = globalThis.fetch;
    const config = {
      mode: 'clinical',
      profile: { product: 'epic-r4' },
      practiceId: practice,
      country: 'CA',
      name: 'Synthetic EMR',
      baseUrl: 'https://synthetic.invalid/r4',
      approvalReference: 'synthetic only',
      qualificationReference: 'fixture-01',
      identifierSystem: 'urn:synthetic:mrn',
      tokenEnv: 'FHIR_TOKEN_SYNTHETIC',
      schedulePractitioners: { [actor.userId]: 'Doc' },
    };
    const start = new Date(Date.now() + 10 * 86400000);
    start.setUTCHours(16, 0, 0, 0);
    const end = new Date(start.getTime() + 15 * 60000);
    try {
      process.env.FHIR_CONNECTIONS_FILE = join(dir, 'synthetic-fhir.json');
      process.env.FHIR_TOKEN_SYNTHETIC = 'fake-token';
      await writeFile(process.env.FHIR_CONNECTIONS_FILE, JSON.stringify([config]));
      globalThis.fetch = async (url) => {
        const path = new URL(String(url)).pathname;
        if (path.endsWith('Patient/Chart'))
          return Response.json({
            resourceType: 'Patient',
            id: 'Chart',
            name: [{ given: ['Synthetic'], family: 'Fixture' }],
            birthDate: '1980-04-01',
            identifier: [{ system: config.identifierSystem, value: '4711' }],
          });
        if (path.endsWith('Appointment'))
          return Response.json({
            resourceType: 'Bundle',
            type: 'searchset',
            entry: [
              {
                resource: {
                  resourceType: 'Appointment',
                  id: 'A',
                  status: 'booked',
                  participant: [
                    { actor: { reference: 'Patient/Chart' } },
                    { actor: { reference: 'Practitioner/Doc' } },
                  ],
                  start: start.toISOString(),
                  end: end.toISOString(),
                },
              },
            ],
          });
        return Response.json({ resourceType: 'Bundle', type: 'searchset' });
      };
      const input = { patientId: patient, patientRef: 'Chart', confirmed: true };
      await assert.rejects(emrContext(actor, 'chart', input));
      const link = { ...input, identity, external: '4711' };
      await assert.rejects(emrContext(other, 'link', link));
      await assert.rejects(emrContext(actor, 'link', { ...link, external: 'mismatch' }));
      assert.deepEqual(await emrContext(actor, 'link', link), { linked: true });
      await assert.rejects(emrContext(actor, 'link', { ...link, external: 'another' }));
      assert.deepEqual(await emrContext(actor, 'chart', input), {
        name: config.name,
        items: [],
        more: false,
      });
      const result = (await emrContext(actor, 'list', input)) as { items: { review: string }[] };
      const booking = { ...input, appointment: 'A', type: 'follow-up', review: result.items[0]!.review };
      await assert.rejects(emrContext(actor, 'import', { ...booking, review: 'x'.repeat(64) }));
      assert.deepEqual(await emrContext(actor, 'import', booking), { status: 'imported' });
      assert.deepEqual(await emrContext(actor, 'import', booking), { status: 'duplicate' });
    } finally {
      globalThis.fetch = original;
      if (file === undefined) delete process.env.FHIR_CONNECTIONS_FILE;
      else process.env.FHIR_CONNECTIONS_FILE = file;
      if (token === undefined) delete process.env.FHIR_TOKEN_SYNTHETIC;
      else process.env.FHIR_TOKEN_SYNTHETIC = token;
    }
  });
  it('previews clinic-approved protocols, rechecks eligibility and queues reviewed drafts only once', async () => {
    const { programAction } = await import('../clinical/connected/programs.js');
    const settings = {
      name: 'Review marker',
      kind: 'lab',
      match: 'Unrecorded marker',
      minAge: 18,
      maxAge: 80,
      interval: 365,
      includeMissing: true,
      reference: 'synthetic protocol',
      dueDays: 2,
      draft: 'Please contact our office to review follow-up.',
    };
    const approved = { settings, practiceId: practice, confirmed: true };
    await assert.rejects(programAction(other, 'approve', approved));
    const create = async (s: object) =>
      (
        (await programAction(actor, 'approve', { ...approved, settings: s })) as {
          programs: Array<{ id: string }>;
        }
      ).programs[0]!.id;
    const programId = await create(settings);
    const preview = async (programId: string) =>
      ((await programAction(actor, 'preview', { programId })) as { items: Array<{ stamp: string }> }).items;
    const stamps = (await preview(programId)).map((r) => r.stamp);
    assert.equal(stamps.length, 1);
    const queue = { programId, stamps, confirmed: true };
    await db.withoutActor((tx) =>
      tx.query('UPDATE public.patients SET marketing_opt_out=true WHERE id=$1', [patient]),
    );
    await assert.rejects(programAction(actor, 'queue', queue));
    assert.equal((await preview(programId)).length, 0);
    await db.withoutActor((tx) =>
      tx.query('UPDATE public.patients SET marketing_opt_out=false WHERE id=$1', [patient]),
    );
    queue.stamps = (await preview(programId)).map((r) => r.stamp);
    assert.deepEqual(await programAction(actor, 'queue', queue), { created: 1, transmitted: false });
    await assert.rejects(programAction(actor, 'queue', queue));
    await programAction(actor, 'retire', { programId, practiceId: practice, confirmed: true });
    await assert.rejects(preview(programId));
    for (const kind of ['insurance', 'letter', 'fax', 'referral', 'vaccine']) {
      const s = {
        kind,
        name: 'Test ' + kind,
        reference: 'synthetic reference',
        draft: 'Check the original',
        dueDays: 1,
      };
      const p = await create(
        kind === 'vaccine' ? { ...settings, ...s } : kind === 'insurance' ? { ...s, match: 'Test form' } : s,
      );
      await preview(p);
    }
  });

  it('opts into multi-service handoff and reconciles partial rejection on the same signed request', async () => {
    const { accountAction } = await import('./visit-accounts.js');
    const { billingBoard } = await import('./visit-board.js');
    const file = process.env.CLINIC_PARTNERS_FILE!;
    const original = await readFile(file, 'utf8');
    const config = JSON.parse(original);
    const contract = config[0].clinics[0];
    const id = randomUUID(),
      requestId = randomUUID();
    await db.withoutActor((tx) =>
      tx.query(
        "INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic Fixture','Test service and premium','approved',now(),$2)",
        [id, actor.userId, patient],
      ),
    );
    const extra = { code: 'K100A', diagnosis: '123', amount: 1000, units: 1 };
    const input = { id, kind: 'claim', fields: { ...fields, additional: [extra] } };
    const preview = (data: unknown) =>
      accountAction(actor, 'preview', data) as Promise<{
        issues: string[];
        hash: string;
        checklist: string[];
      }>;
    assert.ok((await preview(input)).issues.length);
    const beforeFetch = globalThis.fetch,
      beforeToken = process.env.PARTNER_SYNTHETIC_GATEWAY;
    try {
      contract.claimProtocol = 'services-v2';
      const { channels } = await import('./partners.js');
      for (const bad of ['https://elsewhere.invalid/status', 'https://billing-sandbox.invalid/']) {
        contract.statusEndpoint = bad;
        await writeFile(file, JSON.stringify(config));
        await assert.rejects(channels(), /separate path/);
      }
      contract.statusEndpoint = 'https://billing-sandbox.invalid/status';
      contract.rules[0].codes.push({ code: extra.code, requirements: ['Second check'] });
      await writeFile(file, JSON.stringify(config));
      const { ohipAction } = await import('./ohip-workflow.js');
      const schedule = [
        {
          from: '2020-01-01',
          through: '2100-01-01',
          source: 'Test partner book',
          codes: [
            { code: 'K100A', description: 'Test service', unitCents: 1000 },
            { code: 'X900A', description: 'Test service', unitCents: 500 },
          ],
        },
      ];
      const { hash } = (await ohipAction(actor, 'book', { schedule })) as { hash: string };
      await ohipAction(actor, 'book', { schedule, approve: hash });
      const ask = () =>
        ohipAction(actor, 'suggestions', { noteId: id, partner: true, selected: [] }) as Promise<{
          matches: { code: string; requirements: string[] }[];
        }>;
      const recommendations = await ask();
      assert.deepEqual(
        recommendations.matches.map((m) => m.code),
        ['K100A'],
      );
      assert.deepEqual(recommendations.matches[0]?.requirements, ['Second check']);
      const p = await preview(input);
      assert.deepEqual(p.issues, []);
      assert.deepEqual(p.checklist, ['A007A · Test evidence', 'K100A · Second check']);
      assert.ok((await preview({ ...input, fields: { ...input.fields, model: 'shadow' } })).issues.length);
      assert.ok((await preview({ ...input, fields: { ...input.fields, code: extra.code } })).issues.length);
      const commit = { ...input, requestId, hash: p.hash, approved: true };
      await assert.rejects(accountAction(actor, 'prepare', { ...commit, evidence: ['Test service'] }));
      await accountAction(actor, 'prepare', { ...commit, evidence: ['Test service', 'premium'] });
      await assert.rejects(ask(), /Refresh/);
      const target = { id: requestId };
      const out = (await accountAction(actor, 'export', target)) as {
        requestHash: string;
        packet: { amount: number; services: unknown[] };
      };
      assert.equal(out.packet.amount, 5000);
      assert.deepEqual(out.packet.services[1], extra);
      assert.ok(!JSON.stringify(out).includes('premium'));
      const first = { position: 1, code: fields.code, status: 'adjusted', paidCents: 3800, reason: 'test' };
      const last = { position: 2, code: extra.code, status: 'rejected', paidCents: 0, reason: 'review' };
      const seal = (services: unknown[], patch = {}, aud = 'gptdoc-visit-v2') =>
        new SignJWT({
          requestId,
          requestHash: out.requestHash,
          revision: 1,
          reference: 'receipt',
          stage: 'adjusted',
          paidCents: 3800,
          services,
          ...patch,
        })
          .setIssuer('sample')
          .setAudience(aud)
          .setProtectedHeader({ alg: 'EdDSA' })
          .setIssuedAt()
          .setExpirationTime('5m')
          .sign(keys.privateKey);
      const receive = (signed: string) => accountAction(actor, 'receipt', { ...target, signed });
      for (const lines of [[first], [last, first], [first, first], [first, { ...last, paidCents: 100 }]]) {
        await assert.rejects(receive(await seal(lines)), /signed response/);
      }
      await assert.rejects(receive(await seal([first, last], {}, 'gptdoc-visit-v1')), /signed response/);
      await assert.rejects(receive(await seal([first, last], { paidCents: 4000 })), /signed response/);
      await assert.rejects(receive(await seal([first, last], { stage: 'paid' })), /signed response/);
      const signed = await seal([first, last]);
      process.env.PARTNER_SYNTHETIC_GATEWAY = 'synthetic';
      globalThis.fetch = async (url, init) => {
        assert.equal(url, 'https://billing-sandbox.invalid');
        assert.equal(new Headers(init?.headers).get('Idempotency-Key'), requestId);
        assert.deepEqual(JSON.parse(String(init?.body)), out);
        return Response.json({ signed });
      };
      await accountAction(actor, 'send', target);
      const status = { ...target, confirmed: true, revision: 1 };
      let nextReceipt = signed;
      let lookups = 0;
      globalThis.fetch = async (url, init) => {
        lookups++;
        assert.equal(url, 'https://billing-sandbox.invalid/status');
        assert.equal(init?.redirect, 'error');
        assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic');
        assert.deepEqual(JSON.parse(String(init?.body)), {
          requestId,
          requestHash: out.requestHash,
          revision: 1,
        });
        return Response.json({ signed: nextReceipt });
      };
      const refresh = () => accountAction(actor, 'receipt-status', status);
      await assert.rejects(accountAction(actor, 'receipt-status', { ...status, revision: 2 }), /Refresh/);
      await assert.rejects(accountAction(actor, 'receipt-status', { ...status, confirmed: false }));
      assert.equal(lookups, 0);
      await refresh();
      assert.equal(lookups, 1);
      await receive(signed);
      const board = async () =>
        (await billingBoard(actor, { from: day, through: day })).billing!.items.find((r) => r.noteId === id)!;
      const mixed = await board();
      assert.equal(mixed.shortCents, 200);
      assert.equal(mixed.rejectedServices, 1);
      assert.deepEqual(mixed.firstReport, { channel: 'partner', status: 'rejected', paidCents: 3800 });
      const rejected = async () =>
        (await billingBoard(actor, { from: day, through: day })).billing!.denials.find(
          (d) => d.code === extra.code,
        );
      assert.deepEqual(await rejected(), { code: extra.code, total: 1, rejected: 1, reasons: [] });
      assert.equal(mixed.stage, 'adjusted');
      assert.ok((await preview(input)).issues.length);
      const h = (await accountAction(actor, 'history', target)) as { events: { service_lines: unknown[] }[] };
      assert.deepEqual(
        h.events.map((e) => e.service_lines),
        [[first, last]],
      );
      await writeFile(file, original);
      await assert.rejects(accountAction(actor, 'export', target), /destination/);
      await writeFile(file, JSON.stringify(config));
      nextReceipt = await seal([first, last], { revision: 2, requestId: randomUUID() });
      await assert.rejects(refresh(), /signed response/);
      assert.equal((await board()).paid, 3800);
      nextReceipt = await seal(
        [
          { ...first, status: 'paid', paidCents: 4000 },
          { ...last, status: 'paid', paidCents: 1000 },
        ],
        { revision: 2, stage: 'paid', paidCents: 5000 },
      );
      await refresh();
      await assert.rejects(refresh(), /Refresh/);
      assert.equal(lookups, 3);
      assert.equal((await board()).flag, 'closed');
      assert.equal((await board()).shortCents, 0);
      assert.equal(await rejected(), undefined);
      assert.deepEqual((await board()).firstReport, mixed.firstReport);
      assert.equal((await board()).paid, 5000);
    } finally {
      globalThis.fetch = beforeFetch;
      if (beforeToken === undefined) delete process.env.PARTNER_SYNTHETIC_GATEWAY;
      else process.env.PARTNER_SYNTHETIC_GATEWAY = beforeToken;
      await writeFile(file, original);
    }
  });

  it('reconciles the four synthetic partner exercises on real account histories', async () => {
    const { prepareExchange, syntheticClaim } = await import('../release/hype-exchange.js');
    const { BILLING_EXERCISES } = await import('../release/billing-pilot.js');
    const { accountAction } = await import('./visit-accounts.js');
    const { billingBoard } = await import('./visit-board.js');
    const test = prepareExchange('a'.repeat(40));
    const file = process.env.CLINIC_PARTNERS_FILE!;
    const original = await readFile(file, 'utf8');
    const config = JSON.parse(original);
    const contract = config[0].clinics[0];
    config[0].code = test.issuer;
    contract.account = syntheticClaim.account;
    contract.claimProtocol = syntheticClaim.protocol;
    contract.rules[0].codes = syntheticClaim.services.map(({ code }) => ({
      code,
      requirements: ['Test review'],
    }));
    try {
      await writeFile(file, JSON.stringify(config));
      for (const scenario of BILLING_EXERCISES) {
        const id = randomUUID();
        await db.withoutActor((tx) =>
          tx.query(
            "INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic Fixture','Service one and service two','approved',now(),$2)",
            [id, actor.userId, patient],
          ),
        );
        const input = {
          id,
          kind: 'claim',
          fields: { ...fields, ...syntheticClaim.services[0], additional: syntheticClaim.services.slice(1) },
        };
        const issued = new Map<string, string>();
        for (const event of test.receipts[scenario.id]) {
          const { requestId } = event;
          const target = { id: requestId };
          if (!issued.has(requestId)) {
            const preview = (await accountAction(actor, 'preview', input)) as {
              issues: string[];
              hash: string;
            };
            assert.deepEqual(preview.issues, []);
            await accountAction(actor, 'prepare', {
              ...input,
              requestId,
              hash: preview.hash,
              approved: true,
              evidence: ['Service one', 'service two'],
            });
            const out = (await accountAction(actor, 'export', target)) as (typeof test.requests)[number];
            const fixture = test.requests.find((r) => r.requestId === requestId)!;
            // The database uses its own synthetic Ontario chart and service date.
            // Always sign its freshly approved packet hash.
            assert.deepEqual(out.packet.services, fixture.packet.services);
            assert.equal(out.packet.corrects, fixture.packet.corrects);
            assert.equal(out.packet.priorReference, fixture.packet.priorReference);
            assert.equal(out.packet.protocol, fixture.packet.protocol);
            assert.equal(out.packet.amount, fixture.packet.amount);
            issued.set(requestId, out.requestHash);
          }
          const signed = await new SignJWT({
            ...event,
            requestHash: issued.get(requestId),
            ...(event.rejectedOn ? { rejectedOn: day } : {}),
          })
            .setProtectedHeader({ alg: 'EdDSA' })
            .setIssuer(test.issuer)
            .setAudience(test.audience)
            .setIssuedAt()
            .setExpirationTime('5m')
            .sign(keys.privateKey);
          const receive = () => accountAction(actor, 'receipt', { ...target, signed });
          if (event.reference === 'TEST-CONFLICT') {
            await assert.rejects(receive(), { status: 409 });
          } else {
            await receive();
            await receive();
          }
        }
        let decisions = 0;
        for (const requestId of issued.keys()) {
          const history = (await accountAction(actor, 'history', { id: requestId })) as { events: unknown[] };
          decisions += history.events.length;
        }
        const board = (await billingBoard(actor, { from: day, through: day })).billing!;
        const visits = board.items.filter((r) => r.noteId === id);
        assert.equal(visits.length, 1);
        assert.equal(visits[0]!.firstReport?.paidCents, scenario.first);
        assert.equal(visits[0]!.paid, scenario.current);
        assert.equal(decisions, scenario.decisions);
      }
    } finally {
      await writeFile(file, original);
    }
  });
});
