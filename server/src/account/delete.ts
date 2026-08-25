import { Router, type Express } from 'express';
import { authenticate } from '../middleware.js';
import { adminPool } from '../db.js';

/**
 * Ported from delete-account/index.ts, including its ordering (children
 * before patients before the profile) to satisfy foreign-key constraints, and
 * its "continue on error" behaviour per table so one failure doesn't abort
 * the rest of an irreversible deletion halfway through.
 *
 * audit_logs is deliberately excluded from tablesToClean, exactly as in the
 * original — the audit trail is retained after account closure rather than
 * deleted with the account. It has no foreign key to public.users (see
 * audit_phi_change() in the audit migration), so it survives this regardless.
 *
 * This still runs on adminPool (no RLS scoping applied), because a physician
 * deleting their account must be able to remove every row across every one
 * of these tables, which their own scoped access already permits by
 * ownership — the elevation here is about bypassing the per-request actor
 * plumbing, not about granting access beyond their own data, since every
 * DELETE below is still filtered to their own user id.
 */
const TABLES_TO_CLEAN = [
  'portal_messages',
  'patient_documents',
  'patient_notes',
  'patient_problems',
  'prescriptions',
  'lab_results',
  'lab_orders',
  'immunizations',
  'appointments',
  'appointment_waitlist',
  'care_gaps',
  'clinical_alerts',
  'pinned_patients',
  'patients',
  'chat_messages',
  'chat_conversations',
  'medication_favorites',
  'message_templates',
  'note_templates',
] as const;

export function accountRoutes(app: Express): void {
  const router = Router();

  router.post('/account/delete', authenticate, async (request, response) => {
    const userId = request.actor.userId;
    request.log.info(`Processing account deletion for user: ${userId}`);

    const client = await adminPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);

      // A single failed statement aborts the rest of a Postgres transaction —
      // every later statement errors with "current transaction is aborted"
      // until ROLLBACK. The original's catch-and-continue per table only
      // makes sense here (rather than nuking every later table, or worse,
      // silently corrupting the COMMIT at the end) because each iteration is
      // wrapped in its own SAVEPOINT: a failure rolls back to that savepoint
      // alone, leaving the rest of the transaction — and every table already
      // cleaned — intact.
      for (const table of TABLES_TO_CLEAN) {
        try {
          await client.query('SAVEPOINT delete_table');
          await client.query(`DELETE FROM public."${table}" WHERE physician_id = $1`, [userId]);
          await client.query('RELEASE SAVEPOINT delete_table');
        } catch (err) {
          request.log.warn({ err, table }, `delete-account: could not clean ${table}`);
          await client.query('ROLLBACK TO SAVEPOINT delete_table');
        }
      }

      try {
        await client.query('SAVEPOINT delete_profile');
        await client.query(`DELETE FROM public.profiles WHERE user_id = $1`, [userId]);
        await client.query('RELEASE SAVEPOINT delete_profile');
      } catch (err) {
        request.log.warn({ err }, 'delete-account: could not clean profiles');
        await client.query('ROLLBACK TO SAVEPOINT delete_profile');
      }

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

    return void response.json({
      success: true,
      message: 'Account and all associated data have been permanently deleted.',
    });
  });

  app.use(router);
}
