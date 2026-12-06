import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { withoutActor } from '../db.js';
import { send, templates } from '../email/mailer.js';
import { AuthError, recordAttempt, revokeAllSessions, type RequestContext } from './service.js';
import { hashPassword, verifyPassword } from './password.js';
import { decryptSecret } from './secretBox.js';
import { normalizeBackupCode } from './totp.js';
import { acceptTotp } from './totp-replay.js';
import {
  generateOneTimeToken,
  hashRefreshToken,
  oneTimeTokenExpiry,
} from './tokens.js';

const registrationFields = {
  email: z.string().email().max(320),
  password: z.string().min(8).max(512),
};
const commonMetadata = z.object({
  full_name: z.string().trim().min(2).max(160),
  country: z.enum(['CA', 'GB', 'US']),
});
const doctorMetadata = commonMetadata.extend({
  province: z.string().trim().min(2).max(100),
  licensing_college: z.string().trim().min(3).max(240),
  license_number: z.string().trim().min(3).max(100),
  specialty: z.string().trim().min(2).max(160),
  practice_setting: z.enum(['independent_custodian', 'institution_agent']),
  privacy_officer_approval: z.boolean().default(false),
}).strict().refine(m => m.practice_setting !== 'institution_agent' || m.privacy_officer_approval, {
  message: 'Confirm Privacy Officer approval before recording.',
  path: ['privacy_officer_approval'],
});
const staffMetadata = commonMetadata.extend({
  job_title: z.string().trim().max(160).optional(),
  organization_name: z.string().trim().max(240).optional(),
}).strict();

// Older V1 clients only registered doctors. They still owe all doctor fields.
export const registerSchema = z.preprocess(
  body => body && typeof body === 'object' ? { accountType: 'doctor', ...body } : body,
  z.discriminatedUnion('accountType', [
    z.object({ ...registrationFields, accountType: z.literal('doctor'), userMetadata: doctorMetadata }).strict(),
    z.object({ ...registrationFields, accountType: z.literal('admin_staff'), userMetadata: staffMetadata }).strict(),
  ]),
);

type Purpose = 'email_verification' | 'password_reset';

/**
 * Password rules mirror src/lib/passwordPolicy.ts. They are enforced here as
 * well because the client can be bypassed — the browser check is a courtesy,
 * this one is the control.
 */
export function validatePassword(password: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (!/[a-z]/.test(password)) return 'Password must contain a lowercase letter.';
  if (!/[A-Z]/.test(password)) return 'Password must contain an uppercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must contain a number.';
  return null;
}

export async function register(input: unknown): Promise<{ id: string; email: string }> {
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) {
    throw new AuthError(parsed.error.issues[0]?.message ?? 'Invalid registration details.', 400, 'invalid_registration');
  }
  const { accountType, email, password, userMetadata } = parsed.data;
  const professional = parsed.data.accountType === 'doctor' ? parsed.data.userMetadata : null;
  const problem = validatePassword(password);
  if (problem) throw new AuthError(problem, 400, 'weak_password');

  const encrypted = await hashPassword(password);

  return withoutActor(async (tx) => {
    const { rows } = await tx.query<{ id: string; email: string }>(
      `INSERT INTO public.users (id, email, encrypted_password, user_metadata, platform_role, professional_verification_status)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, email`,
      [randomUUID(), email, encrypted, JSON.stringify(userMetadata), accountType, accountType === 'admin_staff' ? 'not_required' : 'pending'],
    );

    const user = rows[0];

    // An address already registered produces the same response as a new one.
    // Telling the caller otherwise turns signup into a way to test whether a
    // given clinician has an account here.
    if (!user) {
      return { id: randomUUID(), email };
    }

    // The original schema creates this row via handle_new_user(), a trigger
    // on `AFTER INSERT ON auth.users`. GoTrue is gone and this INSERT targets
    // public.users directly, so that trigger never fires here — without this,
    // every user registered through this server has no profile row at all,
    // silently breaking 2FA and anything else keyed on profiles (found by
    // actually exercising the 2FA setup flow end to end, not by inspection).
    await tx.query(
      `INSERT INTO public.profiles
         (user_id, full_name, specialty, license_number, country, province, licensing_college)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id) DO UPDATE SET
         full_name = EXCLUDED.full_name,
         specialty = EXCLUDED.specialty,
         license_number = EXCLUDED.license_number,
         country = EXCLUDED.country,
         province = EXCLUDED.province,
         licensing_college = EXCLUDED.licensing_college`,
      [
        user.id,
        userMetadata.full_name ?? null,
        professional?.specialty ?? null,
        professional?.license_number ?? null,
        userMetadata.country ?? null,
        professional?.province ?? null,
        professional?.licensing_college ?? null,
      ],
    );

    await issueToken(tx, user.id, 'email_verification', 60 * 24, (token) =>
      send({ to: email, ...templates.verifyEmail(token) }),
    );

    return user;
  });
}

