import type { Actor } from '../db.js';
import {
  ParamBuilder,
  and,
  authenticatedOnly,
  columnIsTrue,
  denyAll,
  hasRole,
  isOwnPatientSelf,
  isOwnPortalPhysician,
  isOwnPortalRecord,
  isPracticeAdminFor,
  isPracticeMemberFor,
  isReleasedToPatient,
  or,
  ownedByColumn,
  ownedByPhysician,
  viaJoin,
  viaPatientOwnership,
  type Scope,
} from './scopes.js';
import { chartCoverageScope } from './coverage-scope.js';

export type Action = 'select' | 'insert' | 'update' | 'delete';

type TablePolicy = Partial<Record<Action, Scope>>;

// One-off scopes used by exactly one table, kept out of scopes.ts because
// nothing else composes them.

/** practices.delete: owner only, not admin — narrower than isPracticeAdminFor. */
const isPracticeOwner: Scope = (alias, actor, p) =>
  `EXISTS (SELECT 1 FROM public.practice_members pm
            WHERE pm.practice_id = ${alias}.id
              AND pm.user_id = ${p.add(actor.userId)}
              AND pm.role = 'owner'
              AND pm.is_active = true)`;

/**
 * practice_members.insert: an account enrols only itself, as owner, in a
 * practice it created. Colleagues are added by an operator; see
 * server/migrations/0047 for why an admin may not add anyone else.
 */
const enrolsSelfInOwnPractice: Scope = (alias, actor, p) => {
  const self = p.add(actor.userId);
  return `(${alias}.user_id = ${self} AND ${alias}.role = ${p.add('owner')}
            AND EXISTS (SELECT 1 FROM public.practices pr
                         WHERE pr.id = ${alias}.practice_id AND pr.created_by = ${self}))`;
};

/** break_glass_access.insert: physician plus a minimum justification length. */
const validBreakGlassRequest: Scope = (alias, actor, p) =>
  `(${ownedByPhysician(alias, actor, p)} AND length(${alias}.reason) >= 10)`;

/**
 * A write to a per-patient clinical row: the writer's own physician_id AND,
 * when the row names a patient, one of the writer's own patients.
 *
 * physician_id = actor alone let a physician file a note, prescription,
 * vital, lab result or appointment against another physician's patient. The
 * portal then showed it to that patient, and the audit stream filed it under
 * the writer, so the treating physician never saw it. NULL is allowed because
 * some of these rows have no patient yet — an appointment for a walk-in. The
 * RLS policies carry the same predicate (20260916120000_write-policies-
 * check-patient-ownership.sql); this is the API refusing before they have to.
 */
const patientIsNullOrOwned: Scope = (alias, actor, p) =>
  `(${alias}.patient_id IS NULL OR ${viaPatientOwnership(alias, actor, p)})`;
const writesOwnPatient: Scope = and(ownedByPhysician, patientIsNullOrOwned);

/**
 * What a portal self-booking may look like: the shape the self-scheduling
 * screen sends and nothing wider. Without this the row's status, duration,
 * time and overlap_override were the caller's to choose, and overlap_override
 * is the one that skips the conflict trigger. A call link is the clinician's:
 * "Join call" opens it, so one chosen through the portal could send the
 * clinician anywhere. Mirrors the RLS policy in
 * 20260916130000_portal-write-shape-and-append-only-consent.sql, as amended by
 * server/migrations/0073_appointment_call_link.sql.
 */
const portalBookingShape: Scope = (alias) =>
  `(${alias}.status = 'scheduled'
    AND ${alias}.overlap_override IS NOT TRUE
    AND ${alias}.duration_minutes BETWEEN 5 AND 60
    AND ${alias}.scheduled_at > now()
    AND ${alias}.call_link IS NULL)`;

/**
 * user_roles.insert: a physician may grant the 'patient' role to someone else,
 * but never to themselves and never to an account that already holds a staff
 * role — otherwise role assignment is admin-only (see the plain hasRole('admin')
 * used for update/delete on this table).
 */
