import { Router, type Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { adminPool, withoutActor } from '../db.js';
import { config } from '../config.js';
import { verifyPassword } from '../auth/password.js';
import { decryptSecret } from '../auth/secretBox.js';
import { normalizeBackupCode, verify as verifyTotp } from '../auth/totp.js';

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
  'scribe_workspaces',
  'scribe_phrases',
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
    const matches =
      verifyTotp(secret, code) || backupCodes.includes(normalizeBackupCode(code));
    if (!matches) {
      return { status: 401, error: 'That code is not correct.', reason: 'bad_code' };
    }
  }

  return null;
}
