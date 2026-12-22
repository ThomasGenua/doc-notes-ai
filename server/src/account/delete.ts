import { Router, type Express, type Request } from 'express';
import type { PoolClient } from 'pg';
import { authenticate, limiter } from '../middleware.js';
import { adminPool } from '../db.js';
import { config } from '../config.js';
import {
  BillingNotStopped,
  closeClinics,
  endSubscriptions,
  ownedClinics,
  paysForSomething,
  renewAgain,
  stopRenewals,
  type ClosingBilling,
} from '../billing/close-account.js';
import { objectStoreConfigured, purgeObjectsOwnedBy } from '../storage/purgePrefix.js';
import { announceAccessEnded } from '../auth/access-ended.js';
import { reauthRefusal } from './reauth.js';

/**
 * Ported from delete-account/index.ts, including its ordering (children
 * before patients before the profile) to satisfy foreign-key constraints.
 *
 * audit_logs is deliberately excluded, exactly as in the original — the audit
 * trail is retained after account closure rather than deleted with the
 * account. It has no foreign key to public.users (see audit_phi_change() in
 * the audit migration), so it survives this regardless.
 *
 * This still runs on adminPool (no RLS scoping applied), because a physician
 * deleting their account must be able to remove every row across every one
 * of these tables, which their own scoped access already permits by
 * ownership — the elevation here is about bypassing the per-request actor
 * plumbing, not about granting access beyond their own data, since every
 * DELETE below is still filtered to their own user id.
 *
 * WHAT MAKES THE ORDER MATTER. Deleting a patient sets patient_id NULL in
 * appointments, notes, vitals, tasks and others (ON DELETE SET NULL), and
 * deleting the user fails while anything still names it with NO ACTION. The
 * database's own protections refuse to let that happen quietly: vitals are
 * immutable and require a patient, a signed note cannot be edited, a visit
 * that has started cannot lose its patient, OHIP claims and EMR hand-offs
 * hold NO ACTION references to the user. Loosening those triggers would
 * weaken protections that exist for good reason, so instead the rows that
 * would block are deleted first, in dependency order. The route sets
 * app.allow_destructive_purge for the transaction, which is what lets a signed
 * note be deleted here and nowhere else.
 *
 * FAIL FAST. A failed step used to be logged and skipped, on the theory that
 * one table should not stop the rest of an irreversible deletion. But the
 * final DELETE of the user row rolls the whole transaction back if anything
 * still references it, so a skipped step either produced a 500 with the cause
 * buried in a warning, or (for a step that only failed for its own reasons)
 * quietly left data behind under a "permanently deleted" message. Now the first
 * failure aborts and rolls back everything, names the step in the log, and
 * leaves the account exactly as it was.
 */
interface DeletionStep {
  table: string;
  /** DELETE ... $1 = the physician's user id. */
  sql: string;
}

const byPhysician = (table: string): DeletionStep => ({
  table,
  sql: `DELETE FROM public."${table}" WHERE physician_id = $1`,
});

/** For a table with a patient_id but no physician_id of its own. */
const byPatient = (table: string): DeletionStep => ({
  table,
  sql: `DELETE FROM public."${table}" WHERE patient_id IN (SELECT id FROM public.patients WHERE physician_id = $1)`,
});

/**
 * In dependency order. Each entry's reason, where it is not obvious:
 *   task_events -> tasks              tasks.patient_id / physician have no cascade
 *   scribe_workspaces                 note_id is NO ACTION against patient_notes
 *   encounter_recordings              SET NULL on patient runs the identity trigger
 *   fax_jobs, emr_handoff_events,
 *   emr_handoffs, ohip_claims,
 *   ohip_claim_batches                physician_id is NO ACTION against users
 *   interop_messages                  lab_order_id is NO ACTION against lab_orders
 *   patient_payments, superbills      patient_id / appointment_id are NO ACTION
 *   vitals                            see deleteVitals()
 *   lab_orders before lab_results     lab_orders.result_id is NO ACTION
 *   patient_notes before appointments a signed note cannot lose its visit
 */