const physicianAssignsPatientRole: Scope = (alias, actor, p) =>
  `(${hasRole('physician')(alias, actor, p)}
    AND ${alias}.role = ${p.add('patient')}
    AND ${alias}.user_id <> ${p.add(actor.userId)}
    AND NOT EXISTS (SELECT 1 FROM public.user_roles ur
                      WHERE ur.user_id = ${alias}.user_id
                        AND ur.role = ANY(${p.add(['physician', 'admin', 'nurse', 'medical_assistant', 'front_desk', 'billing'])})))`;

/** patient_feedback: owning physician (via patient or appointment) or any active practice member. */
const ownsOrPracticeMemberOfFeedback: Scope = or(
  viaJoin('patients', 'patient_id', 'physician_id'),
  viaJoin('appointments', 'appointment_id', 'physician_id'),
  isPracticeMemberFor('practice_id'),
);

/** consent_forms: owning physician (via patient) or any active practice member. */
const ownsOrPracticeMemberOfConsent: Scope = or(
  viaJoin('patients', 'patient_id', 'physician_id'),
  isPracticeMemberFor('practice_id'),
);

/**
 * The authorization registry: one entry per table, ported from the RLS policies
 * in database/migrations. This file is the app-layer equivalent of those 351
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
    // Archive via RPC. A DELETE here would still be refused by the
    // retention trigger; denying it in the registry means the API 403s
    // before the trigger has to.
    delete: denyAll,
  },
  patient_notes: {
    select: ownedByPhysician,
    insert: writesOwnPatient,
    update: writesOwnPatient,
    // Unsigned drafts may be deleted. Signed notes are refused by trigger.
    delete: ownedByPhysician,
  },
  note_addenda: {
    select: viaJoin('patient_notes', 'note_id'),
    insert: ownedByPhysician,
  },
  // Revisions are written by the snapshot trigger on patient_notes and by
  // cosign_note(); cosignatures only by cosign_note(). Nothing in the app
  // inserts either through this API, and an insert here was the one path by
  // which a row could be filed against another physician's note — a
  // fabricated co-signature, or a revision in someone else's history — with
  // only the writer's own id checked. Refused, so the SQL functions are the
  // only way in.
  note_revisions: {
    select: or(ownedByPhysician, viaJoin('patient_notes', 'note_id')),
    insert: denyAll,
  },
  note_cosignatures: {
    select: or(ownedByPhysician, ownedByColumn('attested_by'), viaJoin('patient_notes', 'note_id')),
    insert: denyAll,
  },
  // Approval is not proof the note reached the clinic EMR. The certified EMR
  // remains the system of record; these rows only track the handoff.
  emr_handoffs: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
  },
  // Open recordings and where their audio segments live. Pointers and
  // counters only; the audio itself is in object storage. No delete: a
  // recording is claimed or discarded by status, so the pilot can tell a
  // rescued encounter from an abandoned one.
  encounter_recordings: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
  },
  // Unsaved edits to a note, one row per note. Deleted when the note is saved
  // or the draft discarded, so delete is granted here where most clinical
  // tables refuse it: a draft is working material, not a record.
  note_drafts: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  // The same for a note that has not been saved for the first time, so has no
  // row of its own to hang one from (migration 0142). It names a patient once
  // one is chosen, and only one of the clinician's own.
  new_note_drafts: {
    select: ownedByPhysician,
    insert: writesOwnPatient,
    update: writesOwnPatient,
    delete: ownedByPhysician,
  },

  // Drafting form answers from a chart.
  //
  // No delete on either. A draft is the working state of a document somebody
  // may have to account for, and an export record is evidence that an artifact
  // was produced — the database refuses to rewrite that one at all.
  form_drafts: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
  },
  form_draft_exports: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
  },
  emr_handoff_events: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    // Append-only, matching the SQL policies.
  },
  interop_messages: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
  },
  // OHIP claims and their MC EDT batch ledger. Delete only while draft: once
  // a claim has been named by a generated file it is a ledger entry, and the
  // SQL policy enforces the same line. Row scope only here — WHICH updates a
  // row may take (status transitions, frozen content after batching) is the
  // ohip_claims_guard_transition trigger, the same layer that guards signed
  // notes, because /data PATCH reaches the table without the /billing routes.
  ohip_claims: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: (alias, actor, p) =>
      `(${ownedByPhysician(alias, actor, p)} AND ${alias}.status = 'draft')`,
  },
  ohip_claim_batches: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
  },
  // The ministry's answer to a batch. Written by /billing/ohip/remittances,
  // never by /data, and immutable once imported: a ledger of what the ministry
  // said is evidence, not a draft. Read is scoped to the physician like the
  // claims it reconciles.
  ohip_remittances: {
    select: ownedByPhysician,
  },
  ohip_remittance_lines: {
    select: ownedByPhysician,
  },
  // Outbound fax ledger. Rows are created and driven by the /fax routes, but
  // they belong to the physician who sent them; no delete, because "we faxed
  // it" is exactly the claim this table exists to prove or refute.
  fax_jobs: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
  },
  prescriptions: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    insert: writesOwnPatient,
    update: writesOwnPatient,
    delete: ownedByPhysician,
  },
  patient_problems: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    insert: writesOwnPatient,
    update: writesOwnPatient,
    delete: ownedByPhysician,
  },
  vitals: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    insert: writesOwnPatient,
    update: writesOwnPatient,
    delete: ownedByPhysician,
  },
  immunizations: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    insert: writesOwnPatient,
    update: writesOwnPatient,
    delete: ownedByPhysician,
  },

  // Patients see only released results. The gate is part of the read scope so
  // it cannot be forgotten at a call site.
  lab_results: {
    select: or(ownedByPhysician, and(isOwnPortalRecord, isReleasedToPatient)),
    insert: writesOwnPatient,
    update: writesOwnPatient,
    delete: ownedByPhysician,
  },
  lab_orders: {
    select: ownedByPhysician,
    insert: writesOwnPatient,
    update: writesOwnPatient,
    delete: ownedByPhysician,
  },

  appointments: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    // Self-scheduling. Constraining physician_id as well is what stops a
    // patient booking into another practice's calendar — the comment said so
    // while the scope checked only patient_id; it does now.
    insert: or(writesOwnPatient, and(isOwnPortalRecord, and(isOwnPortalPhysician, portalBookingShape))),
    update: writesOwnPatient,
    delete: ownedByPhysician,
  },
  appointment_events: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    // No update or delete: history is append-only, matching the SQL policies.
  },

  // --- Screenings -----------------------------------------------------------
  // Historically the most dangerous tables in this schema: they carried a
  // USING (true) SELECT policy that made every patient's social-determinants
  // data readable by any authenticated user. Scope them explicitly, always.
  //
  // A portal patient's row carries their own physician, stamped by the database
  // (server/migrations/0140): checked after the insert like the rest, so a
  // screening can neither be filed to another physician nor be left with none.
  sdoh_screenings: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    insert: or(ownedByPhysician, and(isOwnPortalRecord, isOwnPortalPhysician)),
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  behavioral_screenings: {
    select: or(ownedByPhysician, isOwnPortalRecord),
    insert: or(ownedByPhysician, and(isOwnPortalRecord, isOwnPortalPhysician)),
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  // Pharmacogenomic panels. Physician-only on every action, deliberately not
  // reachable through the portal the way screenings are: returning a raw
  // genotype to a patient is a counselling decision, not a display one, and
  // nothing here supports that conversation. Mirrors the RLS policies in
  // database/migrations/20260811130000_pgx-panels-table.sql.
  pgx_panels: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  pilot_metric_events: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    // No update or delete, matching the SQL policies: a metric a clinician can
    // edit after the fact is not a measurement. The absence here is the API
    // refusing before RLS ever has to.
  },
  note_review_sessions: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    // No delete, matching the SQL policies: a review-time record a clinician
    // can delete is not a measurement, same reasoning as pilot_metric_events.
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
    select: and(or(ownedByPhysician, isOwnPortalRecord),(alias)=>`NOT public.portal_message_withdrawn(${alias}.thread_root_id)`),
    // A patient's message goes to their own physician's inbox, not to a
    // physician_id of the client's choosing.
    insert: or(writesOwnPatient, and(isOwnPortalRecord, isOwnPortalPhysician)),
    update: and(or(writesOwnPatient, isOwnPortalRecord),(alias)=>`NOT public.portal_message_withdrawn(${alias}.thread_root_id)`),
  },
  // Read-only through the API. Care gap outreach checks which of the selected
  // patients can actually receive a portal message before it writes any, and
  // that check reaches the accounts of the reading physician's own patients —
  // hence viaPatientOwnership rather than a column on this table. Provisioning
  // and deactivation are not exposed here: no write scope exists, so the
  // registry refuses them outright.
  patient_portal_accounts: {
    select: or(viaPatientOwnership, isOwnPortalRecord),
  },
  patient_payments: {
    select: or(viaPatientOwnership, isOwnPortalRecord),
    insert: or(viaPatientOwnership, isOwnPortalRecord),
    update: viaPatientOwnership,
  },
  patient_documents: {
    select: and(ownedByPhysician,(alias)=>`${alias}.withdrawn_at IS NULL`),
    insert: writesOwnPatient,
    update: and(writesOwnPatient,(alias)=>`${alias}.withdrawn_at IS NULL`),
    delete: ownedByPhysician,
  },

  // --- Operational ----------------------------------------------------------
  appointment_reminders: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  // Patient education handouts. Scoped through the patient rather than by
  // physician_id, like the other per-patient clinical tables: whoever holds the
  // chart sees what the patient was given, which is the point of moving it out
  // of one clinician's browser. Mirrors
  // 20260812050000_education-assignments-table.sql.
  education_assignments: {
    select: viaPatientOwnership,
    insert: viaPatientOwnership,
    update: viaPatientOwnership,
    delete: viaPatientOwnership,
  },

  // Post-visit clinician dictation on a draft note.
  //
  // Scoped through the note rather than by its own physician_id: the row
  // carries both, the trigger holds them consistent, and reading through the
  // note means a supplement cannot outlive the ownership of the thing it
  // supplements. No delete — a supplement is a record of what was dictated,
  // and the cancelled case is `applied_at IS NULL`, not absence.
  note_supplements: {
    select: viaJoin('patient_notes', 'note_id'),
    insert: viaJoin('patient_notes', 'note_id'),
    // Only to stamp applied_at; the database refuses every other change.
    update: viaJoin('patient_notes', 'note_id'),
  },

  // The four screens added on 2026-09-04 — annual health exams, eConsults,
  // group visits and patient instructions.
  //
  // Their tables, RLS and UI all shipped; the registry entries did not. The
  // data route is an allowlist, so every one of those 23 queries answered "No
  // such resource" no matter what RLS said, and `check:queries` has been
  // failing on main ever since. Nothing here grants access the database does
  // not already grant — each scope is a transcription of the policy in
  // 20260904154507, which is the point: the API is meant to enforce the same
  // rule, not a second one that drifts.
  //
  // All three views are `unreviewed` in VIEW_READINESS, so none of this is in
  // the pilot build. Registering the tables makes main coherent; it does not
  // put a screen in front of a clinician.

  health_exams: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  econsults: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  // Hangs off the econsult's ownership rather than carrying its own, matching
  // the EXISTS in its RLS policy.
  econsult_messages: {
    select: viaJoin('econsults', 'econsult_id'),
    insert: viaJoin('econsults', 'econsult_id'),
    update: viaJoin('econsults', 'econsult_id'),
    delete: viaJoin('econsults', 'econsult_id'),
  },

  group_visits: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  group_visit_attendees: {
    select: viaJoin('group_visits', 'group_visit_id'),
    insert: viaJoin('group_visits', 'group_visit_id'),
    update: viaJoin('group_visits', 'group_visit_id'),
    delete: viaJoin('group_visits', 'group_visit_id'),
  },

  // DELIBERATELY NARROWER THAN THE DATABASE. The RLS on this table carries a
  // second SELECT arm — `released_to_patient = true AND patient_id =
  // private.current_portal_patient_id()` — which would be written here as
  // `or(ownedByPhysician, and(isOwnPortalRecord, isReleasedToPatient))`, the
  // same expression lab_results uses.
  //
  // It is left out. Mirroring it would turn on a portal screen
  // (PatientPortalInstructions) that has never been reviewed and is not part
  // of the pilot, and this change is here to make main green, not to release
  // anything to patients. The API refusing what RLS would allow is the safe
  // direction; the reverse would not be. Add the portal arm when the screen is
  // reviewed, not before.
  patient_instructions: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  // Reusable patient-correspondence templates. Physician-scoped with no
  // practice arm, for the same reason as saved_searches rather than a different
  // one: the body is free text a clinician may type patient detail into, and
  // the application has no shared/private switch, so a practice arm would share
  // every draft with no way to turn it off. Mirrors
  // 20260812060000_letter-templates-table.sql.
  letter_templates: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  // A clinician's saved global-search queries. Physician-scoped with no
  // practice arm: on this app a search term is usually a patient name, and
  // which patients someone looks up most often is a personal working list
  // rather than shared clinic data.
  saved_searches: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  // A doctor's own note shortcuts (".htn"). Patient-free, owner-only, the same
  // rule as the RLS policy in server/migrations/0079.
  smart_phrases: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  // Practice vaccine stock. No patient is named in any row — the record of who
  // received a lot is in immunizations — so this is the one clinical-adjacent
  // table here that carries no PHI.
  //
  // Reachable by the clinician who received the lot OR by any active member of
  // the owning practice: a fridge is shared, and a per-clinician view of it
  // means no number on the screen describes the actual stock. The physician_id
  // arm is not just a fallback for solo clinicians — it is what keeps rows
  // created before practice_id existed reachable at all.
  //
  // Insert is narrower on purpose: a member may add stock to their practice but
  // may not attribute the receipt to a colleague, so physician_id is pinned to
  // the caller. Mirrors 20260812030000_vaccine-lots-practice-scope.sql.
  vaccine_lots: {
    select: or(ownedByPhysician, isPracticeMemberFor('practice_id')),
    insert: ownedByPhysician,
    update: or(ownedByPhysician, isPracticeMemberFor('practice_id')),
    delete: or(ownedByPhysician, isPracticeMemberFor('practice_id')),
  },

  // Append-only by design: no update or delete scope exists, so the registry
  // itself refuses those actions rather than relying on a trigger alone.
  audit_logs: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
  },

  // The ACK trail for inbound HL7 messages. Append-only for the same reason
  // audit_logs is: it records what arrived and what was answered.
  //
  // Absent from this registry until now, which meant every write from
  // HL7LabInterfaceView was refused with "No such resource" — and that write
  // did not check its error, so the screen reported a parsed message and
  // generated an ACK while the log of it silently never existed. The database
  // has had an RLS policy for this table the whole time; only the application
  // layer had never heard of it.
  hl7_message_log: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
  },

  // The record of every migration that recomputed audit_logs hashes. Read-only
  // to everyone signed in, and writable by nobody through this API: rows are
  // written by the migration that does the rewriting, so an insert or update
  // arriving over HTTP would be someone fabricating provenance for a chain.
  //
  // Readable by all authenticated users rather than scoped to a physician,
  // because the question it answers — "was this audit trail ever rewritten,
  // and what did the rewrite erase" — is one a clinician should be able to ask
  // without going through the operator who would have done the rewriting.
  // Mirrors 20260812070000_audit-chain-append-order.sql.
  audit_chain_rebaselines: {
    select: authenticatedOnly,
  },

  // The 62 tables below were found missing from this registry by actually
  // clicking through the frontend in a real browser against a booted server —
  // every one of them 403'd with "No such resource" despite the app querying
  // them directly. Ported from the live pg_policies state of a database with
  // the full migration history applied (not re-derived from migration diffs,
  // which can be superseded by later ALTER/DROP POLICY statements), the same
  // way the table above this comment already was.

  // --- Simple physician ownership, all four actions --------------------------
  appointment_waitlist: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  care_gaps: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  care_plans: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  cds_rule_fires: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  chat_conversations: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  claim_payments: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  claim_scrub_results: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  claims: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  clinical_alerts: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  custom_forms: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  disease_flowsheets: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  era_batches: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  fee_schedules: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  fhir_subscriptions: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  incident_reports: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  inventory_items: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  medication_favorites: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  medication_reconciliations: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  message_templates: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  note_templates: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  order_set_fires: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  order_sets: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  patient_insurance: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  patient_risk_scores: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  payers: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  payment_plans: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  prior_authorizations: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  provider_credentials: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  provider_productivity: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  recall_list: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  referrals: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  rpm_enrollments: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  superbills: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  tasks: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },

  // --- Simple physician ownership, partial action set (no policy = deny) -----
  // Privacy breach log and consent directives (server/migrations/0081). No
  // delete: a breach record must outlive its 24-month / five-year retention,
  // and a directive ends by withdrawn_on so the chart shows what was in force.
  privacy_breaches: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    update: ownedByPhysician,
  },
  consent_directives: {
    select: ownedByPhysician,
    insert: and(ownedByPhysician, viaPatientOwnership),
    update: and(ownedByPhysician, viaPatientOwnership),
  },
  // Patient export/deletion request log (server/migrations/0083). No delete:
  // it is the record of how each request was answered.
  patient_data_requests: {
    select: ownedByPhysician,
    insert: and(ownedByPhysician, viaPatientOwnership),
    update: and(ownedByPhysician, viaPatientOwnership),
  },
  fhir_subscription_deliveries: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
  },
  inventory_transactions: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    delete: ownedByPhysician,
  },
  pinned_patients: {
    select: ownedByPhysician,
    insert: ownedByPhysician,
    delete: ownedByPhysician,
  },

  // --- Physician OR a named secondary owner -----------------------------------
  bhm_caseload: {
    select: or(ownedByPhysician, ownedByColumn('care_manager_id')),
    insert: ownedByPhysician,
    update: or(ownedByPhysician, ownedByColumn('care_manager_id')),
    delete: ownedByPhysician,
  },
  psych_consult_reviews: {
    select: or(ownedByPhysician, ownedByColumn('consultant_id')),
    insert: ownedByPhysician,
    update: or(ownedByPhysician, ownedByColumn('consultant_id')),
    delete: ownedByPhysician,
  },

  // --- user_id ownership (not physician_id) -----------------------------------
  ai_outputs: {
    select: or(ownedByColumn('user_id'), hasRole('admin')),
    insert: ownedByColumn('user_id'),
    update: ownedByColumn('user_id'),
  },
  evidence_queries: {
    select: ownedByColumn('user_id'),
    insert: ownedByColumn('user_id'),
    delete: ownedByColumn('user_id'),
  },
  login_history: {
    select: ownedByColumn('user_id'),
    insert: ownedByColumn('user_id'),
  },
  onboarding_progress: {
    select: ownedByColumn('user_id'),
    insert: ownedByColumn('user_id'),
    update: ownedByColumn('user_id'),
    delete: ownedByColumn('user_id'),
  },
  // Phase 2 stores only the clinician's non-secret OSCAR deployment URL and
  // readiness state. Authorization credentials and synchronization are not
  // implemented here.
  oscar_integration_settings: {
    select: ownedByColumn('user_id'),
    insert: ownedByColumn('user_id'),
    update: ownedByColumn('user_id'),
    delete: ownedByColumn('user_id'),
  },
  // No delete policy: a physician's own row is removed only via account
  // deletion's server-side cascade (account/delete.ts), never through here.
  profiles: {
    select: ownedByColumn('user_id'),
    insert: ownedByColumn('user_id'),
    update: ownedByColumn('user_id'),
  },
  compliance_records: {
    select: ownedByColumn('staff_id'),
    insert: ownedByColumn('staff_id'),
    update: ownedByColumn('staff_id'),
    delete: ownedByColumn('staff_id'),
  },
  staff_schedules: {
    select: ownedByColumn('staff_id'),
    insert: ownedByColumn('staff_id'),
    update: ownedByColumn('staff_id'),
    delete: ownedByColumn('staff_id'),
  },

  // --- Ownership via a join to another owned table ----------------------------
  chat_messages: {
    select: viaJoin('chat_conversations', 'conversation_id', 'physician_id'),
    insert: viaJoin('chat_conversations', 'conversation_id', 'physician_id'),
  },
  rpm_alerts: {
    select: viaJoin('rpm_enrollments', 'enrollment_id', 'physician_id'),
    insert: viaJoin('rpm_enrollments', 'enrollment_id', 'physician_id'),
    update: viaJoin('rpm_enrollments', 'enrollment_id', 'physician_id'),
    delete: viaJoin('rpm_enrollments', 'enrollment_id', 'physician_id'),
  },
  rpm_readings: {
    select: viaJoin('rpm_enrollments', 'enrollment_id', 'physician_id'),
    insert: viaJoin('rpm_enrollments', 'enrollment_id', 'physician_id'),
    update: viaJoin('rpm_enrollments', 'enrollment_id', 'physician_id'),
    delete: viaJoin('rpm_enrollments', 'enrollment_id', 'physician_id'),
  },
  audit_log_reviews: {
    select: and(ownedByColumn('reviewer_id'), viaJoin('audit_logs', 'audit_log_id', 'physician_id')),
    insert: and(ownedByColumn('reviewer_id'), viaJoin('audit_logs', 'audit_log_id', 'physician_id')),
    update: and(ownedByColumn('reviewer_id'), viaJoin('audit_logs', 'audit_log_id', 'physician_id')),
    delete: and(ownedByColumn('reviewer_id'), viaJoin('audit_logs', 'audit_log_id', 'physician_id')),
  },

  // --- Portal-adjacent -------------------------------------------------------
  intake_forms: {
    select: or(ownedByPhysician, and(isOwnPortalPhysician, columnIsTrue('is_active'))),
    insert: ownedByPhysician,
    update: ownedByPhysician,
    delete: ownedByPhysician,
  },
  intake_responses: {
    select: or(isOwnPortalRecord, viaJoin('intake_forms', 'form_id', 'physician_id')),
    insert: isOwnPortalRecord,
    update: or(isOwnPortalRecord, viaJoin('intake_forms', 'form_id', 'physician_id')),
  },
  patient_feedback: {
    select: or(ownsOrPracticeMemberOfFeedback, isOwnPortalRecord),
    insert: or(ownsOrPracticeMemberOfFeedback, isOwnPortalRecord),
    update: ownsOrPracticeMemberOfFeedback,
    delete: ownsOrPracticeMemberOfFeedback,
  },
  consent_forms: {
    select: ownsOrPracticeMemberOfConsent,
    insert: ownsOrPracticeMemberOfConsent,
    update: ownsOrPracticeMemberOfConsent,
    delete: ownsOrPracticeMemberOfConsent,
  },
  break_glass_access: {
    select: or(ownedByPhysician, hasRole('admin')),
    insert: validBreakGlassRequest,
  },

  // --- Practice / multi-tenant -------------------------------------------------
  practices: {
    // Creator OR member, matching the RLS policy. The creator branch is what
    // lets INSERT ... RETURNING see the row it just wrote, before the owner
    // practice_members row exists — see migration 20260814093000.
    select: or(ownedByColumn('created_by'), isPracticeMemberFor('id')),
    insert: ownedByColumn('created_by'),
    update: isPracticeAdminFor('id'),
    delete: isPracticeOwner,
  },
  practice_members: {
    select: isPracticeMemberFor('practice_id'),
    insert: enrolsSelfInOwnPractice,
    update: isPracticeAdminFor('practice_id'),
    delete: isPracticeAdminFor('practice_id'),
  },
  practice_locations: {
    select: isPracticeMemberFor('practice_id'),
    insert: isPracticeAdminFor('practice_id'),
    update: isPracticeAdminFor('practice_id'),
    delete: isPracticeAdminFor('practice_id'),
  },
  provider_messages: {
    select: isPracticeMemberFor('practice_id'),
    insert: and(ownedByColumn('sender_id'), isPracticeMemberFor('practice_id')),
    update: or(ownedByColumn('recipient_id'), ownedByColumn('sender_id')),
  },

  // --- Public-to-any-authenticated-user reads, admin-only writes --------------
  community_resources: {
    select: authenticatedOnly,
    insert: or(hasRole('admin'), hasRole('physician'), hasRole('nurse'), hasRole('medical_assistant')),
    update: or(hasRole('admin'), hasRole('physician'), hasRole('nurse'), hasRole('medical_assistant')),
    delete: or(hasRole('admin'), hasRole('physician'), hasRole('nurse'), hasRole('medical_assistant')),
  },
  role_permissions: {
    select: authenticatedOnly,
    insert: hasRole('admin'),
    update: hasRole('admin'),
    delete: hasRole('admin'),
  },

  // --- Role assignment: admin-only, plus one narrow physician carve-out -------
  user_roles: {
    select: ownedByColumn('user_id'),
    insert: or(hasRole('admin'), physicianAssignsPatientRole),
    update: hasRole('admin'),
    delete: hasRole('admin'),
  },
};

/**
 * Returns the WHERE fragment authorizing `actor` for `action` on `table`.
 * Unknown table or unlisted action denies.
 *
 * Coverage grants are added here rather than in each table's entry so there is
 * exactly one place the chart's grant arm exists. It applies only to the
 * tables listed in COVERAGE_CHART_TABLES and only to actions the registry
 * already allows, so an unregistered table still fails closed. In solo mode
 * chartCoverageScope() returns null and the fragment is unchanged.
 */
