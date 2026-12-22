import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildMsaAck, buildOrm, parseHL7 } from '../interop/hl7.js';

describe('HL7 lab message codec', () => {
  it('parses an ORU and builds an MSA acknowledgement', () => {
    const raw = [
      'MSH|^~\\&|LAB_SYS|GENERAL_HOSPITAL|EHR_SYS|CLINIC|20260215120000||ORU^R01|MSG001|P|2.5',
      'PID|||12345^^^HOSP||DOE^JOHN||19850315|M',
      'OBR|1||ORD001|80053^COMPREHENSIVE METABOLIC PANEL|||20260214',
      'OBX|1|NM|2345-7^Glucose||95|mg/dL|74-106|N|||F',
    ].join('\n');
    const parsed = parseHL7(raw);
    assert.ok(parsed);
    assert.equal(parsed.msh.messageId, 'MSG001');
    assert.equal(parsed.pid.patientName, 'JOHN DOE');
    assert.equal(parsed.obx[0]?.testName, 'Glucose');
    const ack = buildMsaAck('MSG001', 'AA', 'Message accepted');
    assert.match(ack, /MSA\|AA\|MSG001/);
  });

  it('builds an ORM that names the patient and the test', () => {
    const orm = buildOrm({
      id: '11111111-1111-4111-8111-111111111111',
      controlId: 'ORMTEST1',
      patientId: '22222222-2222-4222-8222-222222222222',
      lastName: 'Doe',
      firstName: 'Jane',
      dateOfBirth: '1980-01-02',
      gender: 'female',
      testCode: '80053',
      testName: 'CMP',
      priority: 'stat',
    });
    assert.match(orm, /ORM\^O01\|ORMTEST1/);
    assert.match(orm, /Doe\^Jane/);
    assert.match(orm, /80053\^CMP/);
  });
});

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL);

