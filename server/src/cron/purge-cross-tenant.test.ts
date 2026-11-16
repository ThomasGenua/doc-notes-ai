import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * The encounter-audio purge holds bucket-wide credentials and used to delete
 * whatever key a row named. patient_notes.audio_path and
 * encounter_recordings.segment_keys are text a physician can write through the
 * data API, so a row pointing at another physician's key would have that
 * physician's recording deleted under this physician's retention period
 * (ported from origin/main f39ea2b7).
 *
 * Every row here names a key outside its physician's prefix, so the guard
 * refuses it before any object-store call is made: this runs for real (not
 * dry-run) without needing object storage. Synthetic data only.
 *
 * Requires a database, gated like the other database tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('encounter-audio purge stays inside the physician\'s storage prefix', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let runEncounterAudioPurge: typeof import('./purge-encounter-audio.js')['runEncounterAudioPurge'];
  const physician = randomUUID();
  const victim = randomUUID();
  const patientId = randomUUID();
  const noteId = randomUUID();
  const recordingId = randomUUID();
  const foreignNoteKey = `${victim}/note-audio.webm`;
  const foreignSegmentKey = `${victim}/segment-1.webm`;

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');
    ({ runEncounterAudioPurge } = await import('./purge-encounter-audio.js'));

    await db.withoutActor(async (tx) => {
      for (const id of [physician, victim]) {
        await tx.query(
          `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`,
          [id, `purge-tenant-${id}@test.local`],
        );
      }
      await tx.query(
        `INSERT INTO public.profiles (user_id, encounter_audio_retention_days) VALUES ($1, 1)
         ON CONFLICT (user_id) DO UPDATE SET encounter_audio_retention_days = 1`,
        [physician],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'Synthetic', 'Patient')`,
        [patientId, physician],
      );
      await tx.query(
        `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, audio_path, created_at)
         VALUES ($1, $2, $3, 'Synthetic Patient', $4, now() - interval '10 days')`,
        [noteId, physician, patientId, foreignNoteKey],
      );
      await tx.query(
        `INSERT INTO public.encounter_recordings (id, physician_id, segment_keys, status, started_at, updated_at)
         VALUES ($1, $2, $3, 'recording', now() - interval '72 hours', now() - interval '72 hours')`,
        [recordingId, physician, [foreignSegmentKey]],
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.encounter_recordings WHERE id = $1`, [recordingId]);
      await tx.query(`DELETE FROM public.patient_notes WHERE id = $1`, [noteId]);
      await tx.query(`DELETE FROM public.patients WHERE id = $1`, [patientId]);
      await tx.query(`DELETE FROM public.profiles WHERE user_id = ANY($1::uuid[])`, [[physician, victim]]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, [[physician, victim]]);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  it('skips and reports rows naming another physician\'s keys, leaving them as they were', async () => {
    const result = await runEncounterAudioPurge();

    assert.ok(
      result.errors.some((e) => e.includes(noteId) && e.includes('outside this physician')),
      'the cross-tenant note was not reported',
    );
    assert.ok(
      result.errors.some((e) => e.includes(recordingId) && e.includes('outside this physician')),
      'the cross-tenant recording was not reported',
    );

    const state = await db.withoutActor(async (tx) => {
      const note = await tx.query<{ audio_path: string | null }>(
        `SELECT audio_path FROM public.patient_notes WHERE id = $1`,
        [noteId],
      );
      const rec = await tx.query<{ status: string; segment_keys: string[] }>(
        `SELECT status, segment_keys FROM public.encounter_recordings WHERE id = $1`,
        [recordingId],
      );
      return { note: note.rows[0], rec: rec.rows[0] };
    });
    assert.equal(state.note?.audio_path, foreignNoteKey);
    assert.equal(state.rec?.status, 'recording');
    assert.deepEqual(state.rec?.segment_keys, [foreignSegmentKey]);
  });
});
