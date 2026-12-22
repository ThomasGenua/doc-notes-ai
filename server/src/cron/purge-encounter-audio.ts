import type { Request, Response } from 'express';
import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { withoutActor } from '../db.js';
import { clinicalEndpoint, clinicalObject } from '../storage/config.js';
import { ownsKey } from '../storage/ownsKey.js';
import { purgeRecordingUploads } from '../scribe/recording-uploads.js';

/**
 * Deletes encounter recordings past their physician's retention period.
 *
 * This route is the caller the retention feature never had. 20260804140000
 * added `profiles.encounter_audio_retention_days` and 20260811120000 scheduled
 * the purge through pg_cron and pg_net — both previous hosted database platform-platform extensions,
 * both skipped on standalone. The skip message told operators to call
 * `POST /cron/purge-encounter-audio` instead, and that endpoint did not exist.
 *
 * So the setting was configurable, the migration described how to run it, and
 * nothing anywhere could. The ambient scribe keeps the audio a note was
 * generated from, nothing removes it except deleting the note, and the most
 * identifying artefact in the chart — the patient's own voice — accumulated
 * indefinitely against a retention policy the clinician believed was running.
 *
 * Ported from the deleted platform/functions/cron-purge-encounter-audio, with
 * its two ordering decisions intact.
 */

const REGION = process.env.AWS_REGION ?? 'ca-central-1';
// `endpoint` is unset in production, where this is AWS. Path-style addressing
// travels with it: S3 puts the bucket in the hostname, and a single-host test
// server cannot answer for `patient-documents.localhost`.
const endpoint = clinicalEndpoint();
const s3 = new S3Client(
  endpoint ? { region: REGION, endpoint, forcePathStyle: true } : { region: REGION },
);

/** Bounded so one run cannot hold a connection open against a large backlog. */
const MAX_PER_RUN = 500;

interface ExpiredNote {
  id: string;
  audio_path: string;
}

export interface PurgeResult {
  purged: number;
  failed: number;
  /** Left alone and reported: a row naming a file that is not its physician's. */
  skipped: number;
  physicians: number;
  dryRun: boolean;
  errors: string[];
  note?: string;
  reservationCleanup: { eligible: number; deleted: number; failed: number };
}

/**
 * The purge itself, with no HTTP in it.
 *
 * Split out from the route so the in-process scheduler can call the same code
 * the endpoint does. A scheduler that reimplemented this — or that called its
 * own server over HTTP to reach it — would be a second copy of a job that
 * deletes PHI, and the two would drift.
 */
