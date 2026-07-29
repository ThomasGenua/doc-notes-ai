import type { Actor } from '../db.js';

/**
 * Authorization predicates, ported from the RLS policies they replace.
 *
 * The central rule: a scope compiles into the query's WHERE clause. It never
 * filters rows after they are fetched. Fetch-then-filter is how application
 * layer authorization usually goes wrong — the count is computed before the
 * filter, pagination pages over rows the caller cannot see, an aggregate is
 * built from unfiltered data, and someone eventually returns the pre-filter
 * array. Compiling to SQL makes the database the thing enforcing the boundary,
 * which is exactly the property RLS had and the property worth preserving.
 *
 * Every scope here corresponds to a policy in supabase/migrations. When you
 * change one, change the other, or delete the policy deliberately.
 */

/** Accumulates bind values so scopes never interpolate into SQL. */
export class ParamBuilder {
  private readonly values: unknown[] = [];

  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }

  get params(): readonly unknown[] {
    return this.values;
  }
}

export type Scope = (alias: string, actor: Actor, p: ParamBuilder) => string;

/** `auth.uid() = physician_id` — the single most common policy in the schema. */
export const ownedByPhysician: Scope = (alias, actor, p) =>
  `${alias}.physician_id = ${p.add(actor.userId)}`;

/**
 * `EXISTS (SELECT 1 FROM patients WHERE id = X.patient_id AND physician_id = auth.uid())`
 * For tables that hang off a patient without carrying physician_id themselves.
 */
export const viaPatientOwnership: Scope = (alias, actor, p) =>
  `EXISTS (SELECT 1 FROM public.patients pt
            WHERE pt.id = ${alias}.patient_id
              AND pt.physician_id = ${p.add(actor.userId)})`;

/** The patients table is its own subject, so ownership is on the row itself. */
export const isOwnPatientRow: Scope = (alias, actor, p) =>
  `${alias}.physician_id = ${p.add(actor.userId)}`;

/**
 * Mirrors private.current_portal_patient_id(). Resolved from the actor's email
 * rather than by calling that function, because the function reads auth.uid(),
 * which is NULL when the API connects as a BYPASSRLS role with no claims GUC.
 *
 * Resolution goes through patient_portal_accounts.email, which is UNIQUE —
 * never patients.email, which is not. That distinction was a real cross-patient
 * data leak; see 20260728160000_fix-patient-portal-email-rls-ambiguity.sql.
 */
export const isOwnPortalRecord: Scope = (alias, actor, p) =>
  `${alias}.patient_id = (SELECT ppa.patient_id
                            FROM public.patient_portal_accounts ppa
                           WHERE ppa.is_active = true
                             AND ppa.email = ${p.add(actor.email)}
                           LIMIT 1)`;

/** The portal user's own row in `patients`, keyed on id rather than patient_id. */
export const isOwnPatientSelf: Scope = (alias, actor, p) =>
  `${alias}.id = (SELECT ppa.patient_id
                    FROM public.patient_portal_accounts ppa
                   WHERE ppa.is_active = true
                     AND ppa.email = ${p.add(actor.email)}
                   LIMIT 1)`;

/**
 * Lab results reach the portal only once the ordering clinician releases them.
 * An unreviewed abnormal result surfacing to a patient is a safety problem, not
 * just a privacy one — see 20260728180000_portal-clinical-access.sql.
 */
export const isReleasedToPatient: Scope = (alias) =>
  `${alias}.released_to_patient = true`;

export const hasRole = (role: string): Scope => (_alias, actor, p) =>
  `EXISTS (SELECT 1 FROM public.user_roles ur
            WHERE ur.user_id = ${p.add(actor.userId)}
              AND ur.role = ${p.add(role)})`;

export const or =
  (...scopes: Scope[]): Scope =>
  (alias, actor, p) =>
    `(${scopes.map((s) => s(alias, actor, p)).join(' OR ')})`;

export const and =
  (...scopes: Scope[]): Scope =>
  (alias, actor, p) =>
    `(${scopes.map((s) => s(alias, actor, p)).join(' AND ')})`;

/**
 * Denies everything. The default for any table/action not explicitly listed in
 * the policy registry, so adding a table without deciding its authorization
 * fails closed rather than exposing it.
 */
export const denyAll: Scope = () => 'false';
