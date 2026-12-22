import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { config } from '../config.js';
import { withoutActor } from '../db.js';
import type { Actor } from '../db.js';
import {
  burnCycles,
  hashPassword,
  needsRehash,
  verifyPassword,
} from './password.js';
import {
  generateRefreshToken,
  hashRefreshToken,
  issueAccessToken,
  issuePending2FAToken,
  refreshTokenExpiry,
  verifyPending2FAToken,
} from './tokens.js';
import { decryptSecret } from './secretBox.js';
import { normalizeBackupCode } from './totp.js';
import { acceptTotp } from './totp-replay.js';
import { endAccessTokens } from './account-state.js';
import { announceAccessEnded } from './access-ended.js';

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    /**
     * How long until the caller may retry, for a 429.
     *
     * Carried on the error rather than computed at the route, because only the
     * code that decided to refuse knows when the refusal lifts. Without it the
     * client can only guess, and guessing is what produced issue #36's worst
     * symptom — a screen that silently showed less than the whole chart.
     */
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

/**
 * Login and refresh both return the same generic failure. Distinguishing
 * "no such account" from "wrong password", or "expired" from "revoked", tells
 * an attacker which clinician emails are registered on the platform.
 */
const INVALID_CREDENTIALS = () =>
  new AuthError('Invalid email or password', 401, 'invalid_credentials');
const INVALID_REFRESH = () =>
  new AuthError('Session expired, please sign in again', 401, 'invalid_refresh_token');

// Account lockout. login_attempts was already being written on every attempt
// but never read, so brute force was slowed only by the per-IP endpoint rate
// limit (auth/routes.ts) — which does nothing against a distributed attacker
// targeting one account. This consumes that data: after LOCKOUT_THRESHOLD
// real credential-guess failures for an email inside the window, sign-in is
// refused until the failures age out.
const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_WINDOW_MINUTES = 15;

// A TOTP code is six digits: one million possibilities, valid across a
// generous three-step window (totp.ts). That is far more guessable per
// attempt than a password, so it gets a tighter lockout than
// LOCKOUT_THRESHOLD despite reusing the same table and window shape.
const TWO_FACTOR_LOCKOUT_THRESHOLD = 5;
const TWO_FACTOR_LOCKOUT_WINDOW_MINUTES = 15;
const TOO_MANY_ATTEMPTS = (retryAfterSeconds: number) =>
  new AuthError(
    `Too many failed sign-in attempts. Wait ${LOCKOUT_WINDOW_MINUTES} minutes and try again, or reset your password.`,
    429,
    'too_many_attempts',
    retryAfterSeconds,
  );

/**
 * Credential spraying: one address trying many accounts.
 *
 * The per-account lockout above cannot see it — the attacker never gives any
 * single email enough failures to trip. This counts failures per source
 * address instead, from the same login_attempts rows, which already record
 * ip_address.
 *
 * Set far above what a clinic produces. Issue #36 is about exactly this
 * mistake in the other direction: the endpoint's per-IP REQUEST limit was 10
 * per 15 minutes, so twenty clinicians behind one connection locked each other
 * out by signing in successfully. Counting failures instead means honest use
 * costs nothing — a practice reaches this only if 100 sign-ins go wrong in a
 * quarter of an hour, which is an incident either way.
 */
const IP_FAILURE_THRESHOLD = config.LOGIN_IP_FAILURE_THRESHOLD;

/**
 * login_attempts.failure_reason values on rows that record something other
 * than a failure. The column was only ever written with a reason on failed
 * rows; these are the exceptions, and each is read below.
 *
 *   SECOND_FACTOR_PENDING — the password (or the link, or Google) was right
 *   and a code is still owed. Not a sign-in: the row the code completes is.
 *
 *   PASSWORD_RESET / PASSWORD_CHANGED — the account's password was replaced.
 *   The per-account lockout counts only failures after the latest of these:
 *   guesses at a password that no longer exists say nothing about the new
 *   one, and the lockout message has always told a locked-out clinician to
 *   reset. The per-address count ignores them, so a reset cannot be used to
 *   lift the spray ceiling.
 */
export const SECOND_FACTOR_PENDING = 'second_factor_pending';
export const PASSWORD_RESET = 'password_reset';
export const PASSWORD_CHANGED = 'password_changed';

export interface RequestContext {
  ip?: string | undefined;
  userAgent?: string | undefined;
}

