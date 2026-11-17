import { runTranscriptPurge } from './purge-transcripts.js';
import { runEncounterAudioPurge } from './purge-encounter-audio.js';
import { runBackup } from './run-backup.js';

/**
 * What is supposed to run, how often, and who runs it.
 *
 * One list rather than a scheduler here and a crontab there, because the point
 * of issue #16 is that nobody could answer "is this running?" — and a list that
 * only contains the jobs this process happens to run would answer it wrongly
 * for the restore drill, which still cannot run itself (it drops a database).
 * The backup now has a runner; the drill stays tracked and visibly overdue
 * until an operator actually restores one.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface JobResult {
  detail: Record<string, unknown>;
}

export interface JobDefinition {
  /** Stable key, also the value written to scheduled_job_runs.job. */
  name: string;
  /** Prose, for GET /cron/status — an operator should not need the source. */
  description: string;
  /** How often it should run. Overdue past this and status reports it stale. */
  intervalMs: number;
  /**
   * Grace on top of intervalMs before a job counts as overdue.
   *
   * Without it a daily job is stale for a moment every day just from the tick
   * granularity, and a status check that is briefly red every day is one people
   * stop reading.
   */
  graceMs: number;
  /**
   * Runs it. Absent for jobs this process cannot run — those are tracked, not
   * executed, and something outside records them through record_job_run().
   */
  run?: () => Promise<JobResult>;
}

export const JOBS: readonly JobDefinition[] = [
  {
    name: 'purge-transcripts',
    description: 'Clears expired unsigned working transcripts; also POST /cron/purge-transcripts.',
    intervalMs: 5 * MINUTE,
    graceMs: 5 * MINUTE,
    run: async () => ({ detail: { ...await runTranscriptPurge() } }),
  },
  {
    name: 'purge-encounter-audio',
    description:
      'Deletes encounter recordings past their physician\'s retention period. ' +
      'Runs in-process; also reachable at POST /cron/purge-encounter-audio.',
    intervalMs: DAY,
    graceMs: 6 * HOUR,
    run: async () => {
      const result = await runEncounterAudioPurge({ dryRun: false });
      return { detail: { ...result } };
    },
  },
  {
    name: 'backup',
    description:
      'Encrypted database dump (server/scripts/backup.sh). Runs in-process daily. ' +
      'Production refuses plaintext: set BACKUP_AGE_RECIPIENT (private key off this host) ' +
      'or BACKUP_ALLOW_PLAINTEXT=true as a documented exception. Off-machine copy when ' +
      'BACKUP_S3_DEST is set.',
    intervalMs: DAY,
    graceMs: 6 * HOUR,
    run: async () => {
      // Tests that drive the scheduler do not need a real dump; the runner is
      // still attached so status reports runsInProcess: true.
      if (process.env.BACKUP_DISABLED === 'true') {
        return { detail: { skipped: true, reason: 'BACKUP_DISABLED' } };
      }
      return runBackup();
    },
  },
  {
    name: 'restore-drill',
    // A backup nobody has restored is a hypothesis. This one has been restored
    // by hand, once, which is better than never and is not a guarantee that it
    // still restores today.
    description:
      'End-to-end restore of the latest backup into a scratch database ' +
      '(server/scripts/restore.sh). Verifies the backup is still restorable.',
    intervalMs: 30 * DAY,
    graceMs: 7 * DAY,
  },
] as const;

export function findJob(name: string): JobDefinition | undefined {
  return JOBS.find((j) => j.name === name);
}
