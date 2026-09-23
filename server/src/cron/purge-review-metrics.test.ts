import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * The pilot-measurement retention purge (purge-review-metrics.ts).
 *
 * What matters: with no retention configured it deletes nothing at all — the
 * operator has not decided, so nothing is decided for them — and with one
 * configured it removes only rows past it, never a session on a note that is
 * still being reviewed.
 */

const here = dirname(fileURLToPath(import.meta.url));
const configModule = join(here, '..', 'config.ts');

/** config.ts validates at import, so each case boots it in a child process (as config-urls.test.ts does). */
function boot(value: string | undefined): { ok: boolean; stderr: string } {
  try {
    execFileSync(process.execPath, ['--import', 'tsx', '-e', `import(${JSON.stringify(pathToFileURL(configModule).href)})`], {
      env: {
        PATH: process.env.PATH,
        DATABASE_URL: 'postgres://user:pw@localhost:5432/db',
        JWT_SIGNING_KEY: 'a-signing-key-that-is-at-least-32-bytes-long',
        ...(value === undefined ? {} : { PILOT_METRICS_RETENTION_DAYS: value }),
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, stderr: '' };
  } catch (err) {
    return { ok: false, stderr: String((err as { stderr?: string }).stderr ?? err) };
  }
}

describe('PILOT_METRICS_RETENTION_DAYS', () => {
  it('boots with it unset, or empty as compose passes an unset variable', () => {
    assert.equal(boot(undefined).ok, true);
    assert.equal(boot('').ok, true);
  });

  it('refuses a retention short enough to be a typo', () => {
    const result = boot('7');
    assert.equal(result.ok, false);
    assert.match(result.stderr, /PILOT_METRICS_RETENTION_DAYS must be at least 30/);
  });

  it('accepts a real retention period', () => {
    assert.equal(boot('365').ok, true);
  });
});

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('purge-review-metrics', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let config: typeof import('../config.js').config;
  let runReviewMetricsPurge: typeof import('./purge-review-metrics.js').runReviewMetricsPurge;
  const physicianId = randomUUID();
  const ids = {
    closedLongAgo: randomUUID(),
    closedRecently: randomUUID(),
    openStillActive: randomUUID(),
    openAbandonedLongAgo: randomUUID(),
    eventLongAgo: randomUUID(),
    eventRecent: randomUUID(),
  };

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');
    ({ config } = await import('../config.js'));
    ({ runReviewMetricsPurge } = await import('./purge-review-metrics.js'));

    await db.withoutActor(async (tx) => {
      await tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [
        physicianId,
        `retention-${physicianId}@test.local`,
      ]);
      const session = (id: string, opened: string, heartbeat: string, closed: string | null) =>
        tx.query(
          `INSERT INTO public.note_review_sessions
             (id, physician_id, note_id, device_id, opened_at, last_heartbeat_at, closed_at, close_reason)
           VALUES ($1, $2, $3, $4, now() - $5::interval, now() - $6::interval,
                   now() - $7::interval, CASE WHEN $7::interval IS NULL THEN NULL ELSE 'unmount' END)`,
          [id, physicianId, randomUUID(), randomUUID(), opened, heartbeat, closed],
        );
      await session(ids.closedLongAgo, '90 days', '89 days', '89 days');
      await session(ids.closedRecently, '2 days', '1 day', '1 day');
      // Opened long ago but heartbeating today: a note someone is reviewing now.
      await session(ids.openStillActive, '60 days', '1 minute', null);
      await session(ids.openAbandonedLongAgo, '80 days', '80 days', null);

      const event = (id: string, age: string) =>
        tx.query(
          `INSERT INTO public.pilot_metric_events (id, physician_id, event, created_at) VALUES ($1, $2, 'note_drafted', now() - $3::interval)`,
          [id, physicianId, age],
        );
      await event(ids.eventLongAgo, '120 days');
      await event(ids.eventRecent, '3 days');
    });
  });

  after(async () => {
    config.PILOT_METRICS_RETENTION_DAYS = undefined;
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.note_review_sessions WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.pilot_metric_events WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.users WHERE id = $1`, [physicianId]);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  const surviving = async () => {
    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ id: string }>(
        `SELECT id FROM public.note_review_sessions WHERE physician_id = $1
         UNION ALL SELECT id FROM public.pilot_metric_events WHERE physician_id = $1`,
        [physicianId],
      ),
    );
    return new Set(rows.map((r) => r.id));
  };

  it('deletes nothing while no retention is configured', async () => {
    config.PILOT_METRICS_RETENTION_DAYS = undefined;
    const result = await runReviewMetricsPurge();
    assert.deepEqual(result, { retentionDays: null, sessions: 0, events: 0, dryRun: false });
    assert.equal((await surviving()).size, 6);
  });

  it('counts without deleting on a dry run', async () => {
    config.PILOT_METRICS_RETENTION_DAYS = 30;
    const result = await runReviewMetricsPurge({ dryRun: true });
    assert.equal(result.dryRun, true);
    assert.ok(result.sessions >= 2 && result.events >= 1, JSON.stringify(result));
    assert.equal((await surviving()).size, 6);
  });

  it('deletes only rows past the retention period, and never a session still being reviewed', async () => {
    config.PILOT_METRICS_RETENTION_DAYS = 30;
    const result = await runReviewMetricsPurge();
    assert.ok(result.sessions >= 2 && result.events >= 1, JSON.stringify(result));

    const left = await surviving();
    assert.deepEqual(
      [...left].sort(),
      [ids.closedRecently, ids.openStillActive, ids.eventRecent].sort(),
      'wrong rows survived the purge',
    );
  });
});
