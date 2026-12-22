import { adminPool } from '../db.js';
import { JobFailed, JOBS, type JobDefinition } from './jobs.js';

/**
 * Runs the scheduled jobs from inside the API process.
 *
 * Issue #16: `POST /cron/purge-encounter-audio` existed with nothing calling
 * it, so encounter-audio retention was configurable and never applied. The
 * documented answer was "point a scheduler at it", which is a real answer and
 * also one that had not happened on any host, because there is no deployment
 * host yet.
 *
 * Running it here removes the dependency entirely. No crontab to install, no
 * shared secret on the wire, no network path from a scheduler to the API — the
 * process that already has the database connection does the work. The HTTP
 * endpoint stays, because an operator who prefers an external scheduler should
 * be able to use one; set SCHEDULER_DISABLED=true and this does nothing.
 *
 * Two things this deliberately does NOT do:
 *
 *   * setInterval(24h). A process that restarts more often than its longest
 *     interval would never fire — and a server restarted on every deploy is
 *     exactly that. Due-ness is computed from the last recorded run instead, so
 *     the schedule survives restarts and a job that was missed while the
 *     process was down runs at the next tick.
 *   * assume one instance. Two API processes against one database would both
 *     purge. Each run takes a Postgres advisory lock keyed on the job name, and
 *     an instance that cannot get it skips that job rather than waiting.
 */

/**
 * How often to look for due work — not how often jobs run.
 *
 * Short enough that a daily job lands close to its due time, long enough that
 * the check costs nothing. Each tick is one small query.
 */
const TICK_MS = 5 * 60_000;

/**
 * A run is recorded a moment after the tick that started it, so a job due every
 * five minutes was a few milliseconds early at the next one and ran every ten.
 */
const TICK_SLACK_MS = 30_000;

/**
 * How long a job that failed is left alone, at most.
 *
 * Due-ness is counted from the last success, so a failing job was due again at
 * the very next tick. For the daily backup that meant a full dump of the
 * database every five minutes for as long as its bucket could not be reached,
 * each one kept, until the disk they share with the database was full.
 */
const RETRY_AFTER_FAILURE_MS = 60 * 60_000;

/**
 * Delay before the first tick.
 *
 * A job that starts the instant the process boots runs during a deploy, when
 * the instance may be seconds from being replaced. Waiting also stops a crash
 * loop from re-running a PHI-deleting job on every restart.
 */
const FIRST_TICK_MS = 2 * 60_000;

let timer: NodeJS.Timeout | null = null;
let running = false;

/**
 * Externally-run jobs stay overdue across every five-minute scheduler tick.
 * Repeating the same warning on every tick floods PM2's error log without
 * adding information, so each process reminds operators at most once daily.
 * `/cron/status` remains continuously overdue and is the monitoring source of
 * truth; this only limits duplicate prose in the process log.
 */
const EXTERNAL_JOB_WARNING_MS = 24 * 60 * 60_000;
const externalJobWarnedAt = new Map<string, number>();

interface LastRun {
  started_at: Date;
  outcome: string | null;
}

async function lastRunOf(job: string): Promise<LastRun | null> {
  const { rows } = await adminPool.query<LastRun>(
    `SELECT started_at, outcome FROM public.scheduled_job_runs
      WHERE job = $1 AND outcome = 'success'
      ORDER BY started_at DESC LIMIT 1`,
    [job],
  );
  return rows[0] ?? null;
}

async function lastFailureOf(job: string): Promise<Date | null> {
  const { rows } = await adminPool.query<{ started_at: Date }>(
    `SELECT started_at FROM public.scheduled_job_runs
      WHERE job = $1 AND outcome = 'failure'
      ORDER BY started_at DESC LIMIT 1`,
    [job],
  );
  return rows[0]?.started_at ?? null;
}

/**
 * Lock key for a job name.
 *
 * hashtext is stable across sessions and databases of the same version, which
 * is all this needs — a collision between two job names would only make one
 * wait for the other, and there are three of them.
 */
async function withJobLock<T>(job: string, fn: () => Promise<T>): Promise<T | null> {
  const client = await adminPool.connect();
  try {
    const { rows } = await client.query<{ locked: boolean }>(
      `SELECT pg_try_advisory_lock(hashtext('scheduled_job:' || $1)::bigint) AS locked`,
      [job],
    );
    if (!rows[0]?.locked) return null;

    try {
      return await fn();
    } finally {
      // Session-scoped rather than transaction-scoped, because the job runs
      // across many transactions on other connections. Released on the same
      // client that took it, in a finally, so a thrown job does not strand it
      // until the connection is recycled.
      await client.query(
        `SELECT pg_advisory_unlock(hashtext('scheduled_job:' || $1)::bigint)`,
        [job],
      );
    }
  } finally {
    client.release();
  }
}

async function record(
  job: string,
  startedAt: Date,
  outcome: 'success' | 'failure',
  detail: Record<string, unknown>,
  error?: string,
): Promise<void> {
  try {
    await adminPool.query(
      `INSERT INTO public.scheduled_job_runs (job, started_at, finished_at, outcome, detail, error)
       VALUES ($1, $2, now(), $3, $4, $5)`,
      [job, startedAt, outcome, JSON.stringify(detail), error ?? null],
    );
  } catch (err) {
    // The run already happened; failing to write the ledger must not make it
    // look like it did not. Logged loudly because an unrecorded run will be
    // repeated at the next tick — for the purge that is harmless (it is
    // idempotent over already-purged notes), and it is still worth knowing.
    console.error(`[scheduler] could not record run of ${job}`, err);
  }
}

