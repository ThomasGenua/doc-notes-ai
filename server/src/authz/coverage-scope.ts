import type { Actor } from '../db.js';
import type { ParamBuilder } from './scopes.js';
import type { TenancyMode } from './coverage-rules.js';

/**
 * The grant arm of a chart-table WHERE clause.
 *
 * Deliberately free of imports that read the environment at module load:
 * policies.ts is imported by unit tests that never boot the server, and
 * pulling config.ts in here made them fail before a single assertion ran.
 * The mode is therefore read from the validated process environment at call
 * time. config.ts has already refused to start on an invalid value, so this
 * only ever sees 'solo-clinician' or 'team-coverage'.
 */

export function tenancyMode(): TenancyMode {
  return process.env.PILOT_TENANCY_MODE === 'team-coverage' ? 'team-coverage' : 'solo-clinician';
}

export function coverageEnabled(): boolean {
  return tenancyMode() === 'team-coverage';
}

export const COVERAGE_CHART_TABLES: ReadonlySet<string> = new Set([
  // The chart itself.
  'patients',
  'patient_notes',
  'appointments',
  // The clinical record a covering clinician has to be able to read and add to.
  'prescriptions',
  'patient_problems',
  'vitals',
  'immunizations',
  'lab_results',
  'lab_orders',
  'patient_documents',
  'patient_payments',
  'sdoh_screenings',
  'behavioral_screenings',
  'pgx_panels',
  'education_assignments',
  'referrals',
  'care_plans',
  'tasks',
  'patient_instructions',
  'clinical_alerts',
  'care_gaps',
  'form_drafts',
  'form_draft_exports',
  'ohip_claims',
  'patient_data_requests',
  'consent_directives',
  'privacy_breaches',
  'note_supplements',
]);

/**
 * Note history tables carry note_id rather than patient_id. A covering
 * clinician who may read the note must be able to read its addenda, revisions
 * and co-signatures, or the chart they are working from is silently
 * incomplete. These are read-only through the grant: writes stay with the
 * author/attestor policies that already enforce who may add one.
 */
export const COVERAGE_VIA_NOTE_TABLES: ReadonlySet<string> = new Set([
  'note_addenda',
  'note_revisions',
  'note_cosignatures',
]);

/**
 * The grant arm of a chart-table scope, or null when coverage does not apply.
 *
 * Select/delete: the grantee reaches the row when a grant for its patient is
 * active. Insert/update: the same, plus the row must stay on the chart it
 * belongs to — a grantee writes the owner's chart, never their own.
 */
export function chartCoverageScope(
  table: string,
  action: 'select' | 'insert' | 'update' | 'delete',
  alias: string,
  actor: Actor,
  p: ParamBuilder,
): string | null {
  if (!coverageEnabled()) return null;

  if ((action === 'select' || action === 'delete') && COVERAGE_VIA_NOTE_TABLES.has(table)) {
    const grantee = p.add(actor.userId);
    return `EXISTS (SELECT 1 FROM public.patient_notes n
                       JOIN public.chart_coverage_grants g ON g.patient_id = n.patient_id
                      WHERE n.id = ${alias}.note_id
                        AND g.grantee_user_id = ${grantee}
                        AND g.revoked_at IS NULL
                        AND g.starts_at <= now()
                        AND g.ends_at > now())`;
  }

  if (!COVERAGE_CHART_TABLES.has(table)) return null;

  const patientColumn = table === 'patients' ? 'id' : 'patient_id';
  const grantee = p.add(actor.userId);
  const active = `EXISTS (SELECT 1 FROM public.chart_coverage_grants g
                            WHERE g.patient_id = ${alias}.${patientColumn}
                              AND g.grantee_user_id = ${grantee}
                              AND g.revoked_at IS NULL
                              AND g.starts_at <= now()
                              AND g.ends_at > now())`;
  if (action === 'select' || action === 'delete') return active;

  return `(${active} AND ${alias}.physician_id = (SELECT pt.physician_id
                                                    FROM public.patients pt
                                                   WHERE pt.id = ${alias}.${patientColumn}))`;
}
