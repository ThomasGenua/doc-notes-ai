import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHmac } from 'node:crypto';
const actor = () => ({ userId: randomUUID(), email: randomUUID() + '@test.local' });
const owner = actor(),
  other = actor(),
  portal = actor();
const patientId = randomUUID(),
  practice = randomUUID(),
  noteId = randomUUID(),
  second = randomUUID();
describe('approved clinic operations', { skip: !process.env.DATABASE_URL }, () => {
  let db: typeof import('../../db.js'), post: typeof import('./postvisit.js');
  before(async () => {
    db = await import('../../db.js');
    post = await import('./postvisit.js');
    await db.withoutActor(async (tx) => {
      for (const who of [owner, other, portal])
        await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [
          who.userId,
          who.email,
        ]);
      await tx.query(
        "INSERT INTO public.practices(id,name,created_by,country,subdivision) VALUES($1,'Synthetic site',$2,'CA','ON')",
        [practice, owner.userId],
      );
      await tx.query(
        "INSERT INTO public.practice_members(practice_id,user_id,role) VALUES($1,$2,'owner'),($1,$3,'provider')",
        [practice, owner.userId, other.userId],
      );
      await tx.query(
        "INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$2,'Synthetic','Inbox','1980-01-02')",
        [patientId, owner.userId],
      );
      await tx.query(
        'INSERT INTO public.patient_portal_accounts(id,patient_id,email,is_active) VALUES($1,$2,$3,true)',
        [randomUUID(), patientId, portal.email],
      );
      for (const note of [noteId, second])
        await tx.query(
          "INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic','Fixture only','approved',now(),$2)",
          [note, owner.userId, patientId],
        );
    });
  });
  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query("SET LOCAL app.allow_destructive_purge='on'");
      await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1', [owner.userId]);
      await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [owner.userId]);
      await tx.query('DELETE FROM public.practices WHERE id=$1', [practice]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1)', [
        [owner.userId, other.userId, portal.userId],
      ]);
    });
    await db?.pool.end();
    if (db?.pool !== db?.adminPool) await db?.adminPool.end();
  });
  const prepare = async (note: string) => {
    const target = { patientId, noteId: note };
    const data = (await post.postvisitAction(owner, 'preview', target)) as { snapshot: string };
    return {
      ...target,
      snapshot: data.snapshot,
      delay: 1,
      wait: 3,
      questions: 'Please reply to the synthetic questionnaire.',
      confirmed: true,
    };
  };
  it('sends once, verifies recipients, escalates missing and concerning replies and isolates charts', async () => {
    const action = post.postvisitAction;
    await assert.rejects(action(other, 'preview', { patientId, noteId }));
    const input = await prepare(noteId);
    await assert.rejects(action(owner, 'approve', { ...input, confirmed: false }));
    await action(owner, 'approve', input);
    await assert.rejects(action(owner, 'approve', input));
    const due = async () =>
      db.adminPool.query(
        "UPDATE private.postvisit_checks SET scheduled_at=now()-interval '1 minute' WHERE patient_id=$1 AND state='pending'",
        [patientId],
      );
    await due();
    const job = () => post.sendDueChecks(async (user) => user === owner.userId);
    const results = await Promise.all([job(), job()]);
    assert.equal(
      results.reduce((s, r) => s + r.sent, 0),
      1,
    );
    const message = (
      await db.adminPool.query(
        "UPDATE private.postvisit_checks SET due_at=now()-interval '1 day' WHERE note_id=$1 RETURNING message_id",
        [noteId],
      )
    ).rows[0]?.message_id;
    assert.ok(message);
    const read = (who = owner) => db.withActor(who, (tx) => post.checkList(tx, who.userId));
    const waiting = (await read()).items[0]!;
    assert.equal(waiting.overdue, true);
    const { continuity } = await import('./continuity.js');
    const safety = () =>
      continuity(owner, 'safety-inbox', { kind: 'questionnaire' }) as Promise<{ items: unknown[] }>;
    assert.equal((await safety()).items.length, 1);
    assert.equal((await read(other)).items.length, 0);
    await db.withActor(portal, (tx) =>
      tx.query(
        "INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content,reply_to_message_id) VALUES($1,$2,$3,'patient','Reply','I feel worse',$4)",
        [randomUUID(), patientId, owner.userId, message],
      ),
    );
    await assert.rejects(
      action(owner, 'review', { id: waiting.id, snapshot: waiting.snapshot, confirmed: true }),
    );
    assert.equal((await safety()).items.length, 1);
    const item = (await read()).items[0]!;
    assert.equal(item.urgent, true);
    assert.equal(item.overdue, false);
    await action(owner, 'review', { id: item.id, snapshot: item.snapshot, confirmed: true });
    assert.equal((await read()).items.length, 0);
    await action(owner, 'approve', await prepare(second));
    await due();
    await db.adminPool.query(
      'UPDATE public.patient_portal_accounts SET is_active=false WHERE patient_id=$1',
      [patientId],
    );
    assert.equal((await job()).blocked, 1);
    assert.equal((await read()).items[0]?.state, 'blocked');
  });
  it('verifies signed receipts, rejects stale signatures and preserves bounces', async () => {
    const { validMailEvent, recordDelivery, contactHistory } = await import(
      '../../notifications/delivery.js'
    );
    const key = Buffer.from(randomUUID()),
      secret = 'whsec_' + key.toString('base64'),
      time = String(Math.floor(Date.now() / 1000)),
      raw = Buffer.from('{}');
    const sig =
      'v1,' +
      createHmac('sha256', key)
        .update('msg_123.' + time + '.{}')
        .digest('base64');
    assert.equal(validMailEvent(raw, 'msg_123', time, sig, secret), true);
    assert.equal(validMailEvent(raw, 'msg_123', time, sig, secret, Date.now() + 310000), false);
    assert.equal(validMailEvent(Buffer.from('[]'), 'msg_123', time, sig, secret), false);
    const ref = randomUUID();
    assert.equal(await recordDelivery('email', ref, 'failed'), false);
    await db.adminPool.query(
      'INSERT INTO private.visit_mail_reservations(event_key,physician_id,patient_id,provider_id) VALUES($1,$2,$3,$4)',
      [randomUUID(), owner.userId, patientId, ref],
    );
    for (const outcome of ['delayed', 'delivered', 'bounced', 'delivered'] as const)
      assert.ok(await recordDelivery('email', ref, outcome));
    assert.equal((await contactHistory(owner)).items[0]?.delivery, 'bounced');
    assert.equal((await contactHistory(other)).items.length, 0);
    await db.adminPool.query('DELETE FROM private.clinic_delivery WHERE provider_id=$1', [ref]);
  });
  it('scopes sites, partner reporting and recovery history', async () => {
    const { locationCapacity } = await import('./location-capacity.js');
    const { partnerPerformance } = await import('../../billing/partners.js');
    const { correctionOutcomes, modelCorrections } = await import('../../billing/correction-outcomes.js');
    const { invoiceLink } = await import('../../billing/visit-accounts.js');
    const sample = {
      note: 'a',
      code: 'X',
      reason: 'Y',
      fee: 1100,
      paid: 550,
      change: 'rate' as const,
      current: false,
    };
    const active = { ...sample, note: 'open', current: true, change: null, paid: null };
    const history = Array.from({ length: 5 }, (_, i) => ({ ...sample, note: 'x' + i }));
    assert.equal(modelCorrections([...history.slice(1), active]).size, 0);
    assert.equal(modelCorrections([...history, active]).get('open')?.estimate, 550);
    const url = 'https://buy.stripe.com/test_synthetic',
      config = JSON.stringify({ [practice]: { [noteId]: { url, cents: 111, revision: 2 } } });
    assert.equal(invoiceLink(practice, noteId, 2, 111, config), url);
    assert.equal(invoiceLink(practice, noteId, 3, 111, config), undefined);
    await db.withoutActor(async (tx) => {
      await tx.query("SET LOCAL app.clinic_time_zone='America/Toronto'");
      await tx.query(
        `INSERT INTO public.appointments(physician_id,patient_id,patient_name,appointment_type,scheduled_at,duration_minutes,status)
       SELECT $1,$2,'Fixture','follow-up',public.clinic_today()-n*7+make_interval(hours=>h),15,'scheduled'
       FROM generate_series(1,3) n CROSS JOIN generate_series(10,12) h`,
        [owner.userId, patientId],
      );
      await tx.query(
        "UPDATE public.appointments SET status='cancelled',last_event_reason='Synthetic change' WHERE patient_id=$1 AND extract(hour FROM scheduled_at)=12",
        [patientId],
      );
      const locations = await locationCapacity(tx, owner, practice);
      assert.equal(locations.rows[0]?.patterns[0]?.minutes, 135);
      assert.equal(locations.rows[0]?.cancellations_by_hour[0]?.cancelled, 3);
      assert.equal(locations.rows[0]?.clinicians, 1);
      assert.equal((await locationCapacity(tx, portal, practice)).rows.length, 0);
      const channel = {
        code: 'hype',
        name: 'Synthetic',
        managers: [],
        basisPoints: 0,
        clinics: [
          {
            practiceId: practice,
            approval: 'synthetic',
            account: 'demo',
            issuerKey: 'x'.repeat(32),
            billingStaff: [],
            rules: [],
            reportsApproved: true,
          },
        ],
      };
      const report = await partnerPerformance(tx, channel);
      assert.deepEqual(report.clinics[0]?.months, []);
      const day = (await tx.query('SELECT public.clinic_today()::text AS day')).rows[0]!.day;
      for (let i = 0; i < 6; i++) {
        const note = randomUUID(),
          prior = randomUUID();
        await tx.query(
          "INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic','Fixture only','approved',now(),$2)",
          [note, owner.userId, patientId],
        );
        const packet = {
          account: i === 5 ? 'unrelated' : 'demo',
          partner: 'hype',
          amount: 1000,
          day,
          model: 'fee',
        };
        for (const rejected of [true, false])
          await tx.query(
            `INSERT INTO private.visit_accounts(id,practice_id,physician_id,patient_id,note_id,kind,source_hash,record_hash,request_hash,packet,stage,revision,paid_cents)
        VALUES($1,$2,$3,$4,$5,'claim','sample','sample','sample',$6::jsonb,$7,1,$8)`,
            [
              rejected ? prior : randomUUID(),
              practice,
              owner.userId,
              patientId,
              note,
              JSON.stringify(rejected ? packet : { ...packet, corrects: prior }),
              rejected ? 'rejected' : 'paid',
              rejected ? 0 : 1000,
            ],
          );
      }
      const monthly = (await partnerPerformance(tx, channel)).clinics[0]!.months!;
      assert.equal(monthly[0]?.claims, 5);
      assert.equal(monthly[0]?.gain, '5000');
      assert.equal(monthly[0]?.corrected, 5);
      channel.clinics[0]!.reportsApproved = false;
      assert.equal((await partnerPerformance(tx, channel)).clinics[0]?.months, undefined);
      assert.equal((await correctionOutcomes(tx, owner.userId, practice, [noteId])).size, 0);
    });
  });
});
