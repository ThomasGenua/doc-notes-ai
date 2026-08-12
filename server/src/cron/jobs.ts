import { runEncounterAudioPurge } from './purge-encounter-audio.js';

/**
 * What is supposed to run, how often, and who runs it.
 *
 * One list rather than a scheduler here and a crontab there, because the point
 * of issue #16 is that nobody could answer "is this running?" — and a list that
 * only contains the jobs this process happens to run would answer it wrongly
 * for exactly the jobs that matter most. The backup and the restore drill are
 * declared here with no runner: this codebase cannot schedule them, so their
 * job is to be visibly overdue.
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
    // No runner, and that is the honest state of it. server/scripts/backup.sh
    // works and is drill-verified; nothing schedules it, because there is no
    // deployment host to install a crontab on and no off-machine bucket to
    // write to. Declaring it here means an operator who has not set that up
    // sees an overdue job instead of nothing at all.
    description:
      'Encrypted off-machine database dump (server/scripts/backup.sh). Run by the host\'s ' +
      'scheduler, not by this process; the script records itself through record_job_run().',
    intervalMs: DAY,
    graceMs: 6 * HOUR,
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
