import { Router, type Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { adminPool, withoutActor } from '../db.js';
import { verifyPassword } from '../auth/password.js';
import { decryptSecret } from '../auth/secretBox.js';
import { normalizeBackupCode } from '../auth/totp.js';
import { acceptTotp } from '../auth/totp-replay.js';

/**
 * Ported from delete-account/index.ts, including its ordering (children
 * before patients before the profile) to satisfy foreign-key constraints.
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
 *
 * Order notes (ported from origin/main 88ceb8d5, minimal subset):
 *   lab_orders before lab_results   lab_orders.result_id is NO ACTION against
 *                                   lab_results, so the results could not go
 *                                   while an order still pointed at them.
 *   chat_messages is not listed     it has no physician_id (the DELETE always
 *                                   failed) and cascades from its conversation.
 */
const TABLES_TO_CLEAN = [
  'portal_messages',
  'patient_documents',
  'patient_notes',
  'patient_problems',
  'prescriptions',
  'lab_orders',
  'lab_results',
  'immunizations',
  'appointments',
  'appointment_waitlist',
  'care_gaps',
  'clinical_alerts',
  'pinned_patients',
  'patients',
  'chat_conversations',
  'medication_favorites',
  'message_templates',
  'note_templates',
] as const;

/**
 * Attempts per hour per IP on POST /account/delete (origin/main #118).
 * Deleting an account is a once-ever action; this bounds a token that has
 * already been taken, and stops the password check below being a place to
 * grind at a password free of the sign-in lockout. Overridable only so the
 * suite that proves re-authentication works can make more than three requests.
 * Read when the route is built.
 */
function deleteAttemptsPerHour(): number {
  const raw = Number(process.env.ACCOUNT_DELETE_ATTEMPTS_PER_HOUR);
  return Number.isInteger(raw) && raw > 0 ? raw : 3;
}

export function accountRoutes(app: Express): void {
  const router = Router();

  router.post(
    '/account/delete',
    authenticate,
    limiter(deleteAttemptsPerHour(), 60 * 60_000),
    async (request, response) => {
      const userId = request.actor.userId;

      const body = (request.body ?? {}) as { password?: unknown; code?: unknown };
      let refusal: Refusal | null;
      try {
        refusal = await reauthRefusal(
          userId,
          typeof body.password === 'string' ? body.password : null,
          typeof body.code === 'string' ? body.code : null,
        );
      } catch (err) {
        request.log.error({ err }, 'delete-account: re-authentication check failed');
        return void response.status(500).json({ error: 'Failed to delete account. Please contact support.' });
      }
      if (refusal) {
        request.log.warn({ userId, reason: refusal.reason }, 'delete-account: refused');
        return void response.status(refusal.status).json({ error: refusal.error, code: refusal.reason });
      }

      request.log.info(`Processing account deletion for user: ${userId}`);

      const client = await adminPool.connect();
      try {
        await client.query('BEGIN');
        // A pooled session can retain an empty custom-GUC placeholder after a
        // transaction-bound actor, and before migration 0008 auth.uid() raised
        // on ''. Bind the no-actor context before any trigger reads it.
        await client.query("SELECT set_config('request.jwt.claims','{}',true)");
        await client.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);

        // All or nothing. A failed table used to be logged and skipped inside
        // its own SAVEPOINT, which let the request commit and report
        // "permanently deleted" while that table's rows were left behind. The
        // first failure now aborts and rolls back everything, so the account is
        // either fully deleted or exactly as it was.
        for (const table of TABLES_TO_CLEAN) {
          try {
            await client.query(`DELETE FROM public."${table}" WHERE physician_id = $1`, [userId]);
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
 * Why this caller may not delete this account, or null when they may
 * (origin/main #118).
 *
 * A bearer token alone used to be enough to irreversibly destroy every chart,
 * note, prescription and lab result belonging to a physician. The dialog's
 * "type DELETE to confirm" is the browser checking itself. So the account has
 * to prove itself again, with whatever it actually has:
 *
 *   A password, if one is set. Verified directly rather than through login(),
 *   deliberately: login() counts a failure toward the sign-in lockout, which
 *   would make a typo here a step toward locking a clinician out — and hand
 *   anyone holding a token a way to do that on purpose.
 *
 *   A current TOTP code, if two-factor is on, accepted through acceptTotp so a
 *   code cannot be replayed. A backup code is accepted too, because somebody
 *   deleting their account may be doing it from the phone they lost the
 *   authenticator on. It is not consumed: the account is about to cease to
 *   exist either way.
 *
 * An account with neither — OAuth-only, no second factor — is refused rather
 * than waved through: there is nothing it could present that the bearer token
 * does not already assert.
 */
async function reauthRefusal(
  userId: string,
  password: string | null,
  code: string | null,
): Promise<Refusal | null> {
  return withoutActor(async (tx): Promise<Refusal | null> => {
    // acceptTotp's UPDATE fires profile triggers that read auth.uid(); bind the
    // no-actor context explicitly, as the deletion transaction does.
    await tx.query("SELECT set_config('request.jwt.claims','{}',true)");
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
    const account = rows[0];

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
        return { status: 403, error: 'That password is not correct.', reason: 'bad_password' };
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
      const backupCodes = account.backup_codes ?? [];
      if (backupCodes.includes(normalizeBackupCode(code))) return null;

      const secret = decryptSecret(account.two_factor_secret!);
      const outcome = await acceptTotp(tx, userId, secret, code.trim());
      if (outcome === 'reused') {
        return {
          status: 403,
          error: 'That code has already been used. Wait for the next one.',
          reason: 'code_reused',
        };
      }
      if (outcome !== 'accepted') {
        return { status: 403, error: 'That code is not correct.', reason: 'bad_code' };
      }
    }

    return null;
  });
}