export async function requestPasswordReset(email: string): Promise<void> {
  await withoutActor(async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id FROM public.users WHERE email = $1 AND is_active = true`,
      [email],
    );
    const user = rows[0];
    // Silent no-op for unknown addresses — same reasoning as registration.
    if (!user) return;

    await issueToken(tx, user.id, 'password_reset', 60, (token) =>
      send({ to: email, ...templates.passwordReset(token) }),
    );
  });
}

export async function resendVerification(email: string): Promise<void> {
  await withoutActor(async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id FROM public.users
        WHERE email = $1 AND email_confirmed_at IS NULL AND is_active = true`,
      [email],
    );
    const user = rows[0];
    if (!user) return;

    await issueToken(tx, user.id, 'email_verification', 60 * 24, (token) =>
      send({ to: email, ...templates.verifyEmail(token) }),
    );
  });
}

/** Consumes a one-time token, returning the user it belonged to. */
export async function consumeToken(
  token: string,
  purpose: Purpose,
): Promise<{ id: string; email: string }> {
  return withoutActor(async (tx) => {
    const { rows } = await tx.query<{ id: string; user_id: string; email: string }>(
      `SELECT t.id, t.user_id, u.email
         FROM public.one_time_tokens t
         JOIN public.users u ON u.id = t.user_id
        WHERE t.token_hash = $1
          AND t.purpose = $2
          AND t.consumed_at IS NULL
          AND t.expires_at > now()
        FOR UPDATE OF t`,
      [hashRefreshToken(token), purpose],
    );

    const row = rows[0];
    if (!row) throw new AuthError('This link is invalid or has expired', 400, 'invalid_token');

    await tx.query(`UPDATE public.one_time_tokens SET consumed_at = now() WHERE id = $1`, [row.id]);
    return { id: row.user_id, email: row.email };
  });
}

export async function verifyEmail(token: string): Promise<void> {
  const user = await consumeToken(token, 'email_verification');
  await withoutActor(async (tx) => {
    await tx.query(
      `UPDATE public.users SET email_confirmed_at = now() WHERE id = $1 AND email_confirmed_at IS NULL`,
      [user.id],
    );
  });
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  const problem = validatePassword(newPassword);
  if (problem) throw new AuthError(problem, 400, 'weak_password');

  const user = await consumeToken(token, 'password_reset');
  const encrypted = await hashPassword(newPassword);

  await withoutActor(async (tx) => {
    await tx.query(
      `UPDATE public.users
          SET encrypted_password = $1,
              email_confirmed_at = COALESCE(email_confirmed_at, now())
        WHERE id = $2`,
      [encrypted, user.id],
    );
  });

  // A reset is the recovery path after a suspected compromise, so every other
  // session ends with it. Leaving them alive would let an attacker who already
  // has a refresh token keep it through the reset that was meant to evict them.
  await revokeAllSessions(user.id, 'password_reset');
}

