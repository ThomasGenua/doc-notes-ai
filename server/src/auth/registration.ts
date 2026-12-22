import { randomUUID } from 'node:crypto';
import { enrolPartner } from '../billing/partners.js';
import { withoutActor } from '../db.js';
import { sendAccountMail } from '../email/mailer.js';
import {
  AuthError,
  PASSWORD_CHANGED,
  PASSWORD_RESET,
  mintRefreshToken,
  recordAttempt,
  revokeAllSessions,
  type RequestContext,
  type SessionResult,
} from './service.js';
import { hashPassword, verifyPassword } from './password.js';
import { decryptSecret } from './secretBox.js';
import { normalizeBackupCode } from './totp.js';
import { acceptTotp } from './totp-replay.js';
import {
  generateOneTimeToken,
  hashRefreshToken,
  issueAccessToken,
  oneTimeTokenExpiry,
} from './tokens.js';

type Purpose = 'email_verification' | 'password_reset' | 'magic_link';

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

/**
 * The country a new account is created in, from what the sign-up form sent.
 *
 * The form's choice used to be written by a client-side profile upsert that
 * ran before any session existed, so it always failed and the column fell to
 * its old default of 'US' — a Canadian clinician was shown "Account region: US"
 * at setup and a US practice was created for them. It is stored here instead,
 * with the account. Anything unrecognised means Canada, the market this is
 * built for, rather than a silent US.
 */
export function signupCountry(userMetadata: Record<string, unknown>): 'CA' | 'US' | 'GB' {
  const { country } = userMetadata;
  return country === 'US' || country === 'GB' ? country : 'CA';
}

export async function register(
  email: string,
  password: string,
  userMetadata: Record<string, unknown>,
): Promise<{ id: string; email: string }> {
  const problem = validatePassword(password);
  if (problem) throw new AuthError(problem, 400, 'weak_password');

  const encrypted = await hashPassword(password);

  return withoutActor(async (tx) => {
    const { rows } = await tx.query<{ id: string; email: string }>(
      `INSERT INTO public.users (id, email, encrypted_password, user_metadata)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, email`,
      [randomUUID(), email, encrypted, JSON.stringify(userMetadata)],
    );

    const user = rows[0];

    // An address already registered produces the same response as a new one.
    // Telling the caller otherwise turns signup into a way to test whether a
    // given clinician has an account here. The mailbox is told instead.
    if (!user) {
      await signedUpAgain(tx, email, password);
      return { id: randomUUID(), email };
    }

    // The original schema creates this row via handle_new_user(), a trigger
    // on `AFTER INSERT ON auth.users`. GoTrue is gone and this INSERT targets
    // public.users directly, so that trigger never fires here — without this,
    // every user registered through this server has no profile row at all,
    // silently breaking 2FA and anything else keyed on profiles (found by
    // actually exercising the 2FA setup flow end to end, not by inspection).
    await tx.query(
      `INSERT INTO public.profiles (user_id, full_name, country) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO NOTHING`,
      [user.id, (userMetadata as { full_name?: string }).full_name ?? null, signupCountry(userMetadata)],
    );

    await enrolPartner(tx, user.id, userMetadata.partner);
    await issueToken(tx, user.id, 'email_verification', 60 * 24, (token) =>
      sendAccountMail(email, {kind:'verifyEmail', token}),
    );

    return user;
  });
}

/**
 * Somebody signed up with an address that already has an account.
 *
 * The page they are looking at says an email is on its way, as it does for a new
 * account, and none ever came: someone who had joined with Google, or signed up
 * last week and forgotten, waited for it with nothing to tell them why. Whoever
 * reads the mailbox is the one person who may be told.
 *
 * An address nobody has confirmed is different when the two passwords are
 * different. Either could be a stranger's, squatting on the address until its
 * owner confirms it for them (account-prehijack.test.ts), so neither is kept and
 * the links already sent stop working. The new one goes to the mailbox and
 * chooses the password there, which confirms the address as well.
 */
