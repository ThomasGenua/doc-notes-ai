import { withoutActor } from '../db.js';
import { verifyPassword } from '../auth/password.js';
import { decryptSecret } from '../auth/secretBox.js';
import { normalizeBackupCode } from '../auth/totp.js';
import { acceptTotp } from '../auth/totp-replay.js';

export interface ReauthRefusal {
  status: number;
  error: string;
  reason: string;
}

/**
 * Why this caller may not do something that cannot be undone with this
 * account, or null when they may.
 *
 * Deleting an account and handing a clinic to somebody else both ask it. A
 * bearer token used to be enough to irreversibly destroy every chart, note,
 * prescription and lab result belonging to a physician — a borrowed laptop, a
 * token lifted from a log or a proxy, and a clinic's records are gone with no
 * undo and no second question asked. A dialog's "type DELETE to confirm" is a
 * check the browser does to itself; nothing about it reaches here.
 *
 * So the account has to prove itself again, with whatever it actually has:
 *
 *   A password, if one is set. Verified directly rather than through login(),
 *   deliberately. login() records a failed attempt and counts it toward the
 *   sign-in lockout, which would make a mistyped password here a step toward
 *   locking a clinician out of their own account — and would hand anyone
 *   holding a token a way to do that on purpose. The routes that ask this are
 *   limited to a few attempts an hour instead.
 *
 *   A current TOTP code, if two-factor is on. A backup code is accepted too,
 *   because somebody may well be doing this from the phone they lost the
 *   authenticator on. It is not consumed: this is a proof of possession.
 *
 * An account with neither — OAuth-only, no second factor — is refused rather
 * than waved through. There is nothing it could present that the bearer token
 * does not already assert, so "re-authentication" for it would be a form with
 * no field in it. Being told to set a password or enable two-factor first is
 * an obstacle; it is a smaller one than something nobody can undo.
 */
export async function reauthRefusal(
  userId: string,
  password: string | null,
  code: string | null,
): Promise<ReauthRefusal | null> {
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
    return { status: 401, error: 'Sign in again to continue.', reason: 'no_account' };
  }

  const hasPassword = Boolean(account.encrypted_password);
  const hasTwoFactor = Boolean(account.two_factor_enabled && account.two_factor_secret);

  if (!hasPassword && !hasTwoFactor) {
    return {
      status: 403,
      error:
        'This cannot be undone, so it needs more than the session it is asked from. ' +
        'Set a password or turn on two-factor authentication first.',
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