export interface SessionResult {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; userMetadata: Record<string, unknown> };
}

/**
 * What a password check produces. Not always a session: an account with 2FA
 * enabled gets a pending token instead, good for nothing but the one call to
 * completeTwoFactorLogin() that can turn it into a real one.
 */
export type LoginOutcome =
  | { requiresTwoFactor: true; pendingToken: string }
  | { requiresTwoFactor: false; session: SessionResult };

interface UserRow {
  id: string;
  email: string;
  encrypted_password: string | null;
  email_confirmed_at: Date | null;
  is_active: boolean;
  user_metadata: Record<string, unknown>;
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: AuthError };

export async function login(
  email: string,
  password: string,
  ctx: RequestContext,
): Promise<LoginOutcome> {
  // Returns a result rather than throwing inside the transaction on purpose:
  // withoutActor() rolls back the WHOLE transaction on a thrown error, which
  // would silently discard the recordAttempt() call made just beforehand —
  // every failed-login audit row would be written and then immediately undone
  // by the very rejection it was meant to record. Reproduced live: a wrong
  // password produced no row in login_attempts at all. Returning here instead
  // lets the transaction commit normally; the throw happens after, outside it.
  const outcome = await withoutActor<Outcome<LoginOutcome>>(async (tx) => {
    // Lockout check runs first, keyed on the presented email regardless of
    // whether an account exists — an unknown email that is being hammered
    // records 'no_such_user' failures and locks identically, so the lockout
    // response is not an account-existence oracle. The blocked attempt is
    // logged as 'locked_out', which countRecentFailures() excludes, so
    // continued hammering during a lock cannot extend it (that would turn the
    // brute-force defence into a denial of service against the real user).
    if ((await countRecentFailures(tx, email)) >= LOCKOUT_THRESHOLD) {
      await recordAttempt(tx, email, null, false, 'locked_out', ctx);
      return { ok: false, error: TOO_MANY_ATTEMPTS(await retryAfterFor(tx, email, null)) };
    }

    // Spraying, which the per-account check cannot see: no single email
    // accumulates enough failures, but one address accumulates many.
    if (ctx.ip && (await countRecentIpFailures(tx, ctx.ip)) >= IP_FAILURE_THRESHOLD) {
      await recordAttempt(tx, email, null, false, 'locked_out', ctx);
      return { ok: false, error: TOO_MANY_ATTEMPTS(await retryAfterFor(tx, null, ctx.ip)) };
    }

    const { rows } = await tx.query<UserRow>(
      `SELECT id, email, encrypted_password, email_confirmed_at, is_active, user_metadata
         FROM public.users WHERE email = $1`,
      [email],
    );
    const user = rows[0];

    if (!user) {
      // Spend the same time we would have spent hashing, so a missing account
      // is not detectable by response latency.
      await burnCycles(password);
      await recordAttempt(tx, email, null, false, 'no_such_user', ctx);
      return { ok: false, error: INVALID_CREDENTIALS() };
    }

    if (!(await verifyPassword(password, user.encrypted_password))) {
      await recordAttempt(tx, email, user.id, false, 'bad_password', ctx);
      return { ok: false, error: INVALID_CREDENTIALS() };
    }

    if (!user.is_active) {
      await recordAttempt(tx, email, user.id, false, 'inactive', ctx);
      return {
        ok: false,
        error: new AuthError('This account has been deactivated', 403, 'account_inactive'),
      };
    }

    if (!user.email_confirmed_at) {
      await recordAttempt(tx, email, user.id, false, 'email_unconfirmed', ctx);
      return {
        ok: false,
        error: new AuthError('Please verify your email before signing in', 403, 'email_unconfirmed'),
      };
    }

    // GoTrue hashed at cost 10; we use 12. The plaintext is in hand exactly
    // once per login, so upgrade opportunistically rather than forcing a reset.
    if (user.encrypted_password && needsRehash(user.encrypted_password)) {
      const upgraded = await hashPassword(password);
      await tx.query(`UPDATE public.users SET encrypted_password = $1 WHERE id = $2`, [
        upgraded,
        user.id,
      ]);
    }

    await tx.query(`UPDATE public.users SET last_sign_in_at = now() WHERE id = $1`, [user.id]);

    // The password was right. Whether that is enough to finish signing in
    // depends on whether this account turned on a second factor.
    if (await twoFactorEnabled(tx, user.id)) {
      // Not yet a sign-in: the row the code completes is. Recorded as the
      // step it is, so the sign-in history does not count one visit twice.
      await recordAttempt(tx, email, user.id, true, SECOND_FACTOR_PENDING, ctx);
      const pendingToken = await issuePending2FAToken({ userId: user.id, email: user.email });
      return { ok: true, value: { requiresTwoFactor: true, pendingToken } };
    }

    await recordAttempt(tx, email, user.id, true, null, ctx);

    const actor: Actor = { userId: user.id, email: user.email };
    return {
      ok: true,
      value: {
        requiresTwoFactor: false,
        session: {
          accessToken: await issueAccessToken(actor),
          refreshToken: await mintRefreshToken(tx, user.id, randomUUID(), ctx),
          user: { id: user.id, email: user.email, userMetadata: user.user_metadata },
        },
      },
    };
  });

  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

/**
 * The second half of a 2FA login: exchanges a pending token plus a TOTP or
 * backup code for the session login() withheld.
 *
 * Runs exactly like login()'s tail once the code checks out — same token
 * issuance, same refresh-token family creation — because from this point it
 * IS the same event; the password check and the code check are two halves of
 * one sign-in.
 *
 * Failures are counted separately from password failures (countRecentFailures
 * only counts 'bad_password' and 'no_such_user'), because a wrong TOTP code
 * says nothing about whether the password was guessed, and locking out a
 * six-digit code needs a much tighter threshold than locking out a password —
 * there are only one million of them.
 */
export async function completeTwoFactorLogin(
  pendingToken: string,
  code: string,
  ctx: RequestContext,
): Promise<SessionResult> {
  let userId: string;
  let email: string;
  try {
    ({ userId, email } = await verifyPending2FAToken(pendingToken));
  } catch {
    throw new AuthError('This sign-in has expired. Sign in again.', 401, 'invalid_pending_token');
  }

  const outcome = await withoutActor<Outcome<SessionResult>>(async (tx) => {
    if ((await countRecentTwoFactorFailures(tx, userId)) >= TWO_FACTOR_LOCKOUT_THRESHOLD) {
      return {
        ok: false,
        error: new AuthError(
          `Too many incorrect codes. Wait ${TWO_FACTOR_LOCKOUT_WINDOW_MINUTES} minutes and sign in again.`,
          429,
          'too_many_attempts',
          await retryAfterForTwoFactor(tx, userId),
        ),
      };
    }

    const { rows } = await tx.query<{
      user_metadata: Record<string, unknown>;
      two_factor_enabled: boolean | null;
      two_factor_secret: string | null;
      backup_codes: string[] | null;
    }>(
      `SELECT u.user_metadata, p.two_factor_enabled, p.two_factor_secret, p.backup_codes
         FROM public.users u
         JOIN public.profiles p ON p.user_id = u.id
        WHERE u.id = $1`,
      [userId],
    );
    const row = rows[0];
    // Disabled between the password check and this call is not a failed
    // code — nothing to verify against means nothing to guess.
    if (!row?.two_factor_enabled || !row.two_factor_secret) {
      return { ok: false, error: new AuthError('Invalid or expired code', 401, 'invalid_2fa_code') };
    }

    const secret = decryptSecret(row.two_factor_secret);
    // 'reused' is treated as wrong here: before a session exists there is no
    // reason to tell whoever is typing that the code was once good.
    if ((await acceptTotp(tx, userId, secret, code)) === 'accepted') {
      return {
        ok: true,
        value: await issueSession(tx, userId, email, row.user_metadata, ctx),
      };
    }

    const backupCodes = row.backup_codes ?? [];
    const normalized = normalizeBackupCode(code);
    const index = backupCodes.indexOf(normalized);
    if (index !== -1) {
      const remaining = [...backupCodes];
      remaining.splice(index, 1);
      await tx.query(`UPDATE public.profiles SET backup_codes = $1 WHERE user_id = $2`, [
        remaining,
        userId,
      ]);
      return {
        ok: true,
        value: await issueSession(tx, userId, email, row.user_metadata, ctx),
      };
    }

    await recordAttempt(tx, email, userId, false, 'bad_2fa_code', ctx);
    return { ok: false, error: new AuthError('Invalid or expired code', 401, 'invalid_2fa_code') };
  });

  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

async function issueSession(
  tx: Executor,
  userId: string,
  email: string,
  userMetadata: Record<string, unknown>,
  ctx: RequestContext,
): Promise<SessionResult> {
  await recordAttempt(tx, email, userId, true, null, ctx);
  const actor: Actor = { userId, email };
  return {
    accessToken: await issueAccessToken(actor),
    refreshToken: await mintRefreshToken(tx, userId, randomUUID(), ctx),
    user: { id: userId, email, userMetadata },
  };
}

interface RefreshRow {
  id: string;
  user_id: string;
  family_id: string;
  expires_at: Date;
  used_at: Date | null;
  revoked_at: Date | null;
  issued_at: Date;
  email: string;
  user_metadata: Record<string, unknown>;
  is_active: boolean;
}

/**
 * Exchanges a refresh token for a session.
 *
 * Rotation is still the theft detector: a token that has already been
 * exchanged, presented again after the grace window, revokes the whole family.
 * That is the correct trade on a system holding clinical records — we cannot
 * tell a stolen replay from a confused client, so we sign everyone on that
 * session out.
 *
 * What it is not: a page-load or a second tab. Every `/app` boot posts
 * `/auth/refresh` (the access token lives in memory). Two tabs, a retried POST,
 * or Playwright opening a new page against the same cookie jar will present
 * the same token twice, often while the first exchange is still in flight.
 * Treating that as theft signed the clinician out of a live clinic day. Ten
 * browser tests then failed for the same reason: the first spec rotated, the
 * rest replayed the cookie and were locked out.
 *
 * So:
 *
 *   * An unused token younger than one access-token lifetime is resumed
 *     in place — a new access token, the same refresh cookie. Page loads
 *     and extra tabs share it.
 *   * An unused token older than that is rotated, same family.
 *   * A used token presented inside REFRESH_REUSE_GRACE_SECONDS is treated
 *     as a concurrent retry: a successor is minted, the family is not
 *     revoked.
 *   * A used token presented after the grace window still revokes the family.
 *
 * Returns a result rather than throwing inside the transaction, for the same
 * reason login() does: withoutActor() rolls back the whole transaction on a
 * thrown error, which silently undid the revocation UPDATE the instant it ran
 * — the family-wide revoke that reuse detection exists to perform never
 * actually persisted, in every case, because the very rejection meant to
 * follow it discarded it first. Reproduced live with two server processes:
 * replaying an already-used token correctly failed, but the still-current
 * token in the same family kept right on working afterward — the "whole
 * family is revoked" comment above was describing dead code.
 */
export async function refresh(
  presentedToken: string,
  ctx: RequestContext,
): Promise<SessionResult> {
  const outcome = await withoutActor<Outcome<SessionResult>>(async (tx) => {
    const { rows } = await tx.query<RefreshRow>(
      `SELECT rt.id, rt.user_id, rt.family_id, rt.expires_at, rt.used_at, rt.revoked_at,
              rt.issued_at, u.email, u.user_metadata, u.is_active
         FROM public.refresh_tokens rt
         JOIN public.users u ON u.id = rt.user_id
        WHERE rt.token_hash = $1
        FOR UPDATE OF rt`,
      [hashRefreshToken(presentedToken)],
    );
    const row = rows[0];

    if (!row) return { ok: false, error: INVALID_REFRESH() };

    if (row.revoked_at || row.expires_at <= new Date() || !row.is_active) {
      return { ok: false, error: INVALID_REFRESH() };
    }

    const actor: Actor = { userId: row.user_id, email: row.email };
    const sessionOf = async (refreshToken: string): Promise<Outcome<SessionResult>> => ({
      ok: true,
      value: {
        accessToken: await issueAccessToken(actor),
        refreshToken,
        user: { id: row.user_id, email: row.email, userMetadata: row.user_metadata },
      },
    });

    if (row.used_at) {
      const reusedAfterMs = Date.now() - row.used_at.getTime();
      const graceMs = config.REFRESH_REUSE_GRACE_SECONDS * 1000;
      if (graceMs > 0 && reusedAfterMs <= graceMs) {
        // Concurrent retry: the legitimate client still holds this cookie
        // because the Set-Cookie from the first rotation has not landed, or
        // a second tab posted the same body. Do not revoke the family.
        const next = await mintRefreshToken(tx, row.user_id, row.family_id, ctx);
        return sessionOf(next);
      }

      await tx.query(
        `UPDATE public.refresh_tokens
            SET revoked_at = now(), revoked_reason = 'reuse_detected'
          WHERE family_id = $1 AND revoked_at IS NULL`,
        [row.family_id],
      );
      console.warn(
        `[auth] refresh token reuse detected for user ${row.user_id}; family ${row.family_id} revoked`,
      );
      return { ok: false, error: INVALID_REFRESH() };
    }

    const issuedAgeMs = Date.now() - row.issued_at.getTime();
    if (issuedAgeMs < config.ACCESS_TOKEN_TTL_SECONDS * 1000) {
      // Resume. The cookie stays live so a reload or a second tab does not
      // burn the family. Rotation still happens once this token outlives an
      // access-token lifetime.
      return sessionOf(presentedToken);
    }

    await tx.query(`UPDATE public.refresh_tokens SET used_at = now() WHERE id = $1`, [row.id]);

    return sessionOf(await mintRefreshToken(tx, row.user_id, row.family_id, ctx));
  });

  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

/**
 * Whether this account has a second factor enrolled.
 *
 * Shared by every path that can produce a session, so a new sign-in route
 * cannot forget to ask. That is not hypothetical: 2FA was enforced in login()
 * and nowhere else, so OAuth and magic-link sign-in handed out full sessions to
 * accounts with TOTP enabled.
 */
async function twoFactorEnabled(tx: Pick<PoolClient, 'query'>, userId: string): Promise<boolean> {
  const { rows } = await tx.query<{ two_factor_enabled: boolean | null }>(
    `SELECT two_factor_enabled FROM public.profiles WHERE user_id = $1`,
    [userId],
  );
  return Boolean(rows[0]?.two_factor_enabled);
}

/**
 * Mints a session without a password check. Only for flows that have already
 * proven possession another way — consuming a single-use magic-link token, or
 * completing an OAuth exchange. Never call it from a path where the caller
 * supplied the user id.
 *
 * Returns the same outcome shape as login(), because it owes the same second
 * factor. It previously returned a session unconditionally, which meant a
 * clinician who had enrolled in TOTP was fully protected at /auth/login and not
 * protected at all through Google sign-in or a magic link — the enrolment gave
 * an assurance the other two doors did not honour. Proving control of an
 * address or a Google account is a first factor; it is not the second one.
 *
 * It also owns what happens to an account that had never confirmed its address
 * until this call: it is confirmed here, and any password already on it is
 * cleared, because confirming is precisely what would otherwise make that
 * password usable. See the note at the UPDATE below.
 */
export async function createSessionFor(
  userId: string,
  ctx: RequestContext,
  proof: 'mailbox' | 'partner' = 'mailbox',
): Promise<LoginOutcome & { passwordCleared: boolean }> {
  return withoutActor(async (tx) => {
    const { rows } = await tx.query<UserRow>(
      `SELECT id, email, encrypted_password, email_confirmed_at, is_active, user_metadata
         FROM public.users WHERE id = $1`,
      [userId],
    );
    const user = rows[0];
    if (!user || !user.is_active) throw INVALID_CREDENTIALS();

    // A pre-linked partner subject authenticates the user but cannot verify their mailbox.
    if (proof === 'partner' && !user.email_confirmed_at) throw INVALID_CREDENTIALS();

    // Following a link from the address on file proves control of it, so this
    // doubles as verification for an account that had not confirmed yet.
    //
    // And that confirmation is exactly what makes any password already on the
    // account dangerous. An unconfirmed account with a password got it from
    // register(), the only place that sets one without proof of the address:
    // resetPassword() needs a token mailed to it and changePassword() needs a
    // session. So the password was chosen by somebody who never showed they
    // own this mailbox — while the person standing at this door just did.
    //
    // Confirming without dropping it is the pre-hijack: an attacker registers
    // victim@clinic.ca with a password of their choosing, login refuses them
    // at the email_unconfirmed gate above, and they wait. The victim signs in
    // with Google, or clicks a magic link, and this line lifts that gate — for
    // both of them. The victim's own sign-in is what arms the attacker's
    // dormant password, and nothing about the account looks wrong afterwards.
    //
    // The CASE reads the pre-UPDATE value (SET expressions always see the old
    // row), so the clear and the confirmation are decided from the same state
    // in the same statement — a concurrent confirmation cannot land between
    // them.
    await tx.query(
      `UPDATE public.users
          SET last_sign_in_at = now(),
              email_confirmed_at = COALESCE(email_confirmed_at, now()),
              encrypted_password = CASE
                WHEN email_confirmed_at IS NULL THEN NULL
                ELSE encrypted_password
              END
        WHERE id = $1`,
      [user.id],
    );

    // Said back to the caller, so the person who just signed in can be told
    // why the password they may remember no longer works.
    const passwordCleared = !user.email_confirmed_at && Boolean(user.encrypted_password);

    if (!user.email_confirmed_at) {
      // Sessions belonging to whoever set that password go with it. An
      // unconfirmed account should not have any — login() refuses it and this
      // function is the only other minter — but "should not" is the assumption
      // the pre-hijack was built on, and revoking nothing costs nothing.
      //
      // Ordered before mintRefreshToken() below so this sign-in's own token,
      // issued moments later in the same transaction, survives it.
      await tx.query(
        `UPDATE public.refresh_tokens
            SET revoked_at = now(), revoked_reason = 'unverified_password_cleared'
          WHERE user_id = $1 AND revoked_at IS NULL`,
        [user.id],
      );
    }

    // Google and magic-link sign-ins belong in the account's sign-in history
    // as much as password ones do; before this they left no row at all.
    if (await twoFactorEnabled(tx, user.id)) {
      await recordAttempt(tx, user.email, user.id, true, SECOND_FACTOR_PENDING, ctx);
      const pendingToken = await issuePending2FAToken({ userId: user.id, email: user.email });
      return { requiresTwoFactor: true, pendingToken, passwordCleared };
    }

    await recordAttempt(tx, user.email, user.id, true, null, ctx);
    const actor: Actor = { userId: user.id, email: user.email };
    return {
      passwordCleared,
      requiresTwoFactor: false,
      session: {
        accessToken: await issueAccessToken(actor),
        refreshToken: await mintRefreshToken(tx, user.id, randomUUID(), ctx),
        user: { id: user.id, email: user.email, userMetadata: user.user_metadata },
      },
    };
  });
}

/** Revokes the whole family, so signing out on one device ends that session. */
export async function logout(presentedToken: string): Promise<void> {
  await withoutActor(async (tx) => {
    await tx.query(
      `UPDATE public.refresh_tokens
          SET revoked_at = now(), revoked_reason = 'logout'
        WHERE family_id = (SELECT family_id FROM public.refresh_tokens WHERE token_hash = $1)
          AND revoked_at IS NULL`,
      [hashRefreshToken(presentedToken)],
    );
  });
}

export interface SignInAttempt {
  id: string;
  createdAt: string;
  succeeded: boolean;
  /** failure_reason as stored; null on a completed sign-in. */
  reason: string | null;
  ipAddress: string | null;
  userAgent: string | null;
}

export const SIGN_IN_HISTORY_LIMIT = 20;
export const SIGN_IN_COUNT_WINDOW_DAYS = 30;

/**
 * The account's own recent sign-in attempts, newest first, for the security
 * screen.
 *
 * That screen read a login_history table the server never writes — the
 * browser inserted into it after the fact, and its sign-out row was written
 * after the session that authorised it had gone, so it never landed. Every
 * attempt the server actually judges is in login_attempts; this is that.
 *
 * Matched by the account's address rather than only by user_id, so failures
 * against the address that never reached an account check — a lockout refusal
 * is recorded before the account is looked up — are shown too. Rows from
 * before this account existed are not: an address that belonged to a deleted
 * account keeps that account's history (user_id is nulled, the address is
 * not), and a new registrant of the address has no business reading it.
 */
export async function signInHistory(userId: string): Promise<{
  attempts: SignInAttempt[];
  successfulSignIns: number;
  windowDays: number;
}> {
  return withoutActor(async (tx) => {
    const { rows } = await tx.query<{
      id: string;
      created_at: Date;
      succeeded: boolean;
      failure_reason: string | null;
      ip: string | null;
      user_agent: string | null;
    }>(
      `SELECT a.id, a.created_at, a.succeeded, a.failure_reason, host(a.ip_address) AS ip, a.user_agent
         FROM public.users u
         JOIN public.login_attempts a
           ON a.email = u.email
          AND (a.user_id IS NULL OR a.user_id = u.id)
          AND a.created_at >= u.created_at
        WHERE u.id = $1
        ORDER BY a.created_at DESC
        LIMIT $2`,
      [userId, SIGN_IN_HISTORY_LIMIT],
    );

    // Completed sign-ins only: not the password half of a two-factor one,
    // not a password change, not a refusal.
    const { rows: counted } = await tx.query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM public.users u
         JOIN public.login_attempts a ON a.email = u.email AND a.user_id = u.id
        WHERE u.id = $1
          AND a.succeeded = true
          AND a.failure_reason IS NULL
          AND a.created_at > now() - make_interval(days => $2::int)`,
      [userId, String(SIGN_IN_COUNT_WINDOW_DAYS)],
    );

    return {
      attempts: rows.map((row) => ({
        id: row.id,
        createdAt: row.created_at.toISOString(),
        succeeded: row.succeeded,
        reason: row.failure_reason,
        ipAddress: row.ip,
        userAgent: row.user_agent,
      })),
      successfulSignIns: Number(counted[0]?.n ?? 0),
      windowDays: SIGN_IN_COUNT_WINDOW_DAYS,
    };
  });
}

/**
 * Ends every session for a user — signed out everywhere, password reset, admin
 * lockout, breach response — and ends it now: the refresh tokens, the access
 * tokens already handed out, and the live-update connections opened with them.
 */
export async function revokeAllSessions(userId: string, reason: string): Promise<void> {
  await withoutActor(async (tx) => {
    await tx.query(
      `UPDATE public.refresh_tokens
          SET revoked_at = now(), revoked_reason = $2
        WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId, reason],
    );
    await endAccessTokens(tx, userId, new Date());
  });
  announceAccessEnded(userId);
}

/**
 * The other half of a password change, for the devices that are not this one.
 *
 * changePassword() revokes the refresh tokens and hands this device a new
 * session. The access tokens end here, once that new session is on its way:
 * ended any earlier, a request this browser had already sent would be refused
 * and the clinician who just changed the password would be signed out by it.
 *
 * `changedAt` is from before the new session was issued, so the new token is
 * never among those it ends. Never throws: the password has changed either
 * way, and the old tokens run out by themselves within fifteen minutes.
 */
export async function endAccessElsewhere(userId: string, changedAt: Date): Promise<void> {
  try {
    await withoutActor((tx) => endAccessTokens(tx, userId, changedAt));
  } catch (err) {
    console.error('[auth] could not end the access tokens issued before a password change', err);
  }
  announceAccessEnded(userId);
}

type Executor = { query: (text: string, values?: unknown[]) => Promise<unknown> };

export async function mintRefreshToken(
  tx: Executor,
  userId: string,
  familyId: string,
  ctx: RequestContext,
): Promise<string> {
  const token = generateRefreshToken();
  await tx.query(
    `INSERT INTO public.refresh_tokens
       (user_id, family_id, token_hash, expires_at, user_agent, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, familyId, hashRefreshToken(token), refreshTokenExpiry(), ctx.userAgent ?? null, ctx.ip ?? null],
  );
  return token;
}

/**
 * Counts recent credential-guess failures for an email. Only 'bad_password'
 * and 'no_such_user' count — 'inactive'/'email_unconfirmed' mean the password
 * may well be right but the account state blocks login, and locking those out
 * would punish a confused legitimate user rather than an attacker. Uses the
 * (email, created_at DESC) index from migration 0002.
 */
async function countRecentFailures(
  tx: Pick<PoolClient, 'query'>,
  email: string,
): Promise<number> {
  const { rows } = await tx.query<{ n: string }>(
    `SELECT count(*)::text AS n
       FROM public.login_attempts
      WHERE email = $1
        AND succeeded = false
        AND failure_reason IN ('bad_password', 'no_such_user')
        AND created_at > now() - make_interval(mins => $2::int)
        AND created_at > ${SINCE_PASSWORD_REPLACED('$1')}`,
    [email, String(LOCKOUT_WINDOW_MINUTES)],
  );
  return Number(rows[0]?.n ?? 0);
}

/** When the password for the email in `param` was last replaced, or -infinity. */
const SINCE_PASSWORD_REPLACED = (param: string) =>
  `COALESCE((SELECT max(m.created_at) FROM public.login_attempts m
              WHERE m.email = ${param}::citext
                AND m.succeeded = true
                AND m.failure_reason IN ('${PASSWORD_RESET}', '${PASSWORD_CHANGED}')),
            '-infinity'::timestamptz)`;

/**
 * Failures from one source address, whatever account they targeted.
 *
 * Same exclusions as countRecentFailures: 'locked_out' is not counted, so
 * hammering during a block cannot extend it into a denial of service against
 * everyone else sharing that connection — which for a clinic is the whole
 * practice.
 */
async function countRecentIpFailures(
  tx: Pick<PoolClient, 'query'>,
  ip: string,
): Promise<number> {
  const { rows } = await tx.query<{ n: string }>(
    `SELECT count(*)::text AS n
       FROM public.login_attempts
      WHERE ip_address = $1::inet
        AND succeeded = false
        AND failure_reason IN ('bad_password', 'no_such_user')
        AND created_at > now() - make_interval(mins => $2::int)`,
    [ip, String(LOCKOUT_WINDOW_MINUTES)],
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * Seconds until the oldest counted failure ages out — the moment one attempt
 * frees up.
 *
 * A real number rather than the window length: telling someone to wait fifteen
 * minutes when they may retry in forty seconds is the kind of small dishonesty
 * that teaches people to ignore the message.
 */
async function retryAfterFor(
  tx: Pick<PoolClient, 'query'>,
  email: string | null,
  ip: string | null,
): Promise<number> {
  const { rows } = await tx.query<{ oldest: Date | null }>(
    `SELECT min(created_at) AS oldest
       FROM public.login_attempts
      WHERE succeeded = false
        AND failure_reason IN ('bad_password', 'no_such_user')
        AND created_at > now() - make_interval(mins => $1::int)
        AND ($2::text IS NULL OR email = $2::text)
        AND ($2::text IS NULL OR created_at > ${SINCE_PASSWORD_REPLACED('$2')})
        AND ($3::text IS NULL OR ip_address = $3::inet)`,
    [String(LOCKOUT_WINDOW_MINUTES), email, ip],
  );

  const oldest = rows[0]?.oldest;
  if (!oldest) return LOCKOUT_WINDOW_MINUTES * 60;

  const freesUpAt = oldest.getTime() + LOCKOUT_WINDOW_MINUTES * 60_000;
  return Math.max(1, Math.ceil((freesUpAt - Date.now()) / 1000));
}

/** Same shape as countRecentFailures, scoped by user id instead of email — by
 * this point the account is known, not merely claimed. */
async function countRecentTwoFactorFailures(
  tx: Pick<PoolClient, 'query'>,
  userId: string,
): Promise<number> {
  const { rows } = await tx.query<{ n: string }>(
    `SELECT count(*)::text AS n
       FROM public.login_attempts
      WHERE user_id = $1
        AND succeeded = false
        AND failure_reason = 'bad_2fa_code'
        AND created_at > now() - make_interval(mins => $2::int)`,
    [userId, String(TWO_FACTOR_LOCKOUT_WINDOW_MINUTES)],
  );
  return Number(rows[0]?.n ?? 0);
}

async function retryAfterForTwoFactor(
  tx: Pick<PoolClient, 'query'>,
  userId: string,
): Promise<number> {
  const { rows } = await tx.query<{ oldest: Date | null }>(
    `SELECT min(created_at) AS oldest
       FROM public.login_attempts
      WHERE user_id = $1
        AND succeeded = false
        AND failure_reason = 'bad_2fa_code'
        AND created_at > now() - make_interval(mins => $2::int)`,
    [userId, String(TWO_FACTOR_LOCKOUT_WINDOW_MINUTES)],
  );
  const oldest = rows[0]?.oldest;
  if (!oldest) return TWO_FACTOR_LOCKOUT_WINDOW_MINUTES * 60;
  const freesUpAt = oldest.getTime() + TWO_FACTOR_LOCKOUT_WINDOW_MINUTES * 60_000;
  return Math.max(1, Math.ceil((freesUpAt - Date.now()) / 1000));
}

export async function recordAttempt(
  tx: Executor,
  email: string,
  userId: string | null,
  succeeded: boolean,
  reason: string | null,
  ctx: RequestContext,
): Promise<void> {
  await tx.query(
    `INSERT INTO public.login_attempts
       (email, user_id, succeeded, failure_reason, ip_address, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [email, userId, succeeded, reason, ctx.ip ?? null, ctx.userAgent ?? null],
  );
}
