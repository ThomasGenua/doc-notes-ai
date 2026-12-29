import { runOpenings } from '../frontdesk/cancellations.js';
import { sendDueChecks } from '../clinical/connected/postvisit.js';
import { runEncounterAudioPurge } from './purge-encounter-audio.js';
import { runResearchWatches } from '../clinical/connected/research-watches.js';
import { runProtocolSourceReviews } from '../clinical/connected/protocol-reviews.js';
import { runVisitPacketPurge } from './purge-expired-visit-packets.js';
import { runReviewMetricsPurge } from './purge-review-metrics.js';
import { runBackup } from './run-backup.js';
import { purgeRecordingUploads } from '../scribe/recording-uploads.js';
import { pollInboundFaxes } from '../fax/poller.js';
import { runReminderNudges } from '../notifications/job.js';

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

/** A failed run that still has something to say about what it did. */
export class JobFailed extends Error {
  constructor(
    message: string,
    readonly detail: Record<string, unknown>,
  ) {
    super(message);
  }
}

/**
 * The outcome of a job that works through a list and carries on past an item
 * that fails.
 *
 * Carrying on is right, and returning normally at the end recorded a success
 * whatever happened: with the mail provider or the bucket down, every reminder
 * and every deletion failed, run after run, and the status said all was well.
 * Nothing done and something failed is a failed run. A mix is a success whose
 * detail carries the failures.
 */
export function outcomeOf(what: string, result: { failed: number } & object, done: number): JobResult {
  if (result.failed > 0 && done === 0) {
    throw new JobFailed(`${what}: nothing succeeded, ${result.failed} failed.`, { ...result });
  }
  return { detail: { ...result } };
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
    name: 'short-notice-offers',
    description: 'Check approved offers and contact the next eligible match.',
    intervalMs: 5 * MINUTE,
    graceMs: 15 * MINUTE,
    run: async () => {
      const result = await runOpenings();
      return outcomeOf('Opening offers', result, result.sent);
    },
  },
  {
    name: 'postvisit-checks',
    description: 'Deliver approved visit questions to verified portal recipients.',
    intervalMs: 15 * MINUTE,
    graceMs: HOUR,
    run: async () => {
      const result = await sendDueChecks();
      return outcomeOf('Portal checks', result, result.sent + result.blocked);
    },
  },
  {
    name: 'protocol-source-reviews',
    description: 'Rechecks explicitly linked public PMIDs and routes changes to the clinic protocol owner.',
    intervalMs: 5 * MINUTE,
    graceMs: 30 * MINUTE,
    run: async () => {
      const detail = await runProtocolSourceReviews();
      if (detail.failed) throw new Error('Protocol source checks deferred for retry.');
      return { detail };
    },
  },
  {
    name: 'research-question-watches',
    description:
      'Checks opted-in patient-free PubMed questions and their publication notices in bounded pages.',
    intervalMs: 5 * MINUTE,
    graceMs: 30 * MINUTE,
    run: async () => {
      const detail = await runResearchWatches();
      if (detail.failed) throw new Error(`Research watch pages deferred for retry: ${detail.failed}.`);
      return { detail };
    },
  },
  {
    name: 'purge-recording-uploads',
    description:
      'Reconciles retired, orphaned and abandoned working-audio upload receipts; retries storage cleanup without patient data in logs.',
    intervalMs: 10 * MINUTE,
    graceMs: 30 * MINUTE,
    run: async () => {
      const result = await purgeRecordingUploads();
      // A normal return with failed deletions must not report a healthy job.
      if (result.failed)
        throw new Error(
          `Working-audio cleanup failed for ${result.failed} receipt(s); references retained for retry.`,
        );
      return { detail: { ...result } };
    },
  },
  {
    name: 'fax-inbound-poll',
    description:
      'Recovers inbound faxes missed by the provider webhook and enqueues them into the existing holding queue. ' +
      'No-op when FAX_PROVIDER is unset; the recorded detail says whether it polled or skipped.',
    intervalMs: 5 * MINUTE,
    graceMs: 30 * MINUTE,
    run: async () => {
      const result = await pollInboundFaxes();
      if (result.failed) throw new Error(`Inbound fax poll deferred ${result.failed} item(s) for retry.`);
      return { detail: { ...result } };
    },
  },
  {
    name: 'reminder-notifications',
    description:
      'Sends PHI-free reminder emails for practices that saved an enabled reminder_settings row: ' +
      'an upcoming visit, a new portal message, or an overdue follow-up booking. ' +
      'One per appointment time and one per patient per run; portal nudges at most every 24 hours and ' +
      'follow-up nudges at most every 7 days. Respects notification_optouts before every send. ' +
      'Email only; no SMS, push or analytics.',
    intervalMs: HOUR,
    graceMs: 2 * HOUR,
    run: async () => {
      const result = await runReminderNudges();
      return outcomeOf('Reminder emails', result, result.sent);
    },
  },
  {
    name: 'purge-encounter-audio',
    description:
      "Deletes encounter recordings past their physician's retention period. " +
      'Runs in-process; also reachable at POST /cron/purge-encounter-audio.',
    intervalMs: DAY,
    graceMs: 6 * HOUR,
    run: async () => {
      const result = await runEncounterAudioPurge({ dryRun: false });
      return outcomeOf('Recording deletion', result, result.purged + result.reservationCleanup.deleted);
    },
  },
  {
    name: 'purge-expired-visit-packets',
    description:
      'Deletes the stored object behind a visit packet past its expires_at. ' +
      'Runs in-process; also reachable at POST /cron/purge-expired-visit-packets.',
    intervalMs: HOUR,
    graceMs: 2 * HOUR,
    run: async () => {
      const result = await runVisitPacketPurge({ dryRun: false });
      return outcomeOf('Visit packet deletion', result, result.purged);
    },
  },
  {
    name: 'purge-review-metrics',
    description:
      'Deletes note_review_sessions and pilot_metric_events rows older than PILOT_METRICS_RETENTION_DAYS; ' +
      'deletes nothing while that is unset. Runs in-process; also reachable at POST /cron/purge-review-metrics.',
    intervalMs: DAY,
    graceMs: 6 * HOUR,
    run: async () => {
      const result = await runReviewMetricsPurge({ dryRun: false });
      return { detail: { ...result } };
    },
  },
  {
    name: 'backup',
    description:
      'Encrypted database dump (server/scripts/backup.sh). Runs in-process daily. ' +
      'Production refuses plaintext: set BACKUP_AGE_RECIPIENT (private key off this host) ' +
      'or BACKUP_ALLOW_PLAINTEXT=true as a documented exception, and refuses a local-only ' +
      'dump: set BACKUP_S3_DEST (separate account) or BACKUP_ALLOW_LOCAL_ONLY=true.',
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
