import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * Audio from encounters nobody came back for.
 *
 * Segments are written to object storage while an encounter is still running,
 * so a crash cannot lose it. A recording that is claimed or discarded has its
 * audio deleted by the screen that closes it. These are the ones nobody ever
 * closed — and nothing else collects them, because the note-audio purge
 * follows `patient_notes.audio_path` and these never had one.
 *
 * The scribe stops offering a recording after 36 hours, so past that point the
 * audio cannot be reached through the product at all. Consultation audio kept
 * with no route to it is what a retention policy exists to prevent.
 *
 * Dry-run so this exercises the selection without needing object storage: what
 * can be wrong here is which rows are chosen, and that is exactly what dry-run
 * reports.
 *
 * Requires a database, gated like the other database tests.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('abandoned encounter recordings', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let runEncounterAudioPurge: typeof import('./purge-encounter-audio.js')['runEncounterAudioPurge'];
  let physician = '';

  const insert = async (args: { hoursAgo: number; status?: string; keys?: string[] }) => {
    const id = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.encounter_recordings
           (id, physician_id, segment_keys, status, started_at, updated_at)
         VALUES ($1, $2, $3, $4, now() - make_interval(hours => $5::int),
                                  now() - make_interval(hours => $5::int))`,
        [id, physician, args.keys ?? ['k1'], args.status ?? 'recording', args.hoursAgo],
      );
    });
    return id;
  };

  const statusOf = async (id: string) =>
    db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ status: string }>(
        `SELECT status FROM public.encounter_recordings WHERE id = $1`,
        [id],
      );
      return rows[0]?.status;
    });

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');
    ({ runEncounterAudioPurge } = await import('./purge-encounter-audio.js'));

    physician = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
        [physician, `recordings-${physician}@test.local`],
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.encounter_recordings WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.users WHERE id = $1`, [physician]);
    });
  });

  it('selects a recording nobody came back for', async () => {
    const old = await insert({ hoursAgo: 72 });
    const result = await runEncounterAudioPurge({ dryRun: true });
    assert.ok(result.purged >= 1, 'the abandoned recording was not selected');
    // Dry run: nothing was actually touched.
    assert.equal(await statusOf(old), 'recording');
  });

  it('leaves a recording that is still being offered back', async () => {
    // Inside the 36-hour recovery window, so the scribe would still offer it.
    // Deleting it here would destroy the audio between a crash and the
    // clinician returning to the encounter.
    await db.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.encounter_recordings WHERE physician_id = $1`, [physician]);
    });
    await insert({ hoursAgo: 2 });
    const result = await runEncounterAudioPurge({ dryRun: true });
    assert.equal(result.purged, 0, 'a recoverable recording was selected for deletion');
  });

  it('leaves recordings that were already closed', async () => {
    // Their audio was removed when they were closed; the rows are history.
    await db.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.encounter_recordings WHERE physician_id = $1`, [physician]);
    });
    await insert({ hoursAgo: 72, status: 'claimed', keys: [] });
    await insert({ hoursAgo: 72, status: 'discarded', keys: [] });
    await insert({ hoursAgo: 72, status: 'expired', keys: [] });
    const result = await runEncounterAudioPurge({ dryRun: true });
    assert.equal(result.purged, 0, 'a closed recording was selected again');
  });

  it('purges abandoned audio even when no clinician set a retention period', async () => {
    // The note-audio purge is opt-in per clinician. An abandoned recording is
    // not something anyone chose to keep, so an unrelated opt-in must not be
    // what stands between unreachable audio and its deletion.
    const configured = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*) AS n FROM public.profiles WHERE encounter_audio_retention_days IS NOT NULL`,
      );
      return Number(rows[0]?.n ?? 0);
    });
    if (configured > 0) return; // Another fixture configured one; the claim is untestable here.

    await db.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.encounter_recordings WHERE physician_id = $1`, [physician]);
    });
    await insert({ hoursAgo: 72 });
    const result = await runEncounterAudioPurge({ dryRun: true });
    assert.equal(result.purged, 1, 'the early return skipped abandoned recordings');
  });

  it('keeps every recording of a patient whose chart is on legal hold, until it is released', async () => {
    // The chart itself could not be deleted under a hold. The recordings of the
    // visits in question went on schedule all the same.
    const patient = randomUUID();
    const note = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.encounter_recordings WHERE physician_id = $1`, [physician]);
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name, legal_hold) VALUES ($1, $2, 'Held', 'Synthetic', true)`,
        [patient, physician],
      );
      await tx.query(
        `INSERT INTO public.profiles (user_id, full_name, encounter_audio_retention_days) VALUES ($1, 'Held Physician', 1)
         ON CONFLICT (user_id) DO UPDATE SET encounter_audio_retention_days = 1`,
        [physician],
      );
      await tx.query(
        `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, chief_complaint, notes, audio_path, created_at)
         VALUES ($1, $2, $3, 'Held Synthetic', 'Synthetic', 'Synthetic', $4, now() - interval '3 days')`,
        [note, physician, patient, `${physician}/${note}.wav`],
      );
    });
    const recording = await insert({ hoursAgo: 72 });
    await db.withoutActor((tx) => tx.query(`UPDATE public.encounter_recordings SET patient_id = $2 WHERE id = $1`, [recording, patient]));

    try {
      const held = (await runEncounterAudioPurge({ dryRun: true })).purged;
      await db.withoutActor((tx) => tx.query(`UPDATE public.patients SET legal_hold = false WHERE id = $1`, [patient]));
      const released = (await runEncounterAudioPurge({ dryRun: true })).purged;
      assert.equal(released - held, 2, 'the note’s recording and the unfinished one');
    } finally {
      await db.withoutActor(async (tx) => {
        await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
        await tx.query(`DELETE FROM public.encounter_recordings WHERE physician_id = $1`, [physician]);
        await tx.query(`DELETE FROM public.patient_notes WHERE id = $1`, [note]);
        await tx.query(`DELETE FROM public.patients WHERE id = $1`, [patient]);
        await tx.query(`DELETE FROM public.profiles WHERE user_id = $1`, [physician]);
      });
    }
  });
});
