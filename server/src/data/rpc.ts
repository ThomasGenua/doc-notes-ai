import { Router, type Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { withActor } from '../db.js';
import { notifyAdminsOfVerificationSubmission } from '../platform/notifyAdmins.js';

/**
 * A narrow, allowlisted RPC surface.
 *
 * The client has always exposed `supabase.rpc(name, args)` — it POSTs to
 * `/rpc/<name>` — and the server had no such route, so every call would have
 * 404'd. Nothing called it, which is the only reason that went unnoticed.
 *
 * It exists now for one reason: some writes are two rows that must both happen
 * or neither. Creating a practice is the example that forced it. The client did
 * it as two HTTP requests — insert the practice, then insert the owner
 * membership — and when the second failed the first had already committed,
 * leaving a practice nobody was a member of: unadministrable, and invisible to
 * everyone but its creator. Two requests cannot be one transaction; a function
 * can.
 *
 * ALLOWLISTED, NOT GENERIC. PostgREST exposes every function in the schema and
 * relies on GRANT to decide what may be called. That is a large surface to get
 * right on a database that carries PHI, and this server does not need it: the
 * set of functions the frontend legitimately calls is small enough to enumerate
 * and review. A function absent from the map below is a 404 whether it exists
 * or not.
 *
 * Arguments are passed by NAME, from the names declared here rather than from
 * the request, so a caller cannot reach a parameter this file does not list.
 * Values are bound as parameters, never interpolated.
 *
 * Calls run through withActor, so `auth.uid()` inside the function is the
 * caller and RLS applies exactly as it does to a direct write. The functions
 * are deliberately SECURITY INVOKER for that reason — a SECURITY DEFINER
 * function here would quietly remove the row-level checks that are the whole
 * point of the standalone server enforcing RLS.
 */

interface RpcSpec {
  /**
   * The SQL function name, spelled out as a literal here. The query text
   * interpolates this value and never the name from the request path, so no
   * request string reaches the SQL text.
   */
  sql: string;
  /** Parameter names, exactly as the SQL function declares them. */
  params: readonly string[];
  /** Names the caller must supply. Everything else falls back to the SQL default. */
  required?: readonly string[];
}

/**
 * Exported so scripts/check-queries.ts can hold the frontend's `supabase.rpc()`
 * call sites to this list — a call to a function absent from it is a 404, and
 * that should be a build failure rather than a runtime one.
 */
export const FUNCTIONS: Record<string, RpcSpec> = {
  review_appointment_import: {
    sql: 'review_appointment_import',
    params: ['p_rows', 'p_time_zone', 'p_confirm'],
    required: ['p_rows', 'p_time_zone'],
  },
  complete_scribe_setup: {
    sql: 'complete_scribe_setup',
    params: ['p_skip', 'p_full_name', 'p_specialty', 'p_license', 'p_country',
      'p_practice_name', 'p_npi', 'p_note_length', 'p_note_format',
      'p_note_organization', 'p_clinic_time_zone'],
  },
  create_practice: {
    sql: 'create_practice',
    params: ['p_name', 'p_country', 'p_subdivision', 'p_address', 'p_phone', 'p_email', 'p_npi'],
    required: ['p_name'],
  },
  add_note_addendum: {
    sql: 'add_note_addendum',
    params: ['p_note_id', 'p_body', 'p_reason'],
    required: ['p_note_id', 'p_body', 'p_reason'],
  },
  cosign_note: {
    sql: 'cosign_note',
    params: ['p_note_id', 'p_cosigner_id'],
    required: ['p_note_id'],
  },
  archive_patients: {
    sql: 'archive_patients',
    params: ['p_ids', 'p_reason', 'p_idempotency_key'],
    required: ['p_ids', 'p_reason'],
  },
  reactivate_patient: {
    sql: 'reactivate_patient',
    params: ['p_id'],
    required: ['p_id'],
  },
  set_patient_legal_hold: {
    sql: 'set_patient_legal_hold',
    params: ['p_id', 'p_held', 'p_retention_until'],
    required: ['p_id', 'p_held'],
  },
  merge_patients: {
    sql: 'merge_patients',
    params: ['p_keep', 'p_duplicate', 'p_idempotency_key'],
    required: ['p_keep', 'p_duplicate'],
  },
  post_era_batch: {
    sql: 'post_era_batch',
    params: ['p_payload', 'p_idempotency_key'],
    required: ['p_payload'],
  },
  create_prescription_with_override: {
    sql: 'create_prescription_with_override',
    params: ['p_prescription', 'p_allergy_alert', 'p_fires', 'p_idempotency_key'],
    required: ['p_prescription'],
  },
  submit_intake: {
    sql: 'submit_intake',
    params: ['p_form_id', 'p_patient_id', 'p_responses', 'p_appointment_id', 'p_idempotency_key'],
    required: ['p_form_id', 'p_patient_id', 'p_responses'],
  },
  acknowledge_referral_report: {
    sql: 'acknowledge_referral_report',
    params: ['p_referral_id', 'p_idempotency_key'],
    required: ['p_referral_id'],
  },
  record_emr_export_attempt: {
    sql: 'record_emr_export_attempt',
    params: ['p_note_id', 'p_destination', 'p_method', 'p_document_hash', 'p_failure_code'],
    required: ['p_note_id', 'p_destination', 'p_method'],
  },
  confirm_emr_export: {
    sql: 'confirm_emr_export',
    params: ['p_note_id', 'p_destination', 'p_method', 'p_document_hash'],
    required: ['p_note_id'],
  },
  // The reviewed selection, created in one transaction. p_note_version is the
  // staleness gate rather than an optional extra: without it a selection
  // reviewed against text that has since been rewritten still applies.
  create_note_follow_up_tasks: {
    sql: 'create_note_follow_up_tasks',
    params: ['p_note_id', 'p_note_version', 'p_tasks', 'p_idempotency_key'],
    required: ['p_note_id', 'p_tasks'],
  },
  note_follow_up_tasks: {
    sql: 'note_follow_up_tasks',
    params: ['p_note_id'],
    required: ['p_note_id'],
  },
  reconcile_task_source: {
    sql: 'reconcile_task_source',
    params: ['p_task_id'],
    required: ['p_task_id'],
  },
  // Completing, reopening, rescheduling or withdrawing a follow-up commitment.
  // p_expected_updated_at is required for the same reason p_note_version is on
  // creation: it is the state the clinician was looking at, and a task that
  // moved in another tab since then must be refused rather than overwritten.
  act_on_follow_up_task: {
    sql: 'act_on_follow_up_task',
    params: [
      'p_task_id',
      'p_action',
      'p_expected_updated_at',
      'p_outcome',
      'p_due_date',
      'p_note',
      'p_idempotency_key',
    ],
    required: ['p_task_id', 'p_action', 'p_expected_updated_at'],
  },
  follow_up_task_history: {
    sql: 'follow_up_task_history',
    params: ['p_task_id'],
    required: ['p_task_id'],
  },
  set_task_reminder: {
    sql: 'set_task_reminder',
    params: ['p_task_id', 'p_expected_updated_at', 'p_action', 'p_until', 'p_idempotency_key'],
    required: ['p_task_id', 'p_expected_updated_at', 'p_action'],
  },
  clinic_today: { sql: 'clinic_today', params: [] },
  due_task_reminders: { sql: 'due_task_reminders', params: ['p_limit'] },
  // Closes this physician's own review sessions abandoned without a clean
  // pagehide (crash, killed process, OS sleep). Called opportunistically by
  // the client on every note visit; no required params, the SQL default
  // (300s) applies when omitted.
  close_stale_review_sessions: {
    sql: 'close_stale_review_sessions',
    params: ['p_timeout_seconds'],
  },
  // The one SECURITY DEFINER function on this list, on purpose: the portal
  // booking screen has to know which slots its physician already has taken,
  // and the portal row policy — correctly — shows a patient only their own
  // appointments, so reading the table made every slot look free. The
  // function returns times and durations only, for the caller's own physician
  // (private.current_portal_physician_id(), keyed on auth.uid()), over at most
  // two days. A non-portal caller gets no rows.
  portal_booked_slots: {
    sql: 'portal_booked_slots',
    params: ['p_from', 'p_to'],
    required: ['p_from', 'p_to'],
  },
};

export function rpcRoutes(app: Express): void {
  const router = Router();

  // Per clinician, and sized for one: this route carries every function above,
  // and the note screen alone calls several of them per visit (its follow-up
  // list, review sessions, each action on a commitment). At 60 the follow-up
  // end-to-end spec, one clinician on its own, came within five of the limit,
  // and the full suite crossed it. Still well under the global per-clinician
  // limit in app.ts.
  router.post('/rpc/:function', authenticate, limiter(120, 60_000), async (request, response) => {
    const { function: name } = request.params as { function: string };
    // Object.hasOwn, not a plain index — `FUNCTIONS['constructor']` or
    // `FUNCTIONS['toString']` resolves through the prototype chain to a real
    // function object, which passes a bare `!spec` check and then throws
    // trying to read `.params` off it. Not an injection (the query never
    // runs), but an unhandled exception where a clean 404 belongs.
    const spec = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
    if (!spec) {
      // Same answer whether the function is unknown or merely not exposed, so
      // the API does not confirm what exists in the schema.
      return void response.status(404).json({ error: 'No such function' });
    }

    const body = (request.body ?? {}) as Record<string, unknown>;

    for (const required of spec.required ?? []) {
      if (body[required] === undefined || body[required] === null) {
        return void response.status(400).json({ error: `${required} is required` });
      }
    }

    // Only parameters this file declares, in this file's order, and only those
    // the caller actually supplied — so an omitted argument gets the function's
    // own default rather than a null that would override it.
    const supplied = spec.params.filter((p) => body[p] !== undefined);
    const args = supplied.map((p, i) => `${p} => $${i + 1}`).join(', ');
    const values = supplied.map((p) => body[p]);

    const result = await withActor(request.actor, async (tx) => {
      const { rows } = await tx.query<{ row: unknown }>(
        `SELECT to_jsonb(f) AS row FROM public.${spec.sql}(${args}) AS f`,
        values,
      );
      return rows[0]?.row ?? null;
    });

    // Setup is where a clinician gives a licence number. The administrators
    // named in ADMIN_VERIFICATION_RECIPIENTS hear about each account once
    // (the notifier keeps a ledger), with a pointer to the console and no
    // licence in the mail. Not awaited: a mail provider that is slow or down
    // must not hold up, or fail, the clinician's setup.
    if (name === 'complete_scribe_setup' && typeof body.p_license === 'string' && body.p_license.trim()) {
      void notifyAdminsOfVerificationSubmission(request.actor.userId).catch((error) => {
        console.error('administrator notification failed', error);
      });
    }

    return void response.json(result);
  });

  app.use(router);
}
