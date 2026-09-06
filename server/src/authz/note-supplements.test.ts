import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * Post-visit dictation, guarded where every path goes.
 *
 * Three rules the UI also enforces and therefore cannot be trusted with: a
 * supplement belongs to its note's patient, a signed note takes an addendum
 * rather than dictation, and what was dictated does not change afterwards.
 * Each is refused in the database, because a hidden button is not a control
 * and a stale prop or a second tab is enough to defeat one.
 *
 * Requires a database, gated like the other database tests.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('note supplements', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const physician = randomUUID();
  const ada = randomUUID();
  const ben = randomUUID();
  const adasNote = randomUUID();
  const signedNote = randomUUID();

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`,
        [physician, `supplement-${physician}@test.local`],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $3, 'Ada', 'Okoye'), ($2, $3, 'Ben', 'Larsson')`,
        [ada, ben, physician],
      );
      await tx.query(
        `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, notes, status)
         VALUES ($1, $2, $3, 'Ada Okoye', 'Objective:\nChest clear.', 'draft')`,
        [adasNote, physician, ada],
      );
      await tx.query(
        `INSERT INTO public.patient_notes
           (id, physician_id, patient_id, patient_name, notes, status, signed_at, signed_by)
         VALUES ($1, $2, $3, 'Ada Okoye', 'Signed text.', 'approved', now(), $2)`,
        [signedNote, physician, ada],
      );
    });
  });

  after(async () => {
    if (!db) return;
    await db.withoutActor(async (tx) => {
      await tx.query(`SET LOCAL app.allow_destructive_purge = 'on'`);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.users WHERE id = $1`, [physician]);
    });
    await db.pool.end();
  });

  const insert = (over: Record<string, unknown> = {}) =>
    db.withoutActor(async (tx) => {
      const row = {
        note_id: adasNote,
        patient_id: ada,
        physician_id: physician,
        body: 'Chest clear, no added sounds.',
        kind: 'finding',
        target_section: 'Objective',
        ...over,
      };
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO public.note_supplements
           (note_id, patient_id, physician_id, body, kind, target_section)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [row.note_id, row.patient_id, row.physician_id, row.body, row.kind, row.target_section],
      );
      return rows[0]!.id;
    });

  it('accepts dictation onto a draft note for the right patient', async () => {
    const id = await insert();
    assert.ok(id);
  });

  it('refuses dictation filed against another patient', async () => {
    // The wrong-patient case: captured with one chart open, written against a
    // note belonging to somebody else. Nothing in the client can be relied on
    // to prevent it.
    await assert.rejects(
      () => insert({ patient_id: ben }),
      /encounter_identity: this dictation is for patient .* but the note belongs to patient/,
    );
  });

  it('refuses dictation onto a signed note', async () => {
    // Signed notes take addenda. add_note_addendum already refuses anything
    // but a signed note; this is the same rule from the other side.
    await assert.rejects(
      () => insert({ note_id: signedNote }),
      /this note is signed; add an addendum instead/,
    );
  });

  it('refuses a kind the client invented', async () => {
    await assert.rejects(() => insert({ kind: 'suggestion' }), /note_supplements_kind_known/);
  });

  it('refuses an empty dictation', async () => {
    await assert.rejects(() => insert({ body: '   ' }), /note_supplements_body_present/);
  });

  it('lets applied_at be stamped when the clinician accepts', async () => {
    const id = await insert();
    await db.withoutActor(async (tx) => {
      await tx.query(`UPDATE public.note_supplements SET applied_at = now() WHERE id = $1`, [id]);
    });
    const applied = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ applied_at: Date | null }>(
        `SELECT applied_at FROM public.note_supplements WHERE id = $1`,
        [id],
      );
      return rows[0]!.applied_at;
    });
    assert.ok(applied);
  });

  it('refuses to rewrite what was dictated', async () => {
    // The stored supplement is a source the note was built from and checked
    // against. Editing it afterwards would make the source disagree with the
    // note without either of them changing visibly.
    const id = await insert();
    await assert.rejects(
      () =>
        db.withoutActor(async (tx) => {
          await tx.query(`UPDATE public.note_supplements SET body = 'something else' WHERE id = $1`, [
            id,
          ]);
        }),
      /only applied_at may change/,
    );
  });

  it('refuses to reclassify a supplement after the fact', async () => {
    // kind decides whether this is ever cited as evidence. Flipping it later
    // would retroactively turn an instruction into a source.
    const id = await insert();
    await assert.rejects(
      () =>
        db.withoutActor(async (tx) => {
          await tx.query(`UPDATE public.note_supplements SET kind = 'instruction' WHERE id = $1`, [
            id,
          ]);
        }),
      /only applied_at may change/,
    );
  });
});
