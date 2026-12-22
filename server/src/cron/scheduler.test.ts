import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

/**
 * The scheduled-job ledger and the status it drives.
 *
 * Issue #16's real complaint is not that a job was broken — it is that nobody
 * could tell whether anything was running. So what is asserted here is mostly
 * about visibility: that a job with no runner is reported overdue rather than
 * quietly omitted, that a failure is distinguishable from an absence, and that
 * the status endpoint returns a status code a monitor can act on without
 * parsing anything.
 *
 * Requires a database, gated like the rest.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('scheduled jobs', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let scheduler: typeof import('./scheduler.js');
  let jobs: typeof import('./jobs.js');

  before(async () => {
    // The backup runner is attached; tests of the ledger do not need a dump.
    process.env.BACKUP_DISABLED = 'true';
    db = await import('../db.js');
    scheduler = await import('./scheduler.js');
    jobs = await import('./jobs.js');
  });

  beforeEach(async () => {
    await db.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.scheduled_job_runs`);
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.scheduled_job_runs`);
    });
    await db?.pool.end();
  });

  const statusOf = async (name: string) => (await scheduler.schedulerStatus()).find((j) => j.job === name);

  it('reports a job that has never run as overdue', async () => {
    // The state this repository is actually in for backups. "No rows" must not
    // read as "fine" — that is the failure mode being fixed.
    const backup = await statusOf('backup');
    assert.ok(backup, 'backup must be tracked');
    assert.equal(backup.overdue, true);
    assert.equal(backup.lastSuccessAt, null);
    assert.equal(backup.runsInProcess, true, 'this process takes the backup');
  });

  it('stops reporting overdue once a run is recorded', async () => {
    await db.withoutActor(async (tx) => {
      await tx.query(
        `SELECT public.record_job_run('backup', 'success', '{"size":"12 MB"}'::jsonb)`,
      );
    });

    const backup = await statusOf('backup');
    assert.equal(backup?.overdue, false);
    assert.ok(backup?.lastSuccessAt, 'a recorded run must show a timestamp');
    assert.equal(backup?.ageHours, 0);
  });

  it('goes overdue again once the interval and its grace have passed', async () => {
    const job = jobs.findJob('backup')!;
    const stale = new Date(Date.now() - (job.intervalMs + job.graceMs + 60_000));
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.scheduled_job_runs (job, started_at, finished_at, outcome)
         VALUES ('backup', $1, $1, 'success')`,
        [stale],
      );
    });

    assert.equal((await statusOf('backup'))?.overdue, true);
  });

  it('does not count a failed run as having run', async () => {
    // A backup that fails every night and one that nobody schedules are
    // different problems, and the second is not fixed by the first happening.
    await db.withoutActor(async (tx) => {
      await tx.query(
        `SELECT public.record_job_run('backup', 'failure', '{}'::jsonb, 'no space left on device')`,
      );
    });

    const backup = await statusOf('backup');
    assert.equal(backup?.overdue, true, 'a failure must not satisfy the schedule');
    assert.equal(backup?.lastSuccessAt, null);
    assert.equal(backup?.lastError, 'no space left on device', 'the reason must survive');
  });

  it('refuses an outcome that is neither success nor failure', async () => {
    // The column has a CHECK, but the function is what shell scripts call, and
    // a typo there should fail loudly rather than write an unreadable row.
    await assert.rejects(
      db.withoutActor(async (tx) => {
        await tx.query(`SELECT public.record_job_run('backup', 'probably-fine')`);
      }),
      /success or failure/,
    );
  });

  it('tracks every job in the registry, including the ones it cannot run', async () => {
    const status = await scheduler.schedulerStatus();
    assert.deepEqual(
      status.map((j) => j.job).sort(),
      jobs.JOBS.map((j) => j.name).sort(),
      'status must cover the registry exactly — a job missing from it is invisible',
    );
    assert.ok(
      status.some((j) => !j.runsInProcess),
      'at least one job is expected to be externally driven; if that changed, so should this test',
    );
  });

  it('actually runs a due job and records it', async () => {
    // The property that was missing. Driven through the same code path the
    // timer calls, so this is the scheduler running the purge, not a test
    // calling the purge directly and calling that a schedule.
    const quiet = { info: () => {}, warn: () => {}, error: () => {} };
    await scheduler.runDueJobsNow(quiet);

    const purge = await statusOf('purge-encounter-audio');
    assert.equal(purge?.overdue, false, 'the purge must have run');
    assert.ok(purge?.lastSuccessAt, 'and must be recorded as having run');
    const uploads = await statusOf('purge-recording-uploads');
    assert.ok(uploads?.lastSuccessAt, 'durable upload cleanup must be scheduled, not just exported');
    assert.equal(jobs.JOBS.find(job => job.name === 'purge-recording-uploads')?.intervalMs, 10 * 60_000);
  });

  it('does not run a job that is not yet due', async () => {
    const quiet = { info: () => {}, warn: () => {}, error: () => {} };
    await scheduler.runDueJobsNow(quiet);
    await scheduler.runDueJobsNow(quiet);

    const runs = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.scheduled_job_runs WHERE job = 'purge-encounter-audio'`,
      );
      return Number(rows[0]!.n);
    });

    assert.equal(runs, 1, 'a second tick inside the interval must not re-run it');
  });

  it('leaves a failed job alone for an hour instead of trying again at every tick', async () => {
    // The daily backup, failing, dumped the whole database every five minutes.
    const quiet = { info: () => {}, warn: () => {}, error: () => {} };
    const failedMinutesAgo = (minutes: number) =>
      db.withoutActor(async (tx) => {
        await tx.query(`DELETE FROM public.scheduled_job_runs`);
        await tx.query(
          `INSERT INTO public.scheduled_job_runs (job, started_at, finished_at, outcome, error)
           VALUES ('purge-review-metrics', now() - make_interval(mins => $1::int), now(), 'failure', 'synthetic')`,
          [minutes],
        );
      });

    await failedMinutesAgo(10);
    await scheduler.runDueJobsNow(quiet);
    assert.equal((await statusOf('purge-review-metrics'))?.lastSuccessAt, null, 'it ran again ten minutes after failing');

    await failedMinutesAgo(61);
    await scheduler.runDueJobsNow(quiet);
    assert.ok((await statusOf('purge-review-metrics'))?.lastSuccessAt, 'and must be tried again after the hour');
  });

  it('counts a run in which everything failed as a failure, and keeps its numbers', () => {
    // Every reminder refused by the mail provider used to be recorded as a success.
    const reminders = (result: { sent: number; failed: number }) =>
      jobs.outcomeOf('Reminder emails', result, result.sent);
    assert.throws(
      () => reminders({ sent: 0, failed: 3 }),
      (err: unknown) => err instanceof jobs.JobFailed && /3 failed/.test(err.message) && err.detail.failed === 3,
    );
    assert.deepEqual(reminders({ sent: 2, failed: 1 }), { detail: { sent: 2, failed: 1 } });
    assert.deepEqual(reminders({ sent: 0, failed: 0 }), { detail: { sent: 0, failed: 0 } });
  });

  it('keeps the ledger out of the data API', async () => {
    // 0005_grant_sweep.sql runs after every migration in platform/ and grants
    // authenticated full DML on every public table, so this table is exposed by
    // default. The RLS policy is what closes it, and it is worth an assertion
    // because the grant is invisible from the migration that adds the table.
    const actor = { userId: '00000000-0000-0000-0000-000000000001', email: 'nobody@test.local' };

    // A real row to try to read, written by the operator path.
    await db.withoutActor(async (tx) => {
      await tx.query(`SELECT public.record_job_run('backup', 'success')`);
    });

    const rows = await db.withActor(actor, async (tx) => {
      const { rows } = await tx.query(`SELECT * FROM public.scheduled_job_runs`);
      return rows;
    });
    assert.deepEqual(rows, [], 'a signed-in user must not read the job ledger');

    // Separate transaction: the refused insert aborts the one it runs in, so
    // asserting both in one would fail on the abort rather than on the policy.
    await assert.rejects(
      db.withActor(actor, async (tx) => {
        await tx.query(
          `INSERT INTO public.scheduled_job_runs (job, outcome) VALUES ('backup', 'success')`,
        );
      }),
      'a signed-in user must not write the job ledger',
    );
  });
});