const ACCOUNT_DELETION_STEPS: readonly (DeletionStep | 'vitals')[] = [
  byPhysician('smart_phrases'),
  byPhysician('result_followthrough_events'),
  byPhysician('clinic_action_links'),
  byPhysician('clinic_work_coverage'),
  byPhysician('clinic_coverage_events'),
  byPhysician('result_followthrough'),
  byPhysician('medication_comparison_reviews'),
  byPhysician('visit_intake_reviews'),
  byPhysician('visit_intake_amendments'),
  byPhysician('visit_intakes'),
  byPhysician('clinic_pdf_draft_versions'),
  byPhysician('clinic_pdf_drafts'),
  byPhysician('clinic_pdf_copies'),
  byPhysician('clinic_pdf_publications'),
  byPhysician('clinic_pdf_templates'),
  byPhysician('task_handoff_events'),
  byPhysician('task_handoffs'),
  // Pilot clinical records with no cascading link of their own. referral_events
  // cascades from referrals; fax_jobs (deleted below) only points at them.
  byPhysician('referrals'),
  byPhysician('appointment_briefs'),
  byPhysician('task_events'),
  byPhysician('tasks'),
  byPhysician('scribe_workspaces'),
  byPhysician('scribe_phrases'),
  byPhysician('physician_documentation_observations'),
  byPhysician('physician_documentation_preferences'),
  byPhysician('encounter_recordings'),
  byPhysician('fax_jobs'),
  byPhysician('interop_messages'),
  byPhysician('emr_handoff_events'),
  byPhysician('emr_handoffs'),
  // Remittance lines before claims: a matched line points at a claim with
  // ON DELETE SET NULL, and deleting the claim first would null that pointer
  // while the line's matched state still asserts one. Empty the answer first.
  byPhysician('ohip_remittance_lines'),
  byPhysician('ohip_remittances'),
  byPhysician('ohip_claims'),
  byPhysician('ohip_claim_batches'),
  byPatient('patient_payments'),
  byPhysician('superbills'),
  'vitals',
  byPhysician('portal_messages'),
  byPhysician('document_text_reviews'),
  byPhysician('patient_documents'),
  byPhysician('chart_letters'),
  byPhysician('patient_notes'),
  byPhysician('patient_problems'),
  byPhysician('prescriptions'),
  byPhysician('lab_orders'),
  byPhysician('lab_results'),
  byPhysician('immunizations'),
  byPhysician('appointments'),
  byPhysician('appointment_waitlist'),
  byPhysician('care_gaps'),
  byPhysician('clinical_alerts'),
  byPhysician('pinned_patients'),
  byPhysician('patients'),
  // chat_messages has no physician_id and cascades from its conversation, so
  // deleting the conversations removes them. (Listing it here always failed.)
  byPhysician('chat_conversations'),
  byPhysician('medication_favorites'),
  byPhysician('message_templates'),
  byPhysician('note_templates'),
];

/** Every table an account deletion empties of the physician's rows, for tests and for the dialog's wording. */
export const ACCOUNT_DELETION_TABLES: readonly string[] = [
  ...ACCOUNT_DELETION_STEPS.map((step) => (step === 'vitals' ? 'vitals' : step.table)),
  'chat_messages',
  'profiles',
];

/**
 * Tables that hold a physician's rows and are NOT removed by an account
 * deletion — either on purpose or because nobody has decided. Each has a
 * physician_id (or user_id) with no cascading link to public.users and is not
 * reached by cascade from anything deleted above.
 *
 * Kept on purpose: the audit trail (audit_logs, break_glass_access, login
 * records) and the append-only AI-consent history and merge log.
 *
 * Not yet decided: everything else. These hold clinician data from tools the
 * pilot does not ship — care plans, flowsheets, billing claims and
 * remittances, AI request logs, order sets and the like — that the deletion
 * has never reached. The privacy policy and the deletion dialog say so. Extending it is a per-table
 * decision about clinical-record retention (Ontario physicians keep records for
 * ten years) versus the promise of a complete deletion; it is a one-line change
 * here plus a step above. delete-coverage.test.ts fails when a table appears
 * that is in neither list, so a new table cannot be forgotten by default.
 */