async function signedUpAgain(tx: Executor, email: string, password: string): Promise<void> {
  const { rows } = (await tx.query(
    `SELECT id, email_confirmed_at IS NOT NULL AS confirmed, encrypted_password
       FROM public.users WHERE email = $1 AND is_active = true
        FOR UPDATE`,
    [email],
  )) as { rows: Array<{ id: string; confirmed: boolean; encrypted_password: string | null }> };
  const account = rows[0];
  if (!account) return;

  if (account.confirmed) {
    await sendAccountMail(email, { kind: 'accountExists' });
    return;
  }

  if (await verifyPassword(password, account.encrypted_password)) {
    await issueToken(tx, account.id, 'email_verification', 60 * 24, (token) =>
      sendAccountMail(email, { kind: 'verifyEmail', token }),
    );
    return;
  }

  await tx.query(`UPDATE public.users SET encrypted_password = NULL WHERE id = $1`, [account.id]);
  await tx.query(
    `UPDATE public.one_time_tokens SET consumed_at = now()
      WHERE user_id = $1 AND purpose = 'email_verification' AND consumed_at IS NULL`,
    [account.id],
  );
  await issueToken(tx, account.id, 'password_reset', 60 * 24, (token) =>
    sendAccountMail(email, { kind: 'finishSignUp', token }),
  );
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
      sendAccountMail(email, {kind:'passwordReset', token}),
    );
  });
}

