import { Router, type Express } from 'express';
import type { PoolClient } from 'pg';
import { authenticate, limiter } from '../middleware.js';
import { adminPool, withoutActor } from '../db.js';
import { config } from '../config.js';
import { verifyPassword } from '../auth/password.js';
import { decryptSecret } from '../auth/secretBox.js';
import { normalizeBackupCode } from '../auth/totp.js';
import { acceptTotp } from '../auth/totp-replay.js';
import { objectStoreConfigured, purgeObjectsOwnedBy } from '../storage/purgePrefix.js';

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
  'order_sets', 'practice_members', 'user_roles',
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

export function accountRoutes(app: Express): void {
  const router = Router();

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

      request.log.info(`Processing account deletion for user: ${userId}`);

      const client = await adminPool.connect();
      try {
        await client.query('BEGIN');
        // A pooled session can retain an empty custom-GUC placeholder after a
        // transaction-bound actor. auth.uid() expects valid JSON, never ''.
        // Bind the no-actor context, as withoutActor does, before any trigger reads it.
        await client.query("SELECT set_config('request.jwt.claims','{}',true)");
        await client.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);

        for (const step of ACCOUNT_DELETION_STEPS) {
          const table = step === 'vitals' ? 'vitals' : step.table;
          try {
            if (step === 'vitals') await deleteVitals(client, userId);
            else await client.query(step.sql, [userId]);
          } catch (err) {
            request.log.error({ err, table }, `delete-account: could not clean ${table}`);
            throw err;
          }
        }

        await client.query(`DELETE FROM public.profiles WHERE user_id = $1`, [userId]);

        // Cascades via ON DELETE CASCADE to refresh_tokens, one_time_tokens,
        // login_attempts (user_id SET NULL), and every other FK repointed at
        // public.users in the phase-1 migration — every outstanding refresh
        // token is gone the moment this commits, with nothing further to revoke.
        //
        // The one thing this cannot invalidate is an access token issued before
        // deletion: it is a stateless, self-verifying JWT with no server-side
        // record to delete. It simply expires on its own short TTL
        // (ACCESS_TOKEN_TTL_SECONDS) — keep that short for exactly this reason.
        //
        // Deliberately not wrapped in a savepoint: if this fails, the account
        // itself still exists, so the whole operation should be reported as a
        // failure rather than committed as a partial, misleading "success".
        await client.query(`DELETE FROM public.users WHERE id = $1`, [userId]);

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        request.log.error({ err }, 'delete-account: failed, rolled back');
        return void response.status(500).json({ error: 'Failed to delete account. Please contact support.' });
      } finally {
        client.release();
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

interface Refusal {
  status: number;
  error: string;
  reason: string;
}

/**
 * Why this caller may not delete this account, or null when they may.
 *
 * The route was `authenticate` and nothing else. A bearer token was enough to
 * irreversibly destroy every chart, note, prescription and lab result
 * belonging to a physician — a borrowed laptop, a token lifted from a log or a
 * proxy, and a clinic's records are gone with no undo and no second question
 * asked. The dialog's "type DELETE to confirm" is a check the browser does to
 * itself; nothing about it reaches here.
 *
 * So the account has to prove itself again, with whatever it actually has:
 *
 *   A password, if one is set. Verified directly rather than through login(),
 *   deliberately. login() records a failed attempt and counts it toward the
 *   sign-in lockout, which would make a mistyped password on this screen a
 *   step toward locking a clinician out of their own account — and would hand
 *   anyone holding a token a way to do that on purpose.
 *
 *   A current TOTP code, if two-factor is on. A backup code is accepted too,
 *   because somebody deleting their account may well be doing it from the
 *   phone they lost the authenticator on. It is not consumed: this is a proof
 *   of possession, and the account is about to cease to exist either way.
 *
 * An account with neither — OAuth-only, no second factor — is refused rather
 * than waved through. There is nothing it could present that the bearer token
 * does not already assert, so "re-authentication" for it would be a form with
 * no field in it. Being told to set a password or enable two-factor first is
 * an obstacle; it is a smaller one than a deletion nobody can undo.
 */
async function reauthRefusal(
  userId: string,
  password: string | null,
  code: string | null,
): Promise<Refusal | null> {
  const account = await withoutActor(async (tx) => {
    const { rows } = await tx.query<{
      encrypted_password: string | null;
      two_factor_enabled: boolean | null;
      two_factor_secret: string | null;
      backup_codes: string[] | null;
    }>(
      `SELECT u.encrypted_password, p.two_factor_enabled, p.two_factor_secret, p.backup_codes
         FROM public.users u
         LEFT JOIN public.profiles p ON p.user_id = u.id
        WHERE u.id = $1`,
      [userId],
    );
    return rows[0] ?? null;
  });

  if (!account) {
    return { status: 401, error: 'Sign in again to delete your account.', reason: 'no_account' };
  }

  const hasPassword = Boolean(account.encrypted_password);
  const hasTwoFactor = Boolean(account.two_factor_enabled && account.two_factor_secret);

  if (!hasPassword && !hasTwoFactor) {
    return {
      status: 403,
      error:
        'Deleting an account cannot be undone, so it needs more than the session it is ' +
        'asked from. Set a password or turn on two-factor authentication first, then delete.',
      reason: 'no_second_proof',
    };
  }

  if (hasPassword) {
    if (!password) {
      return { status: 400, error: 'Enter your password to confirm.', reason: 'password_required' };
    }
    if (!(await verifyPassword(password, account.encrypted_password))) {
      return { status: 401, error: 'That password is not correct.', reason: 'bad_password' };
    }
  }

  if (hasTwoFactor) {
    if (!code) {
      return {
        status: 400,
        error: 'Enter a code from your authenticator app, or a backup code.',
        reason: 'code_required',
      };
    }
    const secret = decryptSecret(account.two_factor_secret!);
    const backupCodes = account.backup_codes ?? [];
    const totp = await withoutActor((tx) => acceptTotp(tx, userId, secret, code));
    if (totp === 'reused') {
      return {
        status: 401,
        error: 'That code was just used. Wait for the next code from your authenticator app and enter it.',
        reason: 'code_already_used',
      };
    }
    if (totp !== 'accepted' && !backupCodes.includes(normalizeBackupCode(code))) {
      return { status: 401, error: 'That code is not correct.', reason: 'bad_code' };
    }
  }

  return null;
}