export function scopeFor(
  table: string,
  action: Action,
  alias: string,
  actor: Actor,
  params: ParamBuilder,
): string {
  const registered = POLICIES[table]?.[action];
  if (!registered) return denyAll(alias, actor, params);
  // An explicit deny is a decision, not an empty slot: coverage must never be
  // OR-ed into it (note_revisions.insert, note_cosignatures.insert, and every
  // table whose delete is refused would otherwise gain a grantee arm).
  if (registered === denyAll) return registered(alias, actor, params);
  const base = registered(alias, actor, params);
  if (table.startsWith('ohip_')) {
    const currentCountry = 'SELECT country FROM private.preferred_practice(' + params.add(actor.userId) + ')';
    // Reviewed claims and their batches are edited only through the signed-visit workflow.
    // Apply this to insert too, since /data uses the post-write scope for upserts.
    const legacy = table === 'ohip_claims'
      ? ` AND NOT EXISTS(SELECT 1 FROM private.ohip_reviews r WHERE r.claim_id=${alias}.id)`
      : table === 'ohip_claim_batches' ? ` AND NOT EXISTS(SELECT 1 FROM private.ohip_attempts a WHERE a.batch_id=${alias}.id)` : '';
    return '(' + base + legacy + " AND COALESCE((" + currentCountry + "), 'CA') = 'CA')";
  }
  const coverage = chartCoverageScope(table, action, alias, actor, params);
  return coverage ? `(${base} OR ${coverage})` : base;
}

export function isTableExposed(table: string): boolean {
  return Object.hasOwn(POLICIES, table);
}

/** Table names covered by the registry — used by the coverage test. */
export function registeredTables(): string[] {
  return Object.keys(POLICIES);
}