export async function requestMagicLink(email: string): Promise<void> {
  await withoutActor(async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id FROM public.users WHERE email = $1 AND is_active = true`,
      [email],
    );
    const user = rows[0];
    if (!user) return;

    await issueToken(tx, user.id, 'magic_link', 15, (token) =>
      sendAccountMail(email, {kind:'magicLink', token}),
    );
  });
}

export async function resendVerification(email: string): Promise<void> {
  await withoutActor(async (tx) => {
    const { rows } = await tx.query<{ id: string; confirmed: boolean }>(
      `SELECT id, email_confirmed_at IS NOT NULL AS confirmed
         FROM public.users WHERE email = $1 AND is_active = true`,
      [email],
    );
    const user = rows[0];
    if (!user) return;
    // Asked for from the page that says an email was sent. There is nothing left
    // to verify, and saying nothing would leave them waiting on that page.
    if (user.confirmed) {
      await sendAccountMail(email, { kind: 'accountExists' });
      return;
    }

    await issueToken(tx, user.id, 'email_verification', 60 * 24, (token) =>
      sendAccountMail(email, {kind:'verifyEmail', token}),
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

export async function resetPassword(
  token: string,
  newPassword: string,
  ctx: RequestContext = {},
): Promise<void> {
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
    // Lifts the per-account sign-in lockout (service.ts counts failures only
    // after this row), which the lockout message tells the clinician to do.
    // The per-address count is untouched. Also the entry the account's own
    // sign-in history shows for the reset.
    await recordAttempt(tx, user.email, user.id, true, PASSWORD_RESET, ctx);
  });

  // A reset is the recovery path after a suspected compromise, so every other
  // session ends with it. Leaving them alive would let an attacker who already
  // has a refresh token keep it through the reset that was meant to evict them.
  await revokeAllSessions(user.id, 'password_reset');
}

/** Wrong current passwords or codes on the security screen before it stops asking. */
const REAUTH_LOCKOUT_THRESHOLD = 5;
const REAUTH_LOCKOUT_WINDOW_MINUTES = 15;
const BAD_CURRENT_PASSWORD = 'bad_current_password';
const BAD_REAUTH_CODE = 'bad_reauth_code';

export interface PasswordChange {
  newPassword: string;
  currentPassword?: string | null | undefined;
  /** TOTP or backup code, required when the account has two-factor on. */
  code?: string | null | undefined;
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: AuthError };

/**
 * Replaces a signed-in clinician's password, and hands back a fresh session
 * for the device that asked.
 *
 * It used to take the new password and a bearer token and nothing else. The
 * security screen checked the old password by calling sign-in from the
 * browser, which is a check the browser runs on itself — the route never
 * asked — and the profile screen had a second form with no current-password
 * field at all. Anyone who reached an unlocked workstation, or held a token
 * lifted from a log, could lock the clinician out of their own account.
 *
 * So the account proves itself again here, with what it has, the same shape
 * as account deletion's re-authentication (account/delete.ts):
 *
 *   The current password, if one is set.
 *   A current TOTP or a backup code, if two-factor is on. A backup code is
 *   consumed: the account goes on existing, and a code is single-use.
 *
 * An account with neither (Google-only, no two-factor) is refused and pointed
 * at the reset mail, which proves control of the address on file — the one
 * thing the bearer token does not.
 *
 * Wrong answers are recorded against the account (they show in its sign-in
 * history) and counted per clinician; five in fifteen minutes and it stops
 * asking. They are deliberately NOT the reasons login() counts, so a typo here
 * is never a step toward locking the clinician out of signing in.
 *
 * Every session on every device is revoked — that is the point of changing a
 * password after a suspected compromise — and one new session is minted for
 * this device in the same transaction, so the clinician is not silently signed
 * out when their access token lapses a few minutes later.
 */
export async function changePassword(
  userId: string,
  change: PasswordChange,
  ctx: RequestContext,
): Promise<SessionResult> {
  const problem = validatePassword(change.newPassword);
  if (problem) throw new AuthError(problem, 400, 'weak_password');
  const encrypted = await hashPassword(change.newPassword);

  // Result, not throw, inside the transaction: a throw rolls back the
  // failed-attempt row that is the whole basis of the lockout (see login()).
  const outcome = await withoutActor<Outcome<SessionResult>>(async (tx) => {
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
      user_metadata: Record<string, unknown>;
      two_factor_enabled: boolean | null;
      two_factor_secret: string | null;
      backup_codes: string[] | null;
    }>(
      `SELECT u.email, u.encrypted_password, u.is_active, u.user_metadata,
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

    const hasPassword = Boolean(account.encrypted_password);
    const hasTwoFactor = Boolean(account.two_factor_enabled && account.two_factor_secret);

    if (!hasPassword && !hasTwoFactor) {
      return {
        ok: false,
        error: new AuthError(
          'This account has no password to confirm with. Sign out and use "Forgot password?" to set one — the link goes to your address on file.',
          403,
          'reauth_unavailable',
        ),
      };
    }

    if (hasPassword) {
      if (!change.currentPassword) {
        return { ok: false, error: new AuthError('Enter your current password.', 400, 'current_password_required') };
      }
      if (!(await verifyPassword(change.currentPassword, account.encrypted_password))) {
        await recordAttempt(tx, account.email, userId, false, BAD_CURRENT_PASSWORD, ctx);
        // 403, not 401: the bearer token was fine, and a 401 is what the
        // client answers by refreshing and sending the same wrong password
        // again — counting every mistake twice.
        return { ok: false, error: new AuthError('Current password is incorrect.', 403, 'invalid_current_password') };
      }
    }

    let backupCodes = account.backup_codes ?? [];
    if (hasTwoFactor) {
      if (!change.code) {
        return {
          ok: false,
          error: new AuthError('Enter a code from your authenticator app, or a backup code.', 400, 'code_required'),
        };
      }
      const secret = decryptSecret(account.two_factor_secret!);
      const totp = await acceptTotp(tx, userId, secret, change.code);
      if (totp === 'reused') {
        // Signed in already, so saying why costs nothing: the usual cause is a
        // clinician who signed in with this code a few seconds ago.
        return {
          ok: false,
          error: new AuthError(
            'That code was just used. Wait for the next code from your authenticator app and enter it.',
            403,
            'code_already_used',
          ),
        };
      }
      if (totp !== 'accepted') {
        const index = backupCodes.indexOf(normalizeBackupCode(change.code));
        if (index === -1) {
          await recordAttempt(tx, account.email, userId, false, BAD_REAUTH_CODE, ctx);
          return { ok: false, error: new AuthError('That code is not correct.', 403, 'invalid_code') };
        }
        backupCodes = backupCodes.filter((_, i) => i !== index);
        await tx.query(`UPDATE public.profiles SET backup_codes = $1 WHERE user_id = $2`, [backupCodes, userId]);
      }
    }

    await tx.query(`UPDATE public.users SET encrypted_password = $1 WHERE id = $2`, [encrypted, userId]);
    // Every device, this one included; this device gets the new family below.
    await tx.query(
      `UPDATE public.refresh_tokens
          SET revoked_at = now(), revoked_reason = 'password_changed'
        WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    await recordAttempt(tx, account.email, userId, true, PASSWORD_CHANGED, ctx);

    return {
      ok: true,
      value: {
        accessToken: await issueAccessToken({ userId, email: account.email }),
        refreshToken: await mintRefreshToken(tx, userId, randomUUID(), ctx),
        user: { id: userId, email: account.email, userMetadata: account.user_metadata },
      },
    };
  });

  if (!outcome.ok) throw outcome.error;
  return outcome.value;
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
  deliver: (token: string) => Promise<unknown>,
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
