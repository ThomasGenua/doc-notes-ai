import { config } from '../config.js';
import { withoutActor } from '../db.js';

/**
 * Deletes pilot measurement rows older than PILOT_METRICS_RETENTION_DAYS:
 * note_review_sessions (server/migrations/0016) and pilot_metric_events.
 *
 * Neither table holds clinical text (check-schema invariant 9), but every row
 * names a physician and most name a note, and nothing else ever removes them.
 * With retention unset this deletes nothing and says so — the operator chooses
 * how long a pilot's measurements are kept.
 *
 * A review session ages from its last sign of activity, so a note still being
 * reviewed keeps its sessions. One left unsigned for longer than the retention
 * period loses its oldest sessions, and the review time recorded when it is
 * finally signed counts only what remains.
 */

export interface ReviewMetricsPurgeResult {
  retentionDays: number | null;
  sessions: number;
  events: number;
  dryRun: boolean;
}

export async function runReviewMetricsPurge(options: { dryRun?: boolean } = {}): Promise<ReviewMetricsPurgeResult> {
  const dryRun = options.dryRun ?? false;
  const retentionDays = config.PILOT_METRICS_RETENTION_DAYS ?? null;
  if (retentionDays === null) return { retentionDays, sessions: 0, events: 0, dryRun };

  const sessionsExpired = `coalesce(closed_at, last_heartbeat_at) < now() - make_interval(days => $1)`;
  const eventsExpired = `created_at < now() - make_interval(days => $1)`;

  return withoutActor(async (tx) => {
    if (dryRun) {
      const count = async (table: string, where: string) =>
        Number(
          (await tx.query<{ n: string }>(`SELECT count(*) AS n FROM public.${table} WHERE ${where}`, [retentionDays]))
            .rows[0]!.n,
        );
      return {
        retentionDays,
        sessions: await count('note_review_sessions', sessionsExpired),
        events: await count('pilot_metric_events', eventsExpired),
        dryRun,
      };
    }
    const sessions = await tx.query(`DELETE FROM public.note_review_sessions WHERE ${sessionsExpired}`, [retentionDays]);
    const events = await tx.query(`DELETE FROM public.pilot_metric_events WHERE ${eventsExpired}`, [retentionDays]);
    return { retentionDays, sessions: sessions.rowCount ?? 0, events: events.rowCount ?? 0, dryRun };
  });
}