export const RETAINED_AFTER_DELETION: readonly string[] = [
  // Temporary opaque audio-cleanup receipts survive outstanding signed PUTs.
  // The retention job removes orphan receipts after confirmed deletion and
  // seven days of rechecks; no transcript, patient name or audio is in them.
  'recording_upload_reservations',
  // Audit and security records.
  'audit_logs', 'break_glass_access', 'login_history', 'login_attempts', 'patient_ai_consent_events',
  // The tail of the retained audit chain. audit_logs survives account closure, so
  // deleting the pointer to its last row would leave a retained chain that the
  // next append (or a restore) could start beside. It holds a seq, a hash and a
  // physician uuid -- no patient, no note, no name.
  'audit_chain_tips',
  // Privacy breach records: PIPEDA keeps them 24 months, Quebec Law 25 five years.
  'privacy_breaches',
  'patient_merge_events', 'command_idempotency',
  // Billing and remittance.
  'claims', 'claim_payments', 'claim_scrub_results', 'era_batches', 'payment_plans', 'fee_schedules', 'payers',
  'prior_authorizations', 'provider_credentials', 'provider_productivity',
  // Chart-linked records not yet reached.
  'care_plans', 'cds_rule_fires', 'custom_form_submissions', 'disease_flowsheets',
  'medication_reconciliations', 'order_set_fires', 'patient_risk_scores', 'recall_list',
  'custom_form_versions',
  // Clinician-level configuration and logs.
  'ai_outputs', 'evidence_queries', 'custom_forms', 'incident_reports', 'inventory_items', 'inventory_transactions',
  'order_sets', 'user_roles',
];

/**
 * Vitals are append-only and a correction points at the reading it replaces
 * with ON DELETE RESTRICT, so a chart's readings cannot go in one statement:
 * an original may not be deleted while its correction exists. Delete the
 * newest layer of corrections each pass — rows nothing else supersedes — until
 * none remain. They also cannot be left behind for the patient delete to
 * orphan: vitals require a patient and refuse any change to patient_id.
 */
async function deleteVitals(client: Pick<PoolClient, 'query'>, userId: string): Promise<void> {
  for (;;) {
    const { rowCount } = await client.query(
      `DELETE FROM public.vitals v
        WHERE v.physician_id = $1
          AND NOT EXISTS (SELECT 1 FROM public.vitals c WHERE c.supersedes_id = v.id)`,
      [userId],
    );
    if (!rowCount) return;
  }
}

/** Said when an owner's clinic has other clinicians in it: with the account gone, nobody could run it. */
const HAND_OVER_FIRST = {
  error: 'You own a clinic that other clinicians work in. Make one of them its owner first. Nothing was deleted.',
  code: 'clinic_has_clinicians',
};
class ClinicNotHandedOver extends Error {}

/**
 * Deletes the account and every record that goes with it, or none of it. Its
 * connection is back in the pool when this returns or throws.
 */
