import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * The sources the finish-my-day screen reads, checked in the row.
 *
 * The screen asks four status questions across a clinician's whole history
 * rather than across a date window, and it asks them from the browser. Two of
 * the tables it now reads — `encounter_recordings` and `note_drafts` — had no
 * row-level test at all, and both hold the most recoverable-but-unrecoverable
 * things in the product: a patient's voice, and the edits a clinician has not
 * saved yet.
 *
 * A status filter is a wider question than a date filter, so it is worth
 * proving that widening it did not widen who can answer it. Every read here
 * goes through the ordinary application role under RLS, exactly as the screen
 * does; nothing uses a privileged connection.
 *
 * Requires a database, gated like the other database tests.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('finish-my-day sources', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const alice = randomUUID();
  const bob = randomUUID();
  const ada = randomUUID(); // Alice's patient
  const ben = randomUUID(); // Bob's patient
  const aliceAppointment = randomUUID();
  const bobAppointment = randomUUID();
  let aliceNote = '';
  let bobNote = '';

  const actor = (userId: string) => ({ userId, role: 'authenticated' as const, email: '' });

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $3, now()), ($2, $4, now())`,
        [alice, bob, `alice-${alice}@test.local`, `bob-${bob}@test.local`],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $3, 'Ada', 'Okoye'), ($2, $4, 'Ben', 'Larsson')`,
        [ada, ben, alice, bob],
      );
      await tx.query(
        `INSERT INTO public.appointments
           (id, physician_id, patient_id, patient_name, scheduled_at, status)
         VALUES ($1, $3, $5, 'Ada Okoye', now() - interval '2 hours', 'scheduled'),
                ($2, $4, $6, 'Ben Larsson', now() - interval '2 hours', 'scheduled')`,
        [aliceAppointment, bobAppointment, alice, bob, ada, ben],
      );
      // Booked then completed: the status machine refuses a row born completed.
      await tx.query(
        `UPDATE public.appointments SET status = 'checked-in', checked_in_at = scheduled_at
          WHERE id = ANY($1::uuid[])`,
        [[aliceAppointment, bobAppointment]],
      );
      await tx.query(
        `UPDATE public.appointments SET status = 'completed', last_event_reason = 'fixture'
          WHERE id = ANY($1::uuid[])`,
        [[aliceAppointment, bobAppointment]],
      );

      const notes = await tx.query<{ id: string; physician_id: string }>(
        `INSERT INTO public.patient_notes
           (physician_id, patient_id, patient_name, appointment_id, notes, status)
         VALUES ($1, $3, 'Ada Okoye', $5, 'Alice draft.', 'draft'),
                ($2, $4, 'Ben Larsson', $6, 'Bob draft.', 'draft')
         RETURNING id, physician_id`,
        [alice, bob, ada, ben, aliceAppointment, bobAppointment],
      );
      aliceNote = notes.rows.find((r) => r.physician_id === alice)!.id;
      bobNote = notes.rows.find((r) => r.physician_id === bob)!.id;

      await tx.query(
        `INSERT INTO public.note_drafts (note_id, physician_id, notes, base_version)
         VALUES ($1, $2, 'Alice unsaved edits.', 1), ($3, $4, 'Bob unsaved edits.', 1)`,
        [aliceNote, alice, bobNote, bob],
      );

      await tx.query(
        `INSERT INTO public.encounter_recordings
           (physician_id, patient_id, appointment_id, segment_keys, duration_seconds, status)
         VALUES ($1, $3, $5, ARRAY['a','b'], 120, 'recording'),
                ($2, $4, $6, ARRAY['c'], 60, 'recording')`,
        [alice, bob, ada, ben, aliceAppointment, bobAppointment],
      );
    });
  });

  after(async () => {
    if (!db) return;
    await db.withoutActor(async (tx) => {
      await tx.query(`SET LOCAL app.allow_destructive_purge = 'on'`);
      await tx.query(`DELETE FROM public.encounter_recordings WHERE physician_id = ANY($1)`, [[alice, bob]]);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = ANY($1)`, [[alice, bob]]);
      await tx.query(`DELETE FROM public.appointments WHERE physician_id = ANY($1)`, [[alice, bob]]);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = ANY($1)`, [[alice, bob]]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1)`, [[alice, bob]]);
    });
    await db.pool.end();
  });

  /** The screen's own query for each source, run as one clinician. */
  const openRecordings = (who: string) =>
    db.withActor(actor(who), async (tx) => {
      const { rows } = await tx.query<{ id: string; physician_id: string }>(
        `SELECT id, physician_id FROM public.encounter_recordings
          WHERE status = ANY($1::text[]) ORDER BY updated_at DESC LIMIT 100`,
        [['recording', 'expired']],
      );
      return rows;
    });

  const drafts = (who: string) =>
    db.withActor(actor(who), async (tx) => {
      const { rows } = await tx.query<{ note_id: string; physician_id: string }>(
        `SELECT note_id, physician_id FROM public.note_drafts
          ORDER BY updated_at DESC LIMIT 100`,
      );
      return rows;
    });

  const openNotes = (who: string) =>
    db.withActor(actor(who), async (tx) => {
      const { rows } = await tx.query<{ id: string; physician_id: string }>(
        `SELECT id, physician_id FROM public.patient_notes
          WHERE status = ANY($1::text[]) ORDER BY created_at DESC LIMIT 100`,
        [['draft', 'transcript_pending', 'soap_pending', 'approved', 'rejected']],
      );
      return rows;
    });

  const visits = (who: string) =>
    db.withActor(actor(who), async (tx) => {
      const { rows } = await tx.query<{ id: string; physician_id: string }>(
        `SELECT id, physician_id FROM public.appointments
          WHERE status = ANY($1::text[]) ORDER BY scheduled_at DESC LIMIT 100`,
        [['checked-in', 'in-room', 'with-provider', 'checkout', 'completed']],
      );
      return rows;
    });

  it('shows a clinician only their own open recordings', async () => {
    // The screen offers these back for recovery. Another clinician's audio
    // reaching this list is that patient's voice arriving in the wrong chart.
    const mine = await openRecordings(alice);
    assert.ok(mine.length >= 1, 'Alice sees her own recording');
    assert.ok(mine.every((r) => r.physician_id === alice), 'and only hers');

    const theirs = await openRecordings(bob);
    assert.ok(theirs.every((r) => r.physician_id === bob));
  });

  it('shows a clinician only their own autosaved edits', async () => {
    const mine = await drafts(alice);
    assert.ok(mine.some((d) => d.note_id === aliceNote));
    assert.ok(mine.every((d) => d.physician_id === alice));
    assert.equal(mine.some((d) => d.note_id === bobNote), false);
  });

  it('shows a clinician only their own outstanding notes', async () => {
    const mine = await openNotes(alice);
    assert.ok(mine.some((n) => n.id === aliceNote));
    assert.equal(mine.some((n) => n.id === bobNote), false);
  });

  it('shows a clinician only their own completed visits', async () => {
    const mine = await visits(alice);
    assert.ok(mine.some((a) => a.id === aliceAppointment));
    assert.equal(mine.some((a) => a.id === bobAppointment), false);
  });

  it('refuses a direct read of another clinician’s draft by its key', async () => {
    // Not a filtered list this time: the exact row, asked for by name. RLS is
    // the control, not the WHERE clause the screen happens to send.
    const rows = await db.withActor(actor(bob), async (tx) => {
      const { rows } = await tx.query(
        `SELECT note_id FROM public.note_drafts WHERE note_id = $1`,
        [aliceNote],
      );
      return rows;
    });
    assert.deepEqual(rows, []);
  });

  it('refuses a direct read of another clinician’s recording by patient', async () => {
    const rows = await db.withActor(actor(bob), async (tx) => {
      const { rows } = await tx.query(
        `SELECT id FROM public.encounter_recordings WHERE patient_id = $1`,
        [ada],
      );
      return rows;
    });
    assert.deepEqual(rows, []);
  });

  it('does not let one clinician claim another clinician’s recording', async () => {
    // The recovery path updates the row to 'claimed'. Under RLS the update
    // matches no row rather than raising, so the assertion is that the row is
    // untouched — a silent no-op that reported success would be worse.
    await db.withActor(actor(bob), async (tx) => {
      await tx.query(
        `UPDATE public.encounter_recordings SET status = 'claimed' WHERE patient_id = $1`,
        [ada],
      );
    });
    const still = await openRecordings(alice);
    assert.ok(still.length >= 1, 'Alice’s recording is still open to her');
  });
});
