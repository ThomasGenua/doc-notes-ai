import type { Request, Response } from 'express';
import { connectWithoutActor } from '../db.js';
import { config } from '../config.js';

/** Clears working text only. No clinical note or draft-note body is deleted. */
export async function runTranscriptPurge(options: { dryRun?: boolean } = {}) {
  const client = await connectWithoutActor();
  const dryRun = options.dryRun ?? false;
  try {
    await client.query('BEGIN');
    const predicate = `n.status IS DISTINCT FROM 'approved' AND n.signed_at IS NULL
      AND n.created_at < now() - make_interval(hours => $1::int)`;
    const args = [config.TRANSCRIPT_RETENTION_HOURS];
    const notes = dryRun
      ? await client.query(`SELECT count(*)::int AS count FROM public.patient_notes n
          WHERE ${predicate} AND (n.transcript IS NOT NULL OR n.transcript_turns IS NOT NULL)`, args)
      : await client.query(`UPDATE public.patient_notes n SET transcript = NULL, transcript_turns = NULL
          WHERE ${predicate} AND (n.transcript IS NOT NULL OR n.transcript_turns IS NOT NULL)`, args);
    const drafts = dryRun
      ? await client.query(`SELECT count(*)::int AS count FROM public.note_drafts d
          JOIN public.patient_notes n ON n.id = d.note_id WHERE ${predicate} AND d.transcript IS NOT NULL`, args)
      : await client.query(`UPDATE public.note_drafts d SET transcript = NULL FROM public.patient_notes n
          WHERE n.id = d.note_id AND ${predicate} AND d.transcript IS NOT NULL`, args);
    await client.query('COMMIT');
    return { purged: dryRun ? notes.rows[0].count : notes.rowCount ?? 0,
      draftsPurged: dryRun ? drafts.rows[0].count : drafts.rowCount ?? 0, dryRun };
  } catch {
    await client.query('ROLLBACK').catch(() => {});
    // Database errors can include failing row contents. Never pass them to logs.
    throw new Error('Transcript purge failed');
  } finally {
    client.release();
  }
}

export async function purgeTranscripts(req: Request, res: Response): Promise<void> {
  try {
    const result = await runTranscriptPurge({ dryRun: req.query.dryRun === 'true' });
    req.log.info({ purged: result.purged, draftsPurged: result.draftsPurged }, 'cron-purge-transcripts');
    res.json(result);
  } catch {
    req.log.error('cron-purge-transcripts failed');
    res.status(500).json({ error: 'Transcript purge failed' });
  }
}
