import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * Merging a duplicate chart into the one to keep.
 *
 * merge_patients used to fail for every real duplicate. A chart that has been
 * used holds rows that database triggers will not let anyone re-point: a
 * vitals reading, a signed note, dictation, a form draft, a submitted OHIP
 * claim. "Vitals measurements are immutable" is the correct answer to a stray
 * UPDATE and the wrong one to a merge.
 *
 * So the merge sets a transaction-local flag naming exactly one pair of
 * charts, and each guarded trigger accepts a patient_id change under that flag
 * and nothing else. These tests assert both halves: the merge now works and
 * moves everything without touching a signed note's content, and the same
 * UPDATE is still refused whenever the flag is missing, names another pair,
 * or is accompanied by any other change.
 *
 * Requires a database, gated like the other integration tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL);

class Rollback extends Error {}
class Accepted extends Error {
  constructor() {
    super('the change was accepted');
  }
}

describe('patient merge', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const physician = randomUUID();
  const otherPhysician = randomUUID();
  const keep = randomUUID();
  const dup = randomUUID();
  const stranger = randomUUID(); // same physician, not part of the merge
  const foreign = randomUUID(); // another physician's patient
  const actor = { userId: physician, email: `merge-${physician}@test.local` };

  const visit = randomUUID(); // dup's completed visit, with notes filed on it
  const bookedVisit = randomUUID(); // dup's upcoming visit, nothing filed
  const vitalsReading = randomUUID();
  const vitalsCorrection = randomUUID();
  const signedNote = randomUUID(); // filed on `visit`, signed, has dictation
  const plainSignedNote = randomUUID(); // no visit
  const supplement = randomUUID();
  const formDraft = randomUUID();
  const claim = randomUUID();
  const referral = randomUUID();
  const carePlan = randomUUID();
  const recording = randomUUID();

  /** The slice of a database client these tests use; rows come back untyped. */
  interface Tx {
    query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>;
  }

  const admin = <T>(fn: (tx: Tx) => Promise<T>) => db.withoutActor(fn as never) as Promise<T>;

  /**
   * Runs `fn` on the admin pool and never commits it. Resolves nothing: if `fn`
   * succeeds the change was accepted, which is reported as a rejection so that
   * `assert.rejects(attempt(...), /why/)` fails loudly instead of leaving the
   * change behind for the next test to trip over.
   */
  const attempt = (fn: (tx: Tx) => Promise<unknown>) =>
    db.withoutActor(async (tx) => {
      await fn(tx as unknown as Tx);
      throw new Accepted();
    });

  /** Runs `fn` in a transaction on the admin pool and always rolls it back. */
  async function inRolledBackTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    let out!: T;
    await assert.rejects(
      db.withoutActor(async (tx) => {
        out = await fn(tx as unknown as Tx);
        throw new Rollback();
      }),
      Rollback,
    );
    return out;
  }

  const setFlag = (tx: Tx, from: string, to: string) =>
    tx.query(`SELECT set_config('app.merging_patients', $1, true)`, [`${from}>${to}`]);

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');

    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now()), ($3, $4, now())`,
        [physician, actor.email, otherPhysician, `merge-other-${otherPhysician}@test.local`],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name, date_of_birth)
         VALUES ($1, $5, 'Ada', 'Okoye', '1980-02-03'),
                ($2, $5, 'Ada', 'Okoye', '1980-02-03'),
                ($3, $5, 'Ben', 'Larsson', '1975-01-01'),
                ($4, $6, 'Cara', 'Foreign', '1990-01-01')`,
        [keep, dup, stranger, foreign, physician, otherPhysician],
      );

      // A visit that ran: scheduled -> checked-in -> completed.
      await tx.query(
        `INSERT INTO public.appointments (id, physician_id, patient_id, patient_name, scheduled_at, duration_minutes, status)
         VALUES ($1, $2, $3, 'Ada Okoye', now() - interval '3 days', 30, 'scheduled')`,
        [visit, physician, dup],
      );
      await tx.query(`UPDATE public.appointments SET status = 'checked-in' WHERE id = $1`, [visit]);
      await tx.query(`UPDATE public.appointments SET status = 'completed' WHERE id = $1`, [visit]);
      await tx.query(
        `INSERT INTO public.appointments (id, physician_id, patient_id, patient_name, scheduled_at, duration_minutes, status)
         VALUES ($1, $2, $3, 'Ada Okoye', now() + interval '10 days', 30, 'scheduled')`,
        [bookedVisit, physician, dup],
      );

      await tx.query(
        `INSERT INTO public.vitals (id, physician_id, patient_id, patient_name, heart_rate)
         VALUES ($1, $2, $3, 'Ada Okoye', 72)`,
        [vitalsReading, physician, dup],
      );
      await tx.query(
        `INSERT INTO public.vitals (id, physician_id, patient_id, patient_name, heart_rate, supersedes_id, correction_reason)
         VALUES ($1, $2, $3, 'Ada Okoye', 78, $4, 'Cuff slipped')`,
        [vitalsCorrection, physician, dup, vitalsReading],
      );

      // A draft note on the visit, dictated onto while it was a draft, then signed.
      await tx.query(
        `INSERT INTO public.patient_notes (id, physician_id, patient_id, appointment_id, patient_name, chief_complaint, notes, status)
         VALUES ($1, $2, $3, $4, 'Ada Okoye', 'Cough', 'Cough for a week. Lungs clear.', 'soap_pending')`,
        [signedNote, physician, dup, visit],
      );
      await tx.query(
        `INSERT INTO public.note_supplements (id, note_id, patient_id, physician_id, body, kind)
         VALUES ($1, $2, $3, $4, 'Also mentions night sweats.', 'finding')`,
        [supplement, signedNote, dup, physician],
      );
      await tx.query(`UPDATE public.patient_notes SET status = 'approved' WHERE id = $1`, [signedNote]);
      await tx.query(
        `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, chief_complaint, notes, status)
         VALUES ($1, $2, $3, 'Ada Okoye', 'Rash', 'Rash on forearm.', 'approved')`,
        [plainSignedNote, physician, dup],
      );

      await tx.query(
        `INSERT INTO public.form_drafts (id, patient_id, physician_id, template_name, template_version, template_snapshot)
         VALUES ($1, $2, $3, 'Fictional Form', 1, '{"fields":[]}'::jsonb)`,
        [formDraft, dup, physician],
      );

      await tx.query(
        `INSERT INTO public.ohip_claims (id, physician_id, patient_id, note_id, health_number, patient_dob)
         VALUES ($1, $2, $3, $4, '1234567890', '1980-02-03')`,
        [claim, physician, dup, signedNote],
      );
      for (const status of ['ready', 'batched', 'submitted']) {
        await tx.query(`UPDATE public.ohip_claims SET status = $2 WHERE id = $1`, [claim, status]);
      }

      await tx.query(
        `INSERT INTO public.encounter_recordings (id, physician_id, patient_id, appointment_id) VALUES ($1, $2, $3, $4)`,
        [recording, physician, dup, visit],
      );
      await tx.query(
        `INSERT INTO public.referrals (id, physician_id, patient_id, patient_name, specialist_name, specialty, reason)
         VALUES ($1, $2, $3, 'Ada Okoye', 'Dr. Who', 'Cardiology', 'Palpitations')`,
        [referral, physician, dup],
      );
      await tx.query(
        `INSERT INTO public.care_plans (id, physician_id, patient_id, patient_name, title)
         VALUES ($1, $2, $3, 'Ada Okoye', 'Asthma plan')`,
        [carePlan, physician, dup],
      );
      await tx.query(
        `INSERT INTO public.prescriptions (physician_id, patient_id, patient_name, medication_name, dosage, frequency)
         VALUES ($1, $2, 'Ada Okoye', 'Metformin', '500mg', 'BID')`,
        [physician, dup],
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      for (const sql of [
        `DELETE FROM public.note_supplements WHERE physician_id = $1`,
        `DELETE FROM public.form_drafts WHERE physician_id = $1`,
        `DELETE FROM public.ohip_claims WHERE physician_id = $1`,
        `DELETE FROM public.vitals WHERE physician_id = $1 AND supersedes_id IS NOT NULL`,
        `DELETE FROM public.vitals WHERE physician_id = $1`,
        `DELETE FROM public.encounter_recordings WHERE physician_id = $1`,
        `DELETE FROM public.referrals WHERE physician_id = $1`,
        `DELETE FROM public.care_plans WHERE physician_id = $1`,
        `DELETE FROM public.prescriptions WHERE physician_id = $1`,
        `DELETE FROM public.emr_handoff_events WHERE physician_id = $1`,
        `DELETE FROM public.emr_handoffs WHERE physician_id = $1`,
        `DELETE FROM public.note_revisions WHERE physician_id = $1`,
        `DELETE FROM public.patient_notes WHERE physician_id = $1`,
        `DELETE FROM public.appointments WHERE physician_id = $1`,
        `DELETE FROM public.patient_merge_events WHERE physician_id = $1`,
        `DELETE FROM public.command_idempotency WHERE physician_id = $1`,
        `DELETE FROM public.patients WHERE physician_id = ANY($1::uuid[])`,
      ]) {
        await tx.query(sql, sql.includes('::uuid[]') ? [[physician, otherPhysician]] : [physician]);
      }
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, [[physician, otherPhysician]]);
    });
    await db?.pool.end();
    if (db && db.adminPool !== db.pool) await db.adminPool.end();
  });

  const mergeAs = (idempotencyKey: string, from = dup, into = keep) =>
    db.withActor(actor, (tx) =>
      tx.query(`SELECT to_jsonb(f) AS row FROM public.merge_patients($1, $2, $3) AS f`, [into, from, idempotencyKey]),
    );

  // -- the protections that must survive ------------------------------------

  describe('outside a merge, the protections hold', () => {
    it('refuses moving a vitals reading to another chart', async () => {
      await assert.rejects(
        attempt((tx) => tx.query(`UPDATE public.vitals SET patient_id = $1 WHERE id = $2`, [keep, vitalsReading])),
        /vitals measurements are immutable/,
      );
    });

    it('refuses moving a signed note to another chart', async () => {
      await assert.rejects(
        attempt((tx) => tx.query(`UPDATE public.patient_notes SET patient_id = $1 WHERE id = $2`, [keep, plainSignedNote])),
        (err: { code?: string; message: string }) => err.code === '42501' && /signed notes cannot be changed/.test(err.message),
      );
    });

    it('refuses moving dictation, a form draft and a submitted claim', async () => {
      await assert.rejects(
        attempt((tx) => tx.query(`UPDATE public.note_supplements SET patient_id = $1 WHERE id = $2`, [keep, supplement])),
        // Its own identity check (against the note) speaks first; either way it is refused.
        /encounter_identity|dictated/,
      );
      await assert.rejects(
        attempt((tx) => tx.query(`UPDATE public.form_drafts SET patient_id = $1 WHERE id = $2`, [keep, formDraft])),
        /cannot be moved to another patient/,
      );
      await assert.rejects(
        attempt((tx) => tx.query(`UPDATE public.ohip_claims SET patient_id = $1 WHERE id = $2`, [keep, claim])),
        /cannot be edited/,
      );
    });

    it('refuses re-pointing a visit that has started, or has notes filed on it', async () => {
      await assert.rejects(
        attempt((tx) => tx.query(`UPDATE public.appointments SET patient_id = $1 WHERE id = $2`, [stranger, visit])),
        (err: { code?: string }) => err.code === '55000',
      );
    });

    it('refuses re-pointing an upcoming visit once a note is filed on it, but not before', async () => {
      await inRolledBackTx(async (tx) => {
        // Nothing filed and not checked in: an ordinary correction of who it is for.
        await tx.query(`UPDATE public.appointments SET patient_id = $1 WHERE id = $2`, [stranger, bookedVisit]);
      });

      await assert.rejects(
        attempt(async (tx) => {
          await tx.query(
            `INSERT INTO public.patient_notes (physician_id, patient_id, appointment_id, patient_name, status)
             VALUES ($1, $2, $3, 'Ada Okoye', 'draft')`,
            [physician, dup, bookedVisit],
          );
          await tx.query(`UPDATE public.appointments SET patient_id = $1 WHERE id = $2`, [stranger, bookedVisit]);
        }),
        (err: { code?: string }) => err.code === '55000',
      );
    });
  });

  describe('the merge flag is narrow', () => {
    it('lets exactly the named pair move a vitals reading, and nothing else in the same UPDATE', async () => {
      await inRolledBackTx(async (tx) => {
        await setFlag(tx, dup, keep);
        const moved = await tx.query(`UPDATE public.vitals SET patient_id = $1 WHERE id = $2`, [keep, vitalsReading]);
        assert.equal(moved.rowCount, 1);
      });

      // A measurement changed in the same statement.
      await assert.rejects(
        attempt(async (tx) => {
          await setFlag(tx, dup, keep);
          await tx.query(`UPDATE public.vitals SET patient_id = $1, heart_rate = 99 WHERE id = $2`, [keep, vitalsReading]);
        }),
        /vitals measurements are immutable/,
      );
      // A note text changed alongside patient_id.
      await assert.rejects(
        attempt(async (tx) => {
          await setFlag(tx, dup, keep);
          await tx.query(`UPDATE public.vitals SET patient_id = $1, notes = 'edited' WHERE id = $2`, [keep, vitalsReading]);
        }),
        /vitals measurements are immutable/,
      );
      // The measurement alone, without moving the chart, is still refused with the flag set.
      await assert.rejects(
        attempt(async (tx) => {
          await setFlag(tx, dup, keep);
          await tx.query(`UPDATE public.vitals SET heart_rate = 99 WHERE id = $1`, [vitalsReading]);
        }),
        /vitals measurements are immutable/,
      );
    });

    it('refuses the reversed pair, a third chart, and another physician’s chart', async () => {
      for (const [flag, target] of [
        [[keep, dup], keep], // reversed flag, moving to keep
        [[dup, keep], stranger], // right flag, wrong destination
        [[dup, foreign], foreign], // other physician's chart
        [[foreign, keep], keep], // flag names a chart that is not the one moving
      ] as const) {
        await assert.rejects(
          attempt(async (tx) => {
            await setFlag(tx, flag[0], flag[1]);
            await tx.query(`UPDATE public.vitals SET patient_id = $1 WHERE id = $2`, [target, vitalsReading]);
          }),
          /vitals measurements are immutable/,
          `flag ${flag.join('>')} let a reading move to ${target}`,
        );
      }
    });

    it('keeps a signed note frozen: only patient_id may change', async () => {
      await inRolledBackTx(async (tx) => {
        await setFlag(tx, dup, keep);
        const before = (await tx.query(`SELECT * FROM public.patient_notes WHERE id = $1`, [plainSignedNote])).rows[0]!;
        await tx.query(`UPDATE public.patient_notes SET patient_id = $1 WHERE id = $2`, [keep, plainSignedNote]);
        const after = (await tx.query(`SELECT * FROM public.patient_notes WHERE id = $1`, [plainSignedNote])).rows[0]!;
        assert.equal(after.patient_id, keep);
        for (const column of ['notes', 'chief_complaint', 'patient_name', 'status', 'signed_at', 'signed_by', 'content_hash']) {
          assert.deepEqual(after[column], before[column], `${column} changed`);
        }
      });

      for (const change of [`notes = 'rewritten'`, `chief_complaint = 'Other'`, `status = 'draft'`, `signed_at = now()`, `patient_name = 'Someone Else'`]) {
        await assert.rejects(
          attempt(async (tx) => {
            await setFlag(tx, dup, keep);
            await tx.query(`UPDATE public.patient_notes SET patient_id = $1, ${change} WHERE id = $2`, [keep, plainSignedNote]);
          }),
          (err: { code?: string }) => err.code === '42501',
          `signed note accepted a merge move together with ${change}`,
        );
      }
      // Wrong pair.
      await assert.rejects(
        attempt(async (tx) => {
          await setFlag(tx, dup, keep);
          await tx.query(`UPDATE public.patient_notes SET patient_id = $1 WHERE id = $2`, [stranger, plainSignedNote]);
        }),
        (err: { code?: string }) => err.code === '42501',
      );
    });

    it('applies to dictation, form drafts and submitted claims only for patient_id', async () => {
      await inRolledBackTx(async (tx) => {
        await setFlag(tx, dup, keep);
        // Notes first, as the merge does: dictation checks its note.
        await tx.query(`UPDATE public.appointments SET patient_id = $1 WHERE id = $2`, [keep, visit]);
        await tx.query(`UPDATE public.patient_notes SET patient_id = $1 WHERE id = $2`, [keep, signedNote]);
        assert.equal((await tx.query(`UPDATE public.note_supplements SET patient_id = $1 WHERE id = $2`, [keep, supplement])).rowCount, 1);
        assert.equal((await tx.query(`UPDATE public.form_drafts SET patient_id = $1 WHERE id = $2`, [keep, formDraft])).rowCount, 1);
        assert.equal((await tx.query(`UPDATE public.ohip_claims SET patient_id = $1 WHERE id = $2`, [keep, claim])).rowCount, 1);
      });

      await assert.rejects(
        attempt(async (tx) => {
          await setFlag(tx, dup, keep);
          await tx.query(`UPDATE public.form_drafts SET patient_id = $1, answers = '{"a":1}'::jsonb WHERE id = $2`, [keep, formDraft]);
        }),
        /cannot be moved to another patient/,
      );
      await assert.rejects(
        attempt(async (tx) => {
          await setFlag(tx, dup, keep);
          await tx.query(`UPDATE public.ohip_claims SET patient_id = $1, health_number = '9999999999' WHERE id = $2`, [keep, claim]);
        }),
        /cannot be edited/,
      );
      await assert.rejects(
        attempt(async (tx) => {
          await setFlag(tx, dup, keep);
          await tx.query(`UPDATE public.appointments SET patient_id = $1 WHERE id = $2`, [keep, visit]);
          await tx.query(`UPDATE public.patient_notes SET patient_id = $1 WHERE id = $2`, [keep, signedNote]);
          await tx.query(`UPDATE public.note_supplements SET patient_id = $1, body = 'changed' WHERE id = $2`, [keep, supplement]);
        }),
        /dictated/,
      );
      // No flag at all, same statement: refused.
      await assert.rejects(
        attempt((tx) => tx.query(`UPDATE public.ohip_claims SET patient_id = $1 WHERE id = $2`, [keep, claim])),
        /cannot be edited/,
      );
    });

    it('is not honoured for an actor who does not own the charts', async () => {
      const ask = (who: { userId: string; email: string }) =>
        db.withActor(who, async (tx) => {
          await setFlag(tx, dup, keep);
          const { rows } = await tx.query<{ ok: boolean }>(`SELECT public.patient_merge_reparenting($1, $2) AS ok`, [dup, keep]);
          return rows[0]!.ok;
        });
      assert.equal(await ask(actor), true);
      assert.equal(await ask({ userId: otherPhysician, email: 'x@test.local' }), false);
    });
  });

  describe('reassign_patient_foreign_keys guards', () => {
    it('refuses merging a chart into itself', async () => {
      await assert.rejects(
        db.withActor(actor, (tx) => tx.query(`SELECT public.reassign_patient_foreign_keys($1, $1)`, [keep])),
        (err: { code?: string }) => err.code === '22023',
      );
      await assert.rejects(mergeAs('self-merge', keep, keep), (err: { code?: string }) => err.code === '22023');
    });

    it('refuses a chart on legal hold, even when reassign is called directly', async () => {
      await admin((tx) => tx.query(`UPDATE public.patients SET legal_hold = true WHERE id = $1`, [stranger]));
      try {
        await assert.rejects(
          db.withActor(actor, (tx) => tx.query(`SELECT public.reassign_patient_foreign_keys($1, $2)`, [keep, stranger])),
          (err: { code?: string }) => err.code === '42501',
        );
        await assert.rejects(mergeAs('held', stranger, keep), (err: { code?: string }) => err.code === '42501');
      } finally {
        await admin((tx) => tx.query(`UPDATE public.patients SET legal_hold = false WHERE id = $1`, [stranger]));
      }
    });

    it('refuses another physician’s chart', async () => {
      await assert.rejects(mergeAs('foreign', foreign, keep), (err: { code?: string }) => err.code === '42501');
    });
  });

  describe('merging a duplicate that has been used', () => {
    it('moves everything to the chart being kept, leaving a signed note unchanged', async () => {
      const snapshot = async () =>
        (await admin((tx) => tx.query(`SELECT id, notes, chief_complaint, patient_name, status, signed_at, signed_by, content_hash FROM public.patient_notes WHERE id = ANY($1::uuid[]) ORDER BY id`, [[signedNote, plainSignedNote]]))).rows;
      const before = await snapshot();
      const supplementBefore = (await admin((tx) => tx.query(`SELECT body, kind FROM public.note_supplements WHERE id = $1`, [supplement]))).rows[0];

      // In one transaction, so the flag can be inspected before it commits.
      const flagAfter = await db.withActor(actor, async (tx) => {
        const { rows } = await tx.query<{ row: { keep: string; moved: number; archived: boolean } }>(
          `SELECT to_jsonb(f) AS row FROM public.merge_patients($1, $2, 'merge-used-chart') AS f`,
          [keep, dup],
        );
        assert.equal(rows[0]!.row.keep, keep);
        assert.equal(rows[0]!.row.archived, true);
        assert.ok(rows[0]!.row.moved >= 10, `expected many rows moved, got ${rows[0]!.row.moved}`);
        const { rows: flag } = await tx.query<{ v: string | null }>(`SELECT current_setting('app.merging_patients', true) AS v`);
        return flag[0]!.v;
      });
      assert.ok(!flagAfter, `the merge flag was left set: ${flagAfter}`);

      const owners = async (table: string, id: string) =>
        (await admin((tx) => tx.query(`SELECT patient_id FROM public.${table} WHERE id = $1`, [id]))).rows[0]?.patient_id;
      assert.equal(await owners('appointments', visit), keep);
      assert.equal(await owners('appointments', bookedVisit), keep);
      assert.equal(await owners('vitals', vitalsReading), keep);
      assert.equal(await owners('vitals', vitalsCorrection), keep);
      assert.equal(await owners('patient_notes', signedNote), keep);
      assert.equal(await owners('patient_notes', plainSignedNote), keep);
      assert.equal(await owners('note_supplements', supplement), keep);
      assert.equal(await owners('form_drafts', formDraft), keep);
      assert.equal(await owners('ohip_claims', claim), keep);
      assert.equal(await owners('encounter_recordings', recording), keep);
      assert.equal(await owners('referrals', referral), keep);
      assert.equal(await owners('care_plans', carePlan), keep);
      const { rows: rx } = await admin((tx) => tx.query(`SELECT count(*)::int AS n FROM public.prescriptions WHERE patient_id = $1`, [keep]));
      assert.equal(rx[0]!.n, 1);

      // Nothing still names the duplicate.
      const { rows: left } = await admin((tx) =>
        tx.query(
          `SELECT (SELECT count(*) FROM public.vitals WHERE patient_id = $1)
                + (SELECT count(*) FROM public.patient_notes WHERE patient_id = $1)
                + (SELECT count(*) FROM public.appointments WHERE patient_id = $1) AS n`,
          [dup],
        ),
      );
      assert.equal(Number(left[0]!.n), 0);

      // The signed notes read exactly as they were signed.
      const after = await snapshot();
      assert.deepEqual(after, before);
      const supplementAfter = (await admin((tx) => tx.query(`SELECT body, kind FROM public.note_supplements WHERE id = $1`, [supplement]))).rows[0];
      assert.deepEqual(supplementAfter, supplementBefore);

      // The vitals measurements are what they were; the correction still points at the original.
      const { rows: vit } = await admin((tx) => tx.query(`SELECT id, heart_rate, supersedes_id FROM public.vitals WHERE physician_id = $1 ORDER BY heart_rate`, [physician]));
      assert.deepEqual(vit.map((v) => [v.heart_rate, v.supersedes_id]), [[72, null], [78, vitalsReading]]);

      // The claim is still submitted and unedited.
      const { rows: c } = await admin((tx) => tx.query(`SELECT status, health_number FROM public.ohip_claims WHERE id = $1`, [claim]));
      assert.deepEqual(c[0], { status: 'submitted', health_number: '1234567890' });
    });

    it('archives the duplicate and is idempotent', async () => {
      const { rows } = await admin((tx) => tx.query(`SELECT archived_at, archive_reason FROM public.patients WHERE id = $1`, [dup]));
      assert.ok(rows[0]!.archived_at);
      assert.match(String(rows[0]!.archive_reason), new RegExp(`merged into ${keep}`));
      const again = await mergeAs('merge-used-chart');
      assert.equal((again.rows[0] as { row: { keep: string } }).row.keep, keep);
    });

    it('goes back to refusing the same moves afterwards', async () => {
      // The flag is gone: with the charts now merged, re-pointing is refused again.
      await assert.rejects(
        attempt((tx) => tx.query(`UPDATE public.vitals SET patient_id = $1 WHERE id = $2`, [dup, vitalsReading])),
        /vitals measurements are immutable/,
      );
      await assert.rejects(
        attempt((tx) => tx.query(`UPDATE public.patient_notes SET patient_id = $1 WHERE id = $2`, [dup, plainSignedNote])),
        (err: { code?: string }) => err.code === '42501',
      );
      await assert.rejects(
        attempt((tx) => tx.query(`UPDATE public.appointments SET patient_id = $1 WHERE id = $2`, [dup, visit])),
        (err: { code?: string }) => err.code === '55000',
      );
    });
  });
});