export async function runEncounterAudioPurge(
  options: { dryRun?: boolean } = {},
): Promise<PurgeResult> {
  // Reports what would be removed without removing it. This job destroys PHI,
  // so there has to be a way to see its effect before trusting it — and the
  // first run on a real practice is exactly when that matters.
  const dryRun = options.dryRun ?? false;
  const reservationCleanup = await purgeRecordingUploads({ dryRun });

  let purged = 0;
  let failed = reservationCleanup.failed;
  let skipped = 0;
  const errors: string[] = [];

  {
    // Only physicians who have chosen a period. NULL is not a default waiting
    // to be filled in, it is an explicit "keep indefinitely" — destroying PHI
    // on a number nobody chose would be worse than keeping it.
    const physicians = await withoutActor(async (tx) => {
      const { rows } = await tx.query<{ user_id: string; days: number }>(
        `SELECT user_id, encounter_audio_retention_days AS days
           FROM public.profiles
          WHERE encounter_audio_retention_days IS NOT NULL`,
      );
      return rows;
    });

    if (physicians.length === 0) {
      // Abandoned recordings are still purged. They are not governed by anyone's
      // retention setting — nobody chose to keep them, they are encounters that
      // were recorded and then left — so returning here would make an unrelated
      // opt-in the thing standing between unreachable audio and its deletion.
      const orphans = await purgeAbandonedRecordings(dryRun);
      return {
        purged: orphans.purged,
        failed: orphans.failed + reservationCleanup.failed,
        skipped: orphans.skipped,
        physicians: 0,
        dryRun,
        errors: orphans.errors.slice(0, 20),
        note: 'No retention periods configured; abandoned recordings still purged.',
        reservationCleanup,
      };
    }

    for (const physician of physicians) {
      const expired = await withoutActor(async (tx) => {
        const { rows } = await tx.query<ExpiredNote>(
          // A legal hold outranks the clinician's retention period. The chart
          // could not be deleted while one was on it, but the recording of the
          // visit in question still went on schedule.
          `SELECT n.id, n.audio_path
             FROM public.patient_notes n
            WHERE n.physician_id = $1
              AND n.audio_path IS NOT NULL
              AND n.created_at < now() - make_interval(days => $2::int)
              AND NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.id = n.patient_id AND p.legal_hold)
            LIMIT ${MAX_PER_RUN}`,
          [physician.user_id, physician.days],
        );
        return rows;
      });

      if (expired.length === 0) continue;

      if (dryRun) {
        purged += expired.length;
        continue;
      }

      for (const note of expired) {
        // audio_path is plain text a physician can set to anything through the
        // data API. This job holds bucket-wide credentials, so without this a
        // row pointing at another physician's key would have that physician's
        // recording deleted here, after this physician's retention period. Not
        // repaired, and not deleted: it is left in place and reported, because
        // a row like this is a signal, not a cleanup.
        if (!ownsKey(note.audio_path, physician.user_id)) {
          skipped += 1;
          errors.push(`note ${note.id}: audio_path is outside this physician's storage prefix; skipped`);
          continue;
        }
        try {
          // Object first, then the row. The reverse order would drop the only
          // reference to the object on a failure and leak it in the bucket
          // forever; this way a failure leaves a row pointing at audio that is
          // already gone, which the next run retries and playback treats as a
          // missing object.
          await s3.send(new DeleteObjectCommand(clinicalObject(note.audio_path)));

          // Nulling audio_path writes an audit row naming the physician and
          // patient, because patient_notes is covered by audit_phi_change().
          // The deletion is recorded without this code recording anything.
          await withoutActor(async (tx) => {
            await tx.query(
              `UPDATE public.patient_notes
                  SET audio_path = NULL, audio_duration_seconds = NULL
                WHERE id = $1`,
              [note.id],
            );
            // The listening index is derived from this audio and links into
            // it by offset. Once the object is gone the links are dangling
            // and the segment text is a second copy of something the
            // retention period said to remove. Same transaction as the
            // nulling, so a row never points at audio while its index says
            // there is none, or the reverse.
            await tx.query(
              `DELETE FROM public.note_audio_indexes WHERE note_id = $1 AND audio_path = $2`,
              [note.id, note.audio_path],
            );
          });
          purged += 1;
        } catch (err) {
          failed += 1;
          errors.push(`note ${note.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    // The transcript and the note are untouched. Those are the clinical record;
    // the recording is the working material that produced it, and the point of
    // a retention period is that the working material can go once the note is
    // settled.
    const abandoned = await purgeAbandonedRecordings(dryRun);
    purged += abandoned.purged;
    failed += abandoned.failed;
    skipped += abandoned.skipped;
    errors.push(...abandoned.errors);

    return {
      purged,
      failed,
      skipped,
      physicians: physicians.length,
      dryRun,
      // Truncated: a broken bucket would otherwise return one line per note.
      errors: errors.slice(0, 20),
      reservationCleanup,
    };
  }
}

/**
 * How long an unclaimed recording is kept.
 *
 * The scribe stops offering a recording for recovery after 36 hours, so past
 * that point the audio cannot be reached through the product at all. Keeping
 * it would be consultation audio retained for no purpose and with no route to
 * it — the definition of what a retention policy is meant to prevent. The
 * margin over the recovery window is so that a slow or skipped run cannot
 * delete a recording still being offered.
 *
 * Unlike a note's audio, this is not governed by
 * profiles.encounter_audio_retention_days. That setting is a clinician's
 * choice about how long to keep the working material behind a note they wrote.
 * These were never turned into a note by anyone.
 */
const ABANDONED_RECORDING_HOURS = 48;

/**
 * Removes audio from recordings nobody came back for.
 *
 * Segments are uploaded while an encounter is still running so a crash cannot
 * lose it. Recordings that are claimed or discarded have their audio deleted
 * by the screen that closes them; these are the ones where nobody ever closed
 * anything, so nothing else would collect them.
 */
async function purgeAbandonedRecordings(
  dryRun: boolean,
): Promise<{ purged: number; failed: number; skipped: number; errors: string[] }> {
  let purged = 0;
  let failed = 0;
  let skipped = 0;
  const errors: string[] = [];

  const abandoned = await withoutActor(async (tx) => {
    const { rows } = await tx.query<{ id: string; physician_id: string; segment_keys: string[] }>(
      `SELECT id, physician_id, segment_keys
         FROM public.encounter_recordings
        WHERE status = 'recording'
          AND updated_at < now() - make_interval(hours => $1::int)
          AND NOT EXISTS (SELECT 1 FROM public.recording_upload_reservations u WHERE u.recording_id=encounter_recordings.id)
          AND NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.id=encounter_recordings.patient_id AND p.legal_hold)
        LIMIT ${MAX_PER_RUN}`,
      [ABANDONED_RECORDING_HOURS],
    );
    return rows;
  });

  if (dryRun) return { purged: abandoned.length, failed: 0, skipped: 0, errors: [] };

  for (const recording of abandoned) {
    // Same check as the notes above: segment_keys is text the row's owner
    // controls, and these credentials reach every physician's objects. All of
    // them before any is deleted, so a recording is removed whole or left whole.
    if (recording.segment_keys.some((key) => !ownsKey(key, recording.physician_id))) {
      skipped += 1;
      errors.push(`recording ${recording.id}: a segment key is outside this physician's storage prefix; left as is`);
      continue;
    }
    try {
      // Objects first, then the row — the same order and the same reason as
      // above: a failure after the row is cleared leaks the audio with nothing
      // left pointing at it.
      for (const key of recording.segment_keys) {
        await s3.send(new DeleteObjectCommand(clinicalObject(key)));
      }
      await withoutActor(async (tx) => {
        await tx.query(
          `UPDATE public.encounter_recordings
              SET status = 'expired', segment_keys = '{}', updated_at = now()
            WHERE id = $1`,
          [recording.id],
        );
      });
      purged += 1;
    } catch (err) {
      failed += 1;
      errors.push(`recording ${recording.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { purged, failed, skipped, errors };
}

/** HTTP wrapper. The work is in runEncounterAudioPurge(). */
export async function purgeEncounterAudio(req: Request, res: Response): Promise<void> {
  try {
    const result = await runEncounterAudioPurge({ dryRun: req.query.dryRun === 'true' });
    req.log.info(
      `cron-purge-encounter-audio: ${result.dryRun ? 'would purge' : 'purged'} ${result.purged}, failed ${result.failed}`,
    );
    res.json(result);
  } catch (err) {
    req.log.error({ err }, 'cron-purge-encounter-audio failed');
    res.status(500).json({ error: 'Purge failed' });
  }
}