export async function changePassword(userId: string, newPassword: string): Promise<void> {
  const problem = validatePassword(newPassword);
  if (problem) throw new AuthError(problem, 400, 'weak_password');

  const encrypted = await hashPassword(newPassword);
  await withoutActor(async (tx) => {
    await tx.query(`UPDATE public.users SET encrypted_password = $1 WHERE id = $2`, [
      encrypted,
      userId,
    ]);
  });
  await revokeAllSessions(userId, 'password_changed');
}

export interface PasswordChange {
  newPassword: string;
  currentPassword?: string | undefined;
  /** A TOTP or backup code; required when the account has two-factor on. */
  code?: string | undefined;
}

// Wrong answers to the password-change challenge. Counted per clinician, and
// deliberately not reasons login() counts, so a typo here is never a step
// toward locking the clinician out of signing in.
const BAD_CURRENT_PASSWORD = 'bad_current_password';
const BAD_REAUTH_CODE = 'bad_reauth_code';
const REAUTH_LOCKOUT_THRESHOLD = 5;
const REAUTH_LOCKOUT_WINDOW_MINUTES = 15;

const CODE_JUST_USED = () =>
  new AuthError(
    'That code was just used. Wait for the next code from your authenticator app and enter it.',
    403,
    'code_already_used',
  );

/**
 * A signed-in clinician changing their own password (PATCH /auth/user).
 *
 * The bearer token alone used to be enough, so a stolen session or script
 * running in the page could set a password of its choosing and keep the
 * account after the session ended. Now the current password is required, and
 * a TOTP or backup code too when two-factor is on.
 *
 * Wrong answers are recorded against the account and counted per clinician;
 * five in fifteen minutes and it stops asking. They are answered with 403, not
 * 401: the bearer token was fine, and a 401 is what the client answers by
 * refreshing and sending the same wrong password again.
 *
 * On success every session is revoked, as before.
 */