describe('record integrity', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const physicianId = randomUUID();
  const otherPhysicianId = randomUUID();
  const patientId = randomUUID();
  const duplicateId = randomUUID();
  const actor = { userId: physicianId, email: 'integrity@test.local' };

  before(async () => {
    db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now()), ($3, $4, now())`,
        [physicianId, actor.email, otherPhysicianId, 'other-integrity@test.local'],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Record', 'Keep'), ($3, $2, 'Record', 'Dup')`,
        [patientId, physicianId, duplicateId],
      );
    });
  });

  after(async () => {
    await db.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.note_cosignatures WHERE attested_by = $1 OR physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.note_addenda WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.note_revisions WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.claim_payments WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.patient_payments WHERE patient_id = ANY($1::uuid[])`, [[patientId, duplicateId]]);
      await tx.query(`DELETE FROM public.claims WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.era_batches WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.prescriptions WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.clinical_alerts WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.cds_rule_fires WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.referrals WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.lab_results WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.lab_orders WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.interop_messages WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.command_idempotency WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.patient_merge_events WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, [[physicianId, otherPhysicianId]]);
    });
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });

  it('allows unfinished drafts but refuses a new signature with a standalone starter blank', async () => {
    const body = 'Examination performed: ***\nFindings observed: ***';
    const write = (sql:string, values:unknown[]) => db.withActor(actor,tx=>tx.query(sql,values));
    const insert = 'INSERT INTO public.patient_notes(physician_id,patient_id,patient_name,notes,status) VALUES($1,$2,\'Record Keep\',$3,$4) RETURNING id,signed_at';
    const refusesBlank = (e: {code?:string;constraint?:string}) => e.code==='23514' && e.constraint==='note_signature_unfilled_blank';
    await assert.rejects(write(insert,[physicianId,patientId,body,'approved']),refusesBlank);
    const {rows:[draft]}=await write(insert,[physicianId,patientId,body,'soap_pending']);
    assert.equal(draft.signed_at,null);
    await assert.rejects(write("UPDATE public.patient_notes SET status='approved' WHERE id=$1",[draft.id]),refusesBlank);
    const {rows:[signed]}=await write("UPDATE public.patient_notes SET notes=$2,status='approved' WHERE id=$1 RETURNING signed_at",[draft.id,'Reviewed: ***tenderness***, ***éruption***, ***診察***']);
    assert.ok(signed.signed_at);
  });

  it('signs an approved note and refuses later edits, deletes, and stale versions', async () => {
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ id: string; version: number; signed_at: string; content_hash: string }>(
        `INSERT INTO public.patient_notes (
           physician_id, patient_id, patient_name, chief_complaint, notes, status
         ) VALUES ($1, $2, 'Record Keep', 'Cough', 'Draft SOAP', 'soap_pending')
         RETURNING id, version, signed_at, content_hash`,
        [physicianId, patientId],
      ),
    );
    const note = rows[0];
    assert.ok(note);
    assert.equal(note.version, 1);
    assert.equal(note.signed_at, null);

    await db.withActor(actor, (tx) =>
      tx.query(`UPDATE public.patient_notes SET notes = 'Reviewed SOAP', status = 'approved' WHERE id = $1 AND version = $2`, [
        note.id,
        note.version,
      ]),
    );

    const { rows: signed } = await db.withActor(actor, (tx) =>
      tx.query<{ signed_at: string; signed_by: string; version: number; content_hash: string }>(
        `SELECT signed_at, signed_by, version, content_hash FROM public.patient_notes WHERE id = $1`,
        [note.id],
      ),
    );
    assert.ok(signed[0]?.signed_at);
    assert.equal(signed[0]?.signed_by, physicianId);
    assert.ok(signed[0]?.content_hash);

    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.patient_notes SET notes = 'rewritten' WHERE id = $1`, [note.id]),
      ),
      (error: { code?: string }) => error.code === '42501',
    );

    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(`DELETE FROM public.patient_notes WHERE id = $1`, [note.id]),
      ),
      (error: { code?: string }) => error.code === '42501',
    );

    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.patient_notes SET version = 1 WHERE id = $1`, [note.id]),
      ),
      (error: { code?: string }) => error.code === '40001',
    );

    const addendum = await db.withActor(actor, async (tx) => {
      const { rows: added } = await tx.query<{ row: { body: string } }>(
        `SELECT to_jsonb(f) AS row FROM public.add_note_addendum($1, $2, $3) AS f`,
        [note.id, 'Patient later reported no fever.', 'Late-arriving history'],
      );
      return added[0]?.row;
    });
    assert.equal(addendum?.body, 'Patient later reported no fever.');

    const { rows: history } = await db.withActor(actor, (tx) =>
      tx.query<{ action: string }>(
        `SELECT action FROM public.note_revisions WHERE note_id = $1 ORDER BY created_at`,
        [note.id],
      ),
    );
    assert.ok(history.some((row) => row.action === 'sign'));
    assert.ok(history.some((row) => row.action === 'addendum'));
  });

  it('does not call a signed note edited when its recording is removed', async () => {
    const recording = `${physicianId}/${randomUUID()}.wav`;
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.patient_notes (
           physician_id, patient_id, patient_name, chief_complaint, notes, status, audio_path, audio_duration_seconds
         ) VALUES ($1, $2, 'Record Keep', 'Cough', 'Signed text', 'approved', $3, 60) RETURNING id`,
        [physicianId, patientId, recording],
      ),
    );
    const id = rows[0]!.id;
    const state = () =>
      db.withoutActor(async (tx) => {
        const note = await tx.query<Record<string, unknown>>(
          `SELECT version, notes, status, signed_at, signed_by, content_hash, audio_path FROM public.patient_notes WHERE id = $1`,
          [id],
        );
        const revisions = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.note_revisions WHERE note_id = $1`, [id]);
        return { ...note.rows[0], revisions: revisions.rows[0]!.n } as Record<string, unknown>;
      });
    const signed = await state();

    // What the retention purge runs (cron/purge-encounter-audio.ts).
    await db.withoutActor((tx) =>
      tx.query(`UPDATE public.patient_notes SET audio_path = NULL, audio_duration_seconds = NULL WHERE id = $1`, [id]),
    );
    const purged = await state();
    assert.equal(purged.audio_path, null, 'the recording must go');
    assert.deepEqual({ ...purged, audio_path: recording }, signed, 'and nothing else about a signed note may move');

    // The text is no less protected for arriving together with the removal.
    await assert.rejects(
      db.withoutActor((tx) => tx.query(`UPDATE public.patient_notes SET notes = 'rewritten', audio_path = NULL WHERE id = $1`, [id])),
      (error: { code?: string }) => error.code === '42501',
    );
  });

  it('refuses patient deletion and archives instead, honouring legal hold', async () => {
    await assert.rejects(
      db.withActor(actor, (tx) => tx.query(`DELETE FROM public.patients WHERE id = $1`, [patientId])),
      (error: { code?: string }) => error.code === '42501',
    );

    const archived = await db.withActor(actor, async (tx) => {
      const { rows } = await tx.query<{ row: { archived: string[] } }>(
        `SELECT to_jsonb(f) AS row FROM public.archive_patients(ARRAY[$1]::uuid[], 'inactive', 'arch-1') AS f`,
        [patientId],
      );
      return rows[0]?.row;
    });
    assert.deepEqual(archived?.archived, [patientId]);

    const again = await db.withActor(actor, async (tx) => {
      const { rows } = await tx.query<{ row: { archived: string[] } }>(
        `SELECT to_jsonb(f) AS row FROM public.archive_patients(ARRAY[$1]::uuid[], 'inactive', 'arch-1') AS f`,
        [patientId],
      );
      return rows[0]?.row;
    });
    assert.deepEqual(again, archived);

    await db.withActor(actor, (tx) =>
      tx.query(`SELECT public.set_patient_legal_hold($1, true, '2030-01-01'::date)`, [patientId]),
    );
    await assert.rejects(
      db.withActor(actor, (tx) => tx.query(`SELECT public.reactivate_patient($1)`, [patientId])),
      (error: { code?: string }) => error.code === '42501',
    );

    await db.withActor(actor, (tx) =>
      tx.query(`SELECT public.set_patient_legal_hold($1, false, NULL)`, [patientId]),
    );
    await db.withActor(actor, (tx) => tx.query(`SELECT public.reactivate_patient($1)`, [patientId]));
  });

  it('merges duplicates in one transaction and is idempotent', async () => {
    await db.withActor(actor, (tx) =>
      tx.query(
        `INSERT INTO public.prescriptions (physician_id, patient_id, patient_name, medication_name, dosage, frequency)
         VALUES ($1, $2, 'Record Dup', 'Metformin', '500mg', 'BID')`,
        [physicianId, duplicateId],
      ),
    );

    const first = await db.withActor(actor, async (tx) => {
      const { rows } = await tx.query<{ row: { keep: string; archived: boolean } }>(
        `SELECT to_jsonb(f) AS row FROM public.merge_patients($1, $2, 'merge-1') AS f`,
        [patientId, duplicateId],
      );
      return rows[0]?.row;
    });
    assert.equal(first?.keep, patientId);
    assert.equal(first?.archived, true);

    const { rows: rx } = await db.withActor(actor, (tx) =>
      tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.prescriptions WHERE patient_id = $1`,
        [patientId],
      ),
    );
    assert.equal(Number(rx[0]?.n), 1);

    const { rows: dup } = await db.withActor(actor, (tx) =>
      tx.query<{ archived_at: string | null }>(`SELECT archived_at FROM public.patients WHERE id = $1`, [duplicateId]),
    );
    assert.ok(dup[0]?.archived_at);

    const second = await db.withActor(actor, async (tx) => {
      const { rows } = await tx.query<{ row: { keep: string } }>(
        `SELECT to_jsonb(f) AS row FROM public.merge_patients($1, $2, 'merge-1') AS f`,
        [patientId, duplicateId],
      );
      return rows[0]?.row;
    });
    assert.deepEqual(second, first);

    await db.withActor(actor, (tx) =>
      tx.query(`SELECT public.reactivate_patient($1)`, [patientId]),
    );
  });

  it('posts an ERA batch once for a given trace number', async () => {
    const { rows: claims } = await db.withActor(actor, (tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.claims (
           physician_id, patient_id, patient_name, service_date, total_billed, status
         ) VALUES ($1, $2, 'Record Keep', '2026-02-01', 100, 'submitted')
         RETURNING id`,
        [physicianId, patientId],
      ),
    );
    const claimId = claims[0]?.id;
    assert.ok(claimId);

    const payload = {
      file_name: 'era.835',
      payer_name: 'OHIP',
      trace_number: `TR${randomUUID().slice(0, 8)}`,
      payment_date: '2026-02-10',
      payment_amount: 80,
      claims_total: 1,
      claims_matched: 1,
      postings: [
        {
          claim_id: claimId,
          patient_id: patientId,
          paid_amount: 80,
          patient_responsibility: 20,
          status: 'paid',
          payment_type: 'insurance',
        },
      ],
    };

    const first = await db.withActor(actor, async (tx) => {
      const { rows } = await tx.query<{ row: { posted: number; idempotent: boolean } }>(
        `SELECT to_jsonb(f) AS row FROM public.post_era_batch($1::jsonb, $2) AS f`,
        [JSON.stringify(payload), payload.trace_number],
      );
      return rows[0]?.row;
    });
    assert.equal(first?.posted, 1);
    assert.equal(first?.idempotent, false);

    const second = await db.withActor(actor, async (tx) => {
      const { rows } = await tx.query<{ row: { posted: number } }>(
        `SELECT to_jsonb(f) AS row FROM public.post_era_batch($1::jsonb, $2) AS f`,
        [JSON.stringify(payload), payload.trace_number],
      );
      return rows[0]?.row;
    });
    assert.deepEqual(second, first);

    const { rows: payments } = await db.withActor(actor, (tx) =>
      tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.claim_payments WHERE claim_id = $1`,
        [claimId],
      ),
    );
    assert.equal(Number(payments[0]?.n), 1);
  });

  it('writes a prescription and its override evidence together', async () => {
    const key = `rx-${randomUUID()}`;
    const first = await db.withActor(actor, async (tx) => {
      const { rows } = await tx.query<{ row: { prescription_id: string } }>(
        `SELECT to_jsonb(f) AS row FROM public.create_prescription_with_override(
           $1::jsonb, $2::jsonb, $3::jsonb, $4
         ) AS f`,
        [
          JSON.stringify({
            patient_id: patientId,
            patient_name: 'Record Keep',
            medication_name: 'Amoxicillin',
            dosage: '500mg',
            frequency: 'TID',
            refills: '0',
            warnings: ['allergy'],
          }),
          JSON.stringify({
            title: 'Drug-Allergy Interaction Acknowledged',
            description: 'Penicillin allergy acknowledged',
          }),
          JSON.stringify([
            {
              rule_id: 'allergy-penicillin',
              rule_title: 'Penicillin allergy',
              severity: 'critical',
              status: 'overridden',
              dismissed_reason: 'Benefit outweighs risk',
              dismissed_by: physicianId,
              dismissed_at: new Date().toISOString(),
            },
          ]),
          key,
        ],
      );
      return rows[0]?.row;
    });
    assert.ok(first?.prescription_id);

    const second = await db.withActor(actor, async (tx) => {
      const { rows } = await tx.query<{ row: { prescription_id: string } }>(
        `SELECT to_jsonb(f) AS row FROM public.create_prescription_with_override(
           $1::jsonb, $2::jsonb, $3::jsonb, $4
         ) AS f`,
        [JSON.stringify({ patient_name: 'unused', medication_name: 'unused', dosage: 'x', frequency: 'x' }), null, null, key],
      );
      return rows[0]?.row;
    });
    assert.deepEqual(second, first);

    const { rows: alerts } = await db.withActor(actor, (tx) =>
      tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.clinical_alerts WHERE physician_id = $1 AND patient_id = $2`,
        [physicianId, patientId],
      ),
    );
    assert.equal(Number(alerts[0]?.n), 1);
  });

  it('closes a referral loop only after a report exists', async () => {
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.referrals (
           physician_id, patient_id, patient_name, specialist_name, specialty, reason, status
         ) VALUES ($1, $2, 'Record Keep', 'Dr. Spec', 'cardiology', 'chest pain', 'sent')
         RETURNING id`,
        [physicianId, patientId],
      ),
    );
    const referralId = rows[0]?.id;
    assert.ok(referralId);

    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(`SELECT public.acknowledge_referral_report($1, 'ack-1')`, [referralId]),
      ),
      (error: { code?: string }) => error.code === '22023',
    );

    await db.withActor(actor, (tx) =>
      tx.query(`UPDATE public.referrals SET report_received_at = now() WHERE id = $1`, [referralId]),
    );
    const closed = await db.withActor(actor, async (tx) => {
      const { rows: acked } = await tx.query<{ row: { status: string } }>(
        `SELECT to_jsonb(f) AS row FROM public.acknowledge_referral_report($1, 'ack-1') AS f`,
        [referralId],
      );
      return acked[0]?.row;
    });
    assert.equal(closed?.status, 'completed');
  });
});
