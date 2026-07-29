import type { Actor } from '../db.js';
import {
  ParamBuilder,
  and,
  denyAll,
  isOwnPatientSelf,
  isOwnPortalRecord,
  isReleasedToPatient,
  or,
  ownedByPhysician,
  viaPatientOwnership,
  type Scope,
} from './scopes.js';

export type Action = 'select' | 'insert' | 'update' | 'delete';

type TablePolicy = Partial<Record<Action, Scope>>;

/**
 * The authorization registry: one entry per table, ported from the RLS policies
 * in supabase/migrations. This file is the app-layer equivalent of those 351
 * policies and should be reviewed with the same seriousness.
 *
 * Anything absent is denied — see `scopeFor`. Adding a table to the API without
 * adding it here fails closed.
 */
const POLICIES: Record<string, TablePolicy> = {
  // --- Core clinical record -------------------------------------------------
  patients: {
    select: or(ownedByPhysician, isOwnPatientSelf),
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  patient_notes: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  prescriptions: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  patient_problems: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  vitals: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  immunizations: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  // Patients see only released results. The gate is part of the read scope so
  // it cannot be forgotten at a call site.
  lab_results: {
    select: or(ownedByPhysician, and(isOwnPortalRecord, isReleasedToPatient)),
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  lab_orders: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  appointments: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    // Self-scheduling. Constraining physician_id as well is what stops a
    // patient booking into another practice's calendar.
    insert: or(ownedByPhysician, isOwnPortalRecord),
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  // --- Screenings -----------------------------------------------------------
  // Historically the most dangerous tables in this schema: they carried a
  // USING (true) SELECT policy that made every patient's social-determinants
  // data readable by any authenticated user. Scope them explicitly, always.
  sdoh_screenings: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    insert: or(ownedByPhysician, isOwnPortalRecord),
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  behavioral_screenings: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    insert: or(ownedByPhysician, isOwnPortalRecord),
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  sdoh_factors: {
    select: viaPatientOwnership,
    insert: viaPatientOwnership,
    update: viaPatientOwnership,
    delete: viaPatientOwnership,
  },
  sdoh_referrals: {
    select: viaPatientOwnership,
    insert: viaPatientOwnership,
    update: viaPatientOwnership,
    delete: viaPatientOwnership,
  },

  // --- Portal ---------------------------------------------------------------
  portal_messages: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    insert: or(ownedByPhysician, isOwnPortalRecord),
    update: or(ownedByPhysician, isOwnPortalRecord),
  },
  patient_payments: {
    select: or(viaPatientOwnership, isOwnPortalRecord),
    insert: or(viaPatientOwnership, isOwnPortalRecord),
    update: viaPatientOwnership,
  },
  patient_documents: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  // --- Operational ----------------------------------------------------------
  appointment_reminders: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  // Append-only by design: no update or delete scope exists, so the registry
  // itself refuses those actions rather than relying on a trigger alone.
  audit_logs: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
  },
};

/**
 * Returns the WHERE fragment authorizing `actor` for `action` on `table`.
 * Unknown table or unlisted action denies.
 */
export function scopeFor(
  table: string,
  action: Action,
  alias: string,
  actor: Actor,
  params: ParamBuilder,
): string {
  const scope = POLICIES[table]?.[action] ?? denyAll;
  return scope(alias, actor, params);
}

export function isTableExposed(table: string): boolean {
  return Object.hasOwn(POLICIES, table);
}

/** Table names covered by the registry — used by the coverage test. */
export function registeredTables(): string[] {
  return Object.keys(POLICIES);
}