async function deleteRecords(userId: string, clinicIds: readonly string[], log: Request['log']): Promise<void> {
  const client = await adminPool.connect();
  try {
    await client.query('BEGIN');
    // A pooled session can retain an empty custom-GUC placeholder after a
    // transaction-bound actor. auth.uid() expects valid JSON, never ''.
    // Bind the no-actor context, as withoutActor does, before any trigger reads it.
    await client.query("SELECT set_config('request.jwt.claims','{}',true)");
    await client.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);

    // Looked at again with the clinics locked: a colleague may have accepted an
    // invitation since the first look. Joining waits for this lock.
    await client.query('SELECT 1 FROM public.practices WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [clinicIds]);
    if ((await ownedClinics(userId, client)).some((clinic) => clinic.clinicians > 0)) throw new ClinicNotHandedOver();
    await closeClinics(client, userId, clinicIds);

    for (const step of ACCOUNT_DELETION_STEPS) {
      const table = step === 'vitals' ? 'vitals' : step.table;
      try {
        if (step === 'vitals') await deleteVitals(client, userId);
        else await client.query(step.sql, [userId]);
      } catch (err) {
        log.error({ err, table }, `delete-account: could not clean ${table}`);
        throw err;
      }
    }

    await client.query(`DELETE FROM public.profiles WHERE user_id = $1`, [userId]);

    // Cascades via ON DELETE CASCADE to refresh_tokens, one_time_tokens,
    // login_attempts (user_id SET NULL), and every other FK repointed at
    // public.users in the phase-1 migration — every outstanding refresh
    // token is gone the moment this commits, with nothing further to revoke.
    // Clinic memberships go the same way (migration 0138), and the seat each
    // held passes to the next in line.
    //
    // An access token issued before this still verifies, and opens nothing: every
    // request reads the account it names (auth/account-state.ts), which is gone.
    //
    // Deliberately not wrapped in a savepoint: if this fails, the account
    // itself still exists, so the whole operation should be reported as a
    // failure rather than committed as a partial, misleading "success".
    await client.query(`DELETE FROM public.users WHERE id = $1`, [userId]);

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export function accountRoutes(app: Express): void {
  const router = Router();

  /**
   * What deleting the account does besides its records, for the dialog to say
   * before anybody types a password: whether a payment stops, and the clinics
   * the account owns, which close with it or have to be handed over first.
   */
  router.get('/account/delete', authenticate, limiter(60, 60_000), async (request, response) => {
    const userId = request.actor.userId;
    const clinics = await ownedClinics(userId);
    const paying = await paysForSomething(userId, clinics.map((clinic) => clinic.id));
    response.set('Cache-Control', 'no-store').json({ paying, clinics });
  });

  // Three an hour. The re-authentication below is the control; this stops the
  // endpoint being a way to grind at a password free of the sign-in lockout,
  // and bounds the damage of a token that has already been taken.
  router.post(
    '/account/delete',
    authenticate,
    limiter(config.ACCOUNT_DELETE_ATTEMPTS_PER_HOUR, 60 * 60_000),
    async (request, response) => {
      const userId = request.actor.userId;

      const body = (request.body ?? {}) as { password?: unknown; code?: unknown };
      const refusal = await reauthRefusal(
        userId,
        typeof body.password === 'string' ? body.password : null,
        typeof body.code === 'string' ? body.code : null,
      );
      if (refusal) {
        request.log.warn({ userId, reason: refusal.reason }, 'delete-account: refused');
        return void response.status(refusal.status).json({ error: refusal.error, code: refusal.reason });
      }

      const clinics = await ownedClinics(userId);
      if (clinics.some((clinic) => clinic.clinicians > 0)) return void response.status(409).json(HAND_OVER_FIRST);
      const clinicIds = clinics.map((clinic) => clinic.id);

      // The money first, and with no database connection held while Stripe is
      // asked. Once the account is gone nobody can sign in to cancel what it
      // pays for, so a deletion that cannot stop the charges does not happen.
      let billing: ClosingBilling;
      try {
        billing = await stopRenewals(userId, clinicIds);
      } catch (err) {
        if (!(err instanceof BillingNotStopped)) throw err;
        request.log.error({ userId, reason: err.message }, 'delete-account: its subscription could not be stopped, nothing deleted');
        return void response.status(502).json({
          error: 'Your subscription could not be cancelled, so nothing was deleted. Try again in a few minutes.',
          code: 'billing_not_stopped',
        });
      }

      request.log.info(`Processing account deletion for user: ${userId}`);

      try {
        await deleteRecords(userId, clinicIds, request.log);
      } catch (err) {
        const unrestored = await renewAgain(billing);
        if (unrestored.length > 0) {
          request.log.error({ userId, subscriptions: unrestored }, 'delete-account: not deleted, and these subscriptions are left set to end');
        }
        if (err instanceof ClinicNotHandedOver) return void response.status(409).json(HAND_OVER_FIRST);
        request.log.error({ err }, 'delete-account: failed, rolled back');
        return void response.status(500).json({ error: 'Failed to delete account. Please contact support.' });
      }

      // The tokens died with the account; this closes what was opened with them.
      announceAccessEnded(userId);

      const unended = await endSubscriptions(billing);
      if (unended.length > 0) {
        request.log.error({ userId, subscriptions: unended }, 'delete-account: these subscriptions end at the end of their period, not now');
      }

      // After the commit, not before: if the database deletion had failed the
      // files would be all the account had left. The objects sit under the
      // physician's own `<userId>/` prefix, so nothing else is touched. A
      // deployment with no object store (a developer machine) has none to clear.
      let storageCleared: boolean | null = null;
      if (objectStoreConfigured()) {
        try {
          const { deleted } = await purgeObjectsOwnedBy(userId);
          storageCleared = true;
          request.log.info({ userId, deleted }, 'delete-account: stored files removed');
        } catch (err) {
          storageCleared = false;
          // The account is gone and this cannot be retried by its owner; the
          // log line carries what operations needs to finish the job.
          request.log.error({ err, userId, prefix: `${userId}/` }, 'delete-account: stored files could not be removed');
        }
      }

      return void response.json({
        success: true,
        storageCleared,
        subscriptionCancelled: billing.subscriptions.length > 0,
        message:
          storageCleared === false
            ? 'Your account and its patient records were permanently deleted, but some stored files could not be removed. Contact support and quote your account email to have them removed.'
            : storageCleared
              ? 'Your account, its patient records and its stored files were permanently deleted. The audit log is kept.'
              : 'Your account and its patient records were permanently deleted. The audit log is kept.',
      });
    },
  );

  app.use(router);
}
