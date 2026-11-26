/**
 * Coverage-grant decisions, with no database and no clock of their own.
 *
 * The rule these encode is the one the SQL in
 * server/migrations/0108_chart_coverage_grants.sql and the access helper in
 * ./coverage.ts apply: a chart is reachable when the caller owns it, or when
 * team coverage is on and an unrevoked grant for that patient is inside its
 * window. Kept pure so the boundary cases — exactly at starts_at, exactly at
 * ends_at, revoked a second ago — can be tested without a live database, and
 * so the API and the RLS function cannot drift on what "active" means.
 */

export type TenancyMode = 'solo-clinician' | 'team-coverage';

export const COVERAGE_ROLES = ['locum', 'covering', 'resident', 'np', 'nurse'] as const;
export type CoverageRole = (typeof COVERAGE_ROLES)[number];

/** A longer window is a tenancy change, not cover for a shift. */
export const MAX_COVERAGE_DAYS = 90;
export const MAX_REASON_LENGTH = 500;
const DAY_MS = 86_400_000;

export interface CoverageWindow {
  startsAt: Date;
  endsAt: Date;
  reason: string;
}

/**
 * Returns the operator-facing problem with a proposed window, or null when it
 * is acceptable. The same limits are CHECK constraints on the table; this is
 * the version that can name the problem in a response.
 */
export function validateCoverageWindow(input: CoverageWindow): string | null {
  if (Number.isNaN(input.startsAt.getTime()) || Number.isNaN(input.endsAt.getTime())) {
    return 'Choose a start and an end for the coverage.';
  }
  if (input.endsAt.getTime() <= input.startsAt.getTime()) {
    return 'The coverage must end after it starts.';
  }
  if (input.endsAt.getTime() - input.startsAt.getTime() > MAX_COVERAGE_DAYS * DAY_MS) {
    return `Coverage is limited to ${MAX_COVERAGE_DAYS} days.`;
  }
  const reason = input.reason.trim();
  if (reason.length === 0) return 'Say why this chart is being covered.';
  if (reason.length > MAX_REASON_LENGTH) return `Keep the reason under ${MAX_REASON_LENGTH} characters.`;
  return null;
}

/** The grant's window, as at `now`. starts_at is inclusive; ends_at is not. */
export type CoverageGrantState = 'active' | 'not_started' | 'expired' | 'revoked';

export interface CoverageGrantFacts {
  startsAt: Date;
  endsAt: Date;
  revokedAt: Date | null;
}

export function coverageGrantState(grant: CoverageGrantFacts, now: Date): CoverageGrantState {
  if (grant.revokedAt !== null) return 'revoked';
  if (now.getTime() < grant.startsAt.getTime()) return 'not_started';
  if (now.getTime() >= grant.endsAt.getTime()) return 'expired';
  return 'active';
}

export interface ChartAccessFacts {
  mode: TenancyMode;
  isOwner: boolean;
  /** The caller's grant for THIS patient, if one exists at all. */
  grant: CoverageGrantFacts | null;
  now: Date;
}

/**
 * The single decision. `write` is accepted by canAccessChart because callers
 * must state the access they need, but every coverage role currently carries
 * read and write equally; a future read-only role would narrow here.
 */
export function chartAccessDecision(facts: ChartAccessFacts): boolean {
  if (facts.isOwner) return true;
  if (facts.mode !== 'team-coverage') return false;
  return facts.grant !== null && coverageGrantState(facts.grant, facts.now) === 'active';
}

/**
 * Solo tenancy is inert by construction: the server refuses to boot while a
 * grant row exists. This is the check index.ts runs. Returning the message
 * rather than throwing keeps it testable.
 */
export function soloModeViolation(mode: TenancyMode, grantCount: number): string | null {
  if (mode !== 'solo-clinician' || grantCount <= 0) return null;
  return `PILOT_TENANCY_MODE=solo-clinician but ${grantCount} chart coverage grant(s) exist. `
    + 'Coverage grants are inert in solo mode; revoke them, or set PILOT_TENANCY_MODE=team-coverage '
    + 'deliberately before starting a team-covered clinic.';
}
