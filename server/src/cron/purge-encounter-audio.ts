import type { Request, Response } from 'express';
import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { withoutActor } from '../db.js';
import { clinicalEndpoint, clinicalObject } from '../storage/config.js';

/**
 * Deletes encounter recordings past their physician's retention period.
 *
 * This route is the caller the retention feature never had. 20260804140000
 * added `profiles.encounter_audio_retention_days` and 20260811120000 scheduled
 * the purge through pg_cron and pg_net — both Supabase-platform extensions,
 * both skipped on standalone. The skip message told operators to call
 * `POST /cron/purge-encounter-audio` instead, and that endpoint did not exist.
 *
 * So the setting was configurable, the migration described how to run it, and
 * nothing anywhere could. The ambient scribe keeps the audio a note was
 * generated from, nothing removes it except deleting the note, and the most
 * identifying artefact in the chart — the patient's own voice — accumulated
 * indefinitely against a retention policy the clinician believed was running.
 *
 * Ported from the deleted supabase/functions/cron-purge-encounter-audio, with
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
  physicians: number;
  dryRun: boolean;
  errors: string[];
  note?: string;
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

  let purged = 0;
  let failed = 0;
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
      return { purged: 0, failed: 0, physicians: 0, dryRun, errors: [], note: 'No retention periods configured.' };
    }

    for (const physician of physicians) {
      const expired = await withoutActor(async (tx) => {
        const { rows } = await tx.query<ExpiredNote>(
          `SELECT id, audio_path
             FROM public.patient_notes
            WHERE physician_id = $1
              AND audio_path IS NOT NULL
              AND created_at < now() - make_interval(days => $2::int)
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
    return {
      purged,
      failed,
      physicians: physicians.length,
      dryRun,
      // Truncated: a broken bucket would otherwise return one line per note.
      errors: errors.slice(0, 20),
    };
  }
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