export async function changeOwnPassword(
  userId: string,
  change: PasswordChange,
  ctx: RequestContext,
): Promise<void> {
  const problem = validatePassword(change.newPassword);
  if (problem) throw new AuthError(problem, 400, 'weak_password');
  const encrypted = await hashPassword(change.newPassword);

  // Result, not throw, inside the transaction: a throw rolls back the
  // failed-attempt row that is the whole basis of the lockout (see login()).
  const outcome = await withoutActor<{ ok: true } | { ok: false; error: AuthError }>(async (tx) => {
    // Lock the account row before counting, so concurrent attempts cannot all
    // read a count under the threshold before any of them records a failure.
    await tx.query(`SELECT 1 FROM public.users WHERE id = $1 FOR UPDATE`, [userId]);
    const { rows: counted } = await tx.query<{ n: string; oldest: Date | null }>(
      `SELECT count(*)::text AS n, min(created_at) AS oldest
         FROM public.login_attempts
        WHERE user_id = $1
          AND succeeded = false
          AND failure_reason IN ($2, $3)
          AND created_at > now() - make_interval(mins => $4::int)`,
      [userId, BAD_CURRENT_PASSWORD, BAD_REAUTH_CODE, String(REAUTH_LOCKOUT_WINDOW_MINUTES)],
    );
    if (Number(counted[0]?.n ?? 0) >= REAUTH_LOCKOUT_THRESHOLD) {
      const oldest = counted[0]?.oldest;
      const freesUpAt = (oldest ? oldest.getTime() : Date.now()) + REAUTH_LOCKOUT_WINDOW_MINUTES * 60_000;
      return {
        ok: false,
        error: new AuthError(
          `Too many incorrect attempts. Wait ${REAUTH_LOCKOUT_WINDOW_MINUTES} minutes and try again.`,
          429,
          'too_many_attempts',
          Math.max(1, Math.ceil((freesUpAt - Date.now()) / 1000)),
        ),
      };
    }

    const { rows } = await tx.query<{
      email: string;
      encrypted_password: string | null;
      is_active: boolean;
      two_factor_enabled: boolean | null;
      two_factor_secret: string | null;
      backup_codes: string[] | null;
    }>(
      `SELECT u.email, u.encrypted_password, u.is_active,
              p.two_factor_enabled, p.two_factor_secret, p.backup_codes
         FROM public.users u
         LEFT JOIN public.profiles p ON p.user_id = u.id
        WHERE u.id = $1
        FOR UPDATE OF u`,
      [userId],
    );
    const account = rows[0];
    if (!account || !account.is_active) {
      return { ok: false, error: new AuthError('Sign in again to change your password.', 403, 'account_inactive') };
    }

    if (!account.encrypted_password) {
      return {
        ok: false,
        error: new AuthError(
          'This account has no password to confirm with. Sign out and use "Forgot password?" to set one.',
          403,
          'reauth_unavailable',
        ),
      };
    }
    if (!change.currentPassword) {
      return { ok: false, error: new AuthError('Enter your current password.', 400, 'current_password_required') };
    }
    if (!(await verifyPassword(change.currentPassword, account.encrypted_password))) {
      await recordAttempt(tx, account.email, userId, false, BAD_CURRENT_PASSWORD, ctx);
      return { ok: false, error: new AuthError('Current password is incorrect.', 403, 'invalid_current_password') };
    }

    if (account.two_factor_enabled) {
      if (!change.code) {
        return {
          ok: false,
          error: new AuthError('Enter a code from your authenticator app, or a backup code.', 400, 'code_required'),
        };
      }
      const totp = account.two_factor_secret
        ? await acceptTotp(tx, userId, decryptSecret(account.two_factor_secret), change.code)
        : 'invalid';
      // Signed in already, so saying why costs nothing: the usual cause is a
      // clinician who signed in with this code a few seconds ago.
      if (totp === 'reused') return { ok: false, error: CODE_JUST_USED() };
      if (totp !== 'accepted') {
        const backupCodes = account.backup_codes ?? [];
        const index = backupCodes.indexOf(normalizeBackupCode(change.code));
        if (index === -1) {
          await recordAttempt(tx, account.email, userId, false, BAD_REAUTH_CODE, ctx);
          return { ok: false, error: new AuthError('That code is not correct.', 403, 'invalid_code') };
        }
        await tx.query(`UPDATE public.profiles SET backup_codes = $1 WHERE user_id = $2`, [
          backupCodes.filter((_, i) => i !== index),
          userId,
        ]);
      }
    }

    await tx.query(`UPDATE public.users SET encrypted_password = $1 WHERE id = $2`, [encrypted, userId]);
    return { ok: true };
  });

  if (!outcome.ok) throw outcome.error;
  await revokeAllSessions(userId, 'password_changed');
}

type Executor = { query: (text: string, values?: unknown[]) => Promise<unknown> };

/**
 * Only one live token per user per purpose: issuing a new one invalidates the
 * outstanding ones, so a forwarded or leaked older link stops working.
 *
 * The mail is sent inside the transaction on purpose. If delivery throws, the
 * token insert rolls back and no unusable token is left behind.
 */
async function issueToken(
  tx: Executor,
  userId: string,
  purpose: Purpose,
  ttlMinutes: number,
  deliver: (token: string) => Promise<void>,
): Promise<void> {
  await tx.query(
    `UPDATE public.one_time_tokens SET consumed_at = now()
      WHERE user_id = $1 AND purpose = $2 AND consumed_at IS NULL`,
    [userId, purpose],
  );

  const { token, hash } = generateOneTimeToken();
  await tx.query(
    `INSERT INTO public.one_time_tokens (user_id, purpose, token_hash, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [userId, purpose, hash, oneTimeTokenExpiry(ttlMinutes)],
  );

  await deliver(token);
}
