import type { Actor, Executor } from '../db.js';
import { adminPool, withoutActor } from '../db.js';
import {
  chartAccessDecision,
  soloModeViolation,
  type CoverageGrantFacts,
} from './coverage-rules.js';
import { tenancyMode } from './coverage-scope.js';

/**
 * Timed chart coverage, applied at the two places a chart is reached:
 *
 *   * coverage-scope.ts compiles the grant into the same WHERE clause the
 *     authz registry already builds, so every /data query (the chart screens)
 *     uses one predicate rather than a second, parallel check.
 *   * canAccessChart() is the point check for route code that names one
 *     patient before it reads or writes. It returns exactly what the SQL
 *     predicate would: owner, or an active team-coverage grant.
 *
 * The SQL is gated on PILOT_TENANCY_MODE there as well as in the database: in
 * solo mode no grant arm is added at all, so a database that somehow holds a
 * grant still behaves as it did before team coverage existed. index.ts refuses
 * to start in that state rather than leaving it to be discovered at a chart.
 */

export interface ChartAccessOptions {
  /** The access the caller needs. Every coverage role carries read and write today. */
  write: boolean;
  /** A transaction to read inside. Defaults to the admin pool. */
  executor?: Executor;
  now?: Date;
}

/**
 * Whether `actor` may reach `patientId`'s chart.
 *
 * The owner is always allowed, in either mode. Anyone else needs team coverage
 * and a grant for THIS patient that is unrevoked and inside its window. An
 * expired, revoked, not-yet-started or different-patient grant is a false, not
 * an error, so a route can answer 404 without confirming which patients exist.
 */
export async function canAccessChart(
  actor: Actor,
  patientId: string,
  options: ChartAccessOptions,
): Promise<boolean> {
  const executor = options.executor ?? adminPool;
  const now = options.now ?? new Date();
  const { rows } = await executor.query<{
    is_owner: boolean;
    starts_at: Date | null;
    ends_at: Date | null;
    revoked_at: Date | null;
  }>(
    `SELECT p.physician_id = $2 AS is_owner,
            g.starts_at, g.ends_at, g.revoked_at
       FROM public.patients p
       LEFT JOIN LATERAL (
         SELECT starts_at, ends_at, revoked_at
           FROM public.chart_coverage_grants
          WHERE patient_id = p.id
            AND grantee_user_id = $2
          ORDER BY (revoked_at IS NULL AND starts_at <= $3 AND ends_at > $3) DESC,
                   starts_at DESC
          LIMIT 1
       ) g ON true
      WHERE p.id = $1`,
    [patientId, actor.userId, now.toISOString()],
  );

  const row = rows[0];
  if (!row) return false;

  const grant: CoverageGrantFacts | null = row.starts_at && row.ends_at
    ? { startsAt: row.starts_at, endsAt: row.ends_at, revokedAt: row.revoked_at }
    : null;

  return chartAccessDecision({
    mode: tenancyMode(),
    isOwner: row.is_owner,
    grant,
    now,
  });
}

/**
 * The boot check. In solo mode, a grant row means somebody believes a second
 * clinician has chart access this deployment will not honour. Failing at boot
 * is the loud version; ignoring the row would silently leave a clinic that
 * thinks it is covered unable to open the chart.
 *
 * A missing table means migration 0108 has not been applied, which is a
 * separate, visible problem; the check reports it and lets the server start,
 * because refusing to boot on an unmigrated database would replace a readable
 * error with an outage.
 */
export async function assertCoverageMode(): Promise<void> {
  if (tenancyMode() === 'team-coverage') return;
  try {
    const count = await withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        'SELECT count(*)::text AS n FROM public.chart_coverage_grants',
      );
      return Number(rows[0]?.n ?? 0);
    });
    const message = soloModeViolation(tenancyMode(), count);
    if (message) throw new Error(message);
  } catch (error) {
    if ((error as { code?: string }).code === '42P01') {
      console.warn('[tenancy] chart_coverage_grants is absent; run migration 0108 before enabling team coverage');
      return;
    }
    throw error;
  }
}
