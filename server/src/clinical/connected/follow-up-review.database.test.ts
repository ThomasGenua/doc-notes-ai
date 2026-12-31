import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';

describe(
  'referral and measurement review in a restricted clinic',
  { skip: !process.env.DATABASE_ADMIN_URL },
  () => {
    const owner = { userId: uuid(), email: uuid() + '@example.invalid' },
      other = { userId: uuid(), email: uuid() + '@example.invalid' };
    const patientId = uuid(),
      second = uuid(),
      referralId = uuid(),
      user = owner.userId,
      note = uuid(),
      rx = uuid(),
      draft = uuid();
    let db: typeof import('../../db.js'), run: typeof import('./continuity.js').continuity;
    before(async () => {
      db = await import('../../db.js');
      run = (await import('./continuity.js')).continuity;
      await db.withoutActor(async (tx) => {
        for (const a of [owner, other])
          await tx.query('INSERT INTO public.users(id,email) VALUES($1,$2)', [a.userId, a.email]);
        await tx.query(
          "INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Test','Referral'),($3,$2,'Another','Chart')",
          [patientId, user, second],
        );
        await tx.query(
          `INSERT INTO public.referrals(id,physician_id,patient_id,patient_name,specialist_name,specialty,reason,urgency,status,created_at)
       VALUES ($1,$2,$3,'Test','Office','General','Private detail','urgent','pending',now()-interval '20 days')`,
          [referralId, user, patientId],
        );
        await tx.query(
          `INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by)
       VALUES ($1,$2,$3,'Test','Only the signed note','approved',now()-interval '10 days',$2)`,
          [note, user, patientId],
        );
        await tx.query(
          "INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name) VALUES($1,$2,$3,'Test')",
          [draft, user, patientId],
        );
        await tx.query(
          `INSERT INTO public.prescriptions(id,physician_id,patient_id,patient_name,medication_name,dosage,frequency,created_at)
       VALUES ($1,$2,$3,'Test','Example','5 mg','daily',now()-interval '10 days')`,
          [rx, user, patientId],
        );
      });
      await db.withActor(owner, async (tx) => {
        await tx.query(
          `INSERT INTO public.lab_results(physician_id,patient_id,patient_name,test_name,test_date,value,unit)
       SELECT $1,$2,'Test','Marker',public.clinic_today()+delta,n,unit FROM
       (VALUES(-41,100,'mg'),(-20,12,'mg'),(-11,10.1,'mg'),(-10,80,'mg'),(-5,4,'mg'),(-2,10.4,'mg'),
         (-1,100,'g'),(1,99,'mg'),(-12,1,NULL),(-1,7,NULL)) AS sample(delta,n,unit)`,
          [user, patientId],
        );
        await tx.query(
          `INSERT INTO public.lab_results(physician_id,patient_id,patient_name,test_name,test_date,value,unit)
       VALUES($1,$2,'Other','Marker',public.clinic_today()-1,555,'mg')`,
          [user, second],
        );
      });
    });
    after(async () => {
      try {
        if (db)
          await db.withoutActor(async (tx) => {
            await tx.query("SET LOCAL app.allow_destructive_purge='on'");
            await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1', [user]);
            await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [user]);
            await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[user, other.userId]]);
          });
      } finally {
        await db?.pool.end();
        if (db?.adminPool !== db?.pool) await db?.adminPool.end();
      }
    });
    type Page = {
      today: string;
      latest: string;
      total: number;
      overdue: number;
      items: {
        id: string;
        snapshot: string;
        stage: string;
        next: string | null;
        due: string;
        revision: number;
        history: unknown[];
      }[];
    };
    const queue = (body: object = {}, who = owner) => run(who, 'referral-queue', body) as Promise<Page>;
    const safety = (kind: string) => run(owner, 'safety-inbox', { kind, overdue: true }) as Promise<Page>;
    const call = (snapshot: string, next: string) => ({
      patientId,
      referralId,
      snapshot,
      next,
      outcome: 'waiting',
      confirmed: true,
    });
    it('finds an unsent referral without a scheduled date and keeps overdue checks visible across retries', async () => {
      const p = await queue({ filter: 'urgent' }),
        item = p.items[0]!;
      assert.equal(item.stage, 'send');
      assert.equal(p.overdue, 1);
      assert.doesNotMatch(JSON.stringify(p), /Private detail/);
      assert.equal((await queue({}, other)).total, 0);
      assert.equal((await safety('referral')).items[0]?.id, referralId);
      const payload = call(item.snapshot, p.latest);
      for (const input of [
        { next: '2000-01-01' },
        { next: '2100-01-01' },
        { patientId: second },
        { confirmed: false },
      ])
        await assert.rejects(run(owner, 'referral-check', { ...payload, ...input }));
      await assert.rejects(run(other, 'referral-check', payload));
      const saves = await Promise.allSettled([
        run(owner, 'referral-check', payload),
        run(owner, 'referral-check', payload),
      ]);
      assert.equal(saves.filter((s) => s.status === 'fulfilled').length, 1, JSON.stringify(saves));
      const check = (await queue({ filter: 'due' })).items[0]!;
      assert.equal(check.revision, 1);
      assert.equal(check.history.length, 1);
      assert.equal(check.due, item.due);
      assert.equal(check.next, p.latest);
      await assert.rejects(run(owner, 'referral-check', payload), { status: 409 });
      const seen = await db.withActor(other, (tx) =>
        tx.query('SELECT * FROM private.referral_checks WHERE referral_id=$1', [referralId]),
      );
      assert.equal(seen.rowCount, 0);
      assert.equal(
        (
          await db.adminPool.query(
            "SELECT count(*) FROM public.audit_logs WHERE physician_id=$1 AND table_name='referral_checks' AND action='update'",
            [user],
          )
        ).rows[0].count,
        '1',
      );
    });
    it('changes stage only on source evidence, invalidates prior reminders and preserves unread reports', async () => {
      const change = (sql: string) =>
        db.adminPool.query(
          'UPDATE public.referrals SET ' + sql + ',updated_at=clock_timestamp() WHERE id=$1',
          [referralId],
        );
      const p = await queue();
      await change("status='sent'");
      const sent = (await queue()).items[0]!;
      assert.equal(sent.stage, 'receipt');
      assert.equal(sent.next, null);
      await assert.rejects(run(owner, 'referral-check', call(p.items[0]!.snapshot, p.today)), {
        status: 409,
      });
      await run(owner, 'referral-check', call(sent.snapshot, p.today));
      assert.equal((await queue({ filter: 'due' })).items[0]!.due, p.today);
      await change('recipient_confirmed_at=now()');
      assert.equal((await queue()).items[0]?.stage, 'booking');
      await change('scheduled_date=public.clinic_today()-1');
      assert.equal((await queue()).items[0]?.stage, 'report');
      await change("report_received_at=now()-interval '4 days'");
      const report = (await queue({ filter: 'review' })).items[0]!;
      assert.equal(report.stage, 'review');
      assert.equal((await safety('report')).items[0]?.id, referralId);
      assert.equal((await safety('referral')).items.length, 0);
      await assert.rejects(run(owner, 'referral-check', call(report.snapshot, p.today)), { status: 409 });
      await change('acknowledged_at=now()');
      assert.equal((await queue()).total, 0);
    });
    const input = { patientId, sourceId: rx, kind: 'prescription', days: 30 };
    type Window = {
      partial: boolean;
      moreEvents: boolean;
      day: string;
      series: {
        unit: string | null;
        delta: string | null;
        points: { id: string; offset: number; tracked: boolean }[];
      }[];
      events: { id: string }[];
    };
    const read = (body: object = {}) =>
      run(owner, 'measurement-window', { ...input, ...body }) as Promise<Window>;
    it('compares exact units across a record date, excludes the index day from the delta and rejects ambiguous endpoints', async () => {
      const result = await read(),
        mg = result.series.find((s) => s.unit === 'mg')!;
      assert.equal(Number(mg.delta), 0.3);
      assert.ok(mg.points.every((p) => p.tracked === false));
      const { resultAction } = await import('./results.js');
      const selected = { patientId, sourceId: mg.points[0]!.id, kind: 'lab', fromReview: true };
      const source = (await resultAction(owner, 'source', selected)) as { hash: string };
      await resultAction(owner, 'start', {
        ...selected,
        id: uuid(),
        mutationId: uuid(),
        confirmed: true,
        version: 0,
        sourceHash: source.hash,
      });
      const tracked = (await read()).series.flatMap((s) => s.points).filter((p) => p.tracked);
      assert.deepEqual(
        tracked.map((p) => p.id),
        [selected.sourceId],
      );
      assert.deepEqual(
        mg.points.map((r) => r.offset),
        [-10, -1, 0, 5, 8],
      );
      assert.ok(result.series.filter((s) => s !== mg).every((s) => s.delta === null));
      assert.deepEqual(
        result.events.map((e) => e.id),
        [note],
      );
      assert.equal((await read({ sourceId: note, kind: 'note' })).day, result.day);
      await assert.rejects(read({ sourceId: draft, kind: 'note' }), { status: 404 });
      await assert.rejects(read({ patientId: second }), { status: 404 });
      await assert.rejects(run(other, 'measurement-window', input), { status: 404 });
      await assert.rejects(read({ days: 31 }), { status: 400 });
      await db.withActor(owner, (tx) =>
        tx.query(
          `INSERT INTO public.lab_results(physician_id,patient_id,patient_name,test_name,test_date,value,unit)
    VALUES($1,$2,'Test','Marker',public.clinic_today()-2,10.2,'mg')`,
          [user, patientId],
        ),
      );
      assert.equal((await read()).series.find((s) => s.unit === 'mg')!.delta, null);
    });
    it('reports truncated results and events without inferring a change from incomplete history', async () => {
      await db.withActor(owner, async (tx) => {
        await tx.query(
          `INSERT INTO public.lab_results(physician_id,patient_id,patient_name,test_name,test_date,value,unit)
           SELECT $1,$2,'Test','Other test',public.clinic_today()-15,n,'mg' FROM generate_series(1,401) n`,
          [user, patientId],
        );
        await tx.query(
          `INSERT INTO public.prescriptions(physician_id,patient_id,patient_name,medication_name,dosage,frequency)
           SELECT $1,$2,'Test','Example '||n,'5 mg','daily' FROM generate_series(1,51) n`,
          [user, patientId],
        );
      });
      const result = await read();
      assert.ok(result.partial && result.moreEvents);
      assert.equal(result.events.length, 50);
      assert.equal(result.series.flatMap((s) => s.points).length, 400);
      assert.ok(result.series.every((s) => s.delta === null));
    });
    it('drops a newly restricted chart from both workflows and rejects replay', async () => {
      await db.adminPool.query(
        'UPDATE public.referrals SET acknowledged_at=NULL,report_received_at=NULL WHERE id=$1',
        [referralId],
      );
      const p = await queue();
      await db.withActor(owner, (tx) =>
        tx.query(
          "INSERT INTO public.consent_directives(physician_id,patient_id,directive,scope,effective_on) VALUES($1,$2,'withhold_records','Synthetic',public.clinic_today())",
          [user, patientId],
        ),
      );
      assert.equal((await queue()).total, 0);
      assert.equal((await safety('referral')).items.length, 0);
      await assert.rejects(read(), { status: 404 });
      await assert.rejects(run(owner, 'referral-check', call(p.items[0]!.snapshot, p.today)));
    });
  },
);