async function runIfDue(job: JobDefinition, log: Pick<Console, 'info' | 'warn' | 'error'>): Promise<void> {
  const last = await lastRunOf(job.name);

  if (!job.run) {
    // Tracked but not runnable here — the restore drill, which drops a
    // database and cannot be the API process's job. Warn when overdue so an
    // operator who has not wired it up finds out from the log rather than
    // from needing a restore.
    if (isOverdue(last, job)) {
      const now = Date.now();
      const warnedAt = externalJobWarnedAt.get(job.name);
      if (warnedAt !== undefined && now - warnedAt < EXTERNAL_JOB_WARNING_MS) return;
      externalJobWarnedAt.set(job.name, now);
      log.warn(
        `[scheduler] ${job.name} is overdue: ${describeAge(last)}. ` +
          `Nothing in this process runs it — see docs/backup-and-restore.md.`,
      );
    } else {
      externalJobWarnedAt.delete(job.name);
    }
    return;
  }

  const due = !last || Date.now() - last.started_at.getTime() >= job.intervalMs - TICK_SLACK_MS;
  if (!due) return;

  // A job that runs more often than the retry wait keeps its own pace.
  const failedAt = await lastFailureOf(job.name);
  const wait = Math.min(job.intervalMs, RETRY_AFTER_FAILURE_MS) - TICK_SLACK_MS;
  if (failedAt && Date.now() - failedAt.getTime() < wait) return;

  const startedAt = new Date();
  const outcome = await withJobLock(job.name, async () => {
    log.info(`[scheduler] running ${job.name}`);
    try {
      const result = await job.run!();
      await record(job.name, startedAt, 'success', result.detail);
      log.info(`[scheduler] ${job.name} finished ${JSON.stringify(result.detail)}`);
      return 'ran';
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await record(job.name, startedAt, 'failure', err instanceof JobFailed ? err.detail : {}, message);
      // Not rethrown: one failing job must not stop the tick, or a broken
      // bucket would also stop the backup warning from ever being logged.
      log.error(`[scheduler] ${job.name} failed: ${message}`);
      return 'failed';
    }
  });

  // null means another instance holds the lock, which is the normal case with
  // more than one process and not worth logging every tick.
  if (outcome === null) return;
}

export function isOverdue(last: LastRun | null, job: JobDefinition): boolean {
  if (!last) return true;
  return Date.now() - last.started_at.getTime() > job.intervalMs + job.graceMs;
}

function describeAge(last: LastRun | null): string {
  if (!last) return 'it has never run';
  const hours = Math.floor((Date.now() - last.started_at.getTime()) / 3_600_000);
  return `last success ${hours}h ago`;
}

/**
 * One pass over the registry, running whatever is due.
 *
 * Exported so a test can drive it without waiting for a timer. A scheduler
 * whose only entry point is a setInterval can be tested for "does it start" and
 * nothing else, and "does it start" is not the property that was missing.
 */
export async function runDueJobsNow(
  log: Pick<Console, 'info' | 'warn' | 'error'> = console,
): Promise<void> {
  // Overlapping ticks would let a long purge be started twice by this same
  // instance. The advisory lock would catch it, but not starting is cheaper.
  if (running) return;
  running = true;
  try {
    for (const job of JOBS) {
      try {
        await runIfDue(job, log);
      } catch (err) {
        log.error(`[scheduler] tick failed for ${job.name}`, err);
      }
    }
  } finally {
    running = false;
  }
}

export function startScheduler(log: Pick<Console, 'info' | 'warn' | 'error'> = console): () => void {
  if (process.env.SCHEDULER_DISABLED === 'true') {
    log.info('[scheduler] disabled by SCHEDULER_DISABLED; jobs must be driven externally');
    return () => {};
  }

  const runnable = JOBS.filter((j) => j.run).map((j) => j.name);
  log.info(`[scheduler] starting; runs ${runnable.join(', ') || '(nothing)'} and tracks the rest`);

  const first = setTimeout(() => {
    void runDueJobsNow(log);
    timer = setInterval(() => void runDueJobsNow(log), TICK_MS);
    // Keeping the process alive for a timer whose only job is periodic
    // maintenance would stop a drained instance from exiting.
    timer.unref();
  }, FIRST_TICK_MS);
  first.unref();

  return () => {
    clearTimeout(first);
    if (timer) clearInterval(timer);
    timer = null;
  };
}

/** Per-job health, for GET /cron/status. */
export async function schedulerStatus(): Promise<
  Array<{
    job: string;
    description: string;
    intervalHours: number;
    lastSuccessAt: string | null;
    ageHours: number | null;
    overdue: boolean;
    runsInProcess: boolean;
    lastFailureAt: string | null;
    lastError: string | null;
  }>
> {
  const out = [];
  for (const job of JOBS) {
    const last = await lastRunOf(job.name);
    const { rows: failures } = await adminPool.query<{ started_at: Date; error: string | null }>(
      `SELECT started_at, error FROM public.scheduled_job_runs
        WHERE job = $1 AND outcome = 'failure'
        ORDER BY started_at DESC LIMIT 1`,
      [job.name],
    );
    const failure = failures[0];

    out.push({
      job: job.name,
      description: job.description,
      intervalHours: Math.round(job.intervalMs / 3_600_000),
      lastSuccessAt: last?.started_at.toISOString() ?? null,
      // PostgreSQL and the API host can differ by a few milliseconds (and a
      // remote database can be fractionally ahead). A just-recorded success is
      // still zero hours old, never negative one.
      ageHours: last
        ? Math.max(0, Math.floor((Date.now() - last.started_at.getTime()) / 3_600_000))
        : null,
      overdue: isOverdue(last, job),
      runsInProcess: Boolean(job.run),
      lastFailureAt: failure?.started_at.toISOString() ?? null,
      lastError: failure?.error ?? null,
    });
  }
  return out;
}
