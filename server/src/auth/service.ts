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
  refreshTokenExpiry,
} from './tokens.js';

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

export interface RequestContext {
  ip?: string | undefined;
  userAgent?: string | undefined;
}

export interface SessionResult {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; userMetadata: Record<string, unknown> };
}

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
): Promise<SessionResult> {
  // Returns a result rather than throwing inside the transaction on purpose:
  // withoutActor() rolls back the WHOLE transaction on a thrown error, which
  // would silently discard the recordAttempt() call made just beforehand —
  // every failed-login audit row would be written and then immediately undone
  // by the very rejection it was meant to record. Reproduced live: a wrong
  // password produced no row in login_attempts at all. Returning here instead
  // lets the transaction commit normally; the throw happens after, outside it.
  const outcome = await withoutActor<Outcome<SessionResult>>(async (tx) => {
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
    await recordAttempt(tx, email, user.id, true, null, ctx);

    const actor: Actor = { userId: user.id, email: user.email };
    return {
      ok: true,
      value: {
        accessToken: await issueAccessToken(actor),
        refreshToken: await mintRefreshToken(tx, user.id, randomUUID(), ctx),
        user: { id: user.id, email: user.email, userMetadata: user.user_metadata },
      },
    };
  });

  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

interface RefreshRow {
  id: string;
  user_id: string;
  family_id: string;
  expires_at: Date;
  used_at: Date | null;
  revoked_at: Date | null;
  email: string;
  user_metadata: Record<string, unknown>;
  is_active: boolean;
}

/**
 * Exchanges a refresh token for a new pair, rotating it.
 *
 * If a token that has already been exchanged is presented again, we cannot tell
 * whether the attacker replayed it or the legitimate client did — only that one
 * of the two holds a copy they should not. The whole family is revoked, which
 * signs out the real user. That is the correct trade on a system holding
 * clinical records.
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
              u.email, u.user_metadata, u.is_active
         FROM public.refresh_tokens rt
         JOIN public.users u ON u.id = rt.user_id
        WHERE rt.token_hash = $1
        FOR UPDATE OF rt`,
      [hashRefreshToken(presentedToken)],
    );
    const row = rows[0];

    if (!row) return { ok: false, error: INVALID_REFRESH() };

    if (row.used_at) {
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

    if (row.revoked_at || row.expires_at <= new Date() || !row.is_active) {
      return { ok: false, error: INVALID_REFRESH() };
    }

    await tx.query(`UPDATE public.refresh_tokens SET used_at = now() WHERE id = $1`, [row.id]);

    const actor: Actor = { userId: row.user_id, email: row.email };
    return {
      ok: true,
      value: {
        accessToken: await issueAccessToken(actor),
        // Same family: this is a rotation, not a new session.
        refreshToken: await mintRefreshToken(tx, row.user_id, row.family_id, ctx),
        user: { id: row.user_id, email: row.email, userMetadata: row.user_metadata },
      },
    };
  });

  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

/**
 * Mints a session without a password check. Only for flows that have already
 * proven possession another way — consuming a single-use magic-link token, or
 * completing an OAuth exchange. Never call it from a path where the caller
 * supplied the user id.
 */
export async function createSessionFor(
  userId: string,
  ctx: RequestContext,
): Promise<SessionResult> {
  return withoutActor(async (tx) => {
    const { rows } = await tx.query<UserRow>(
      `SELECT id, email, encrypted_password, email_confirmed_at, is_active, user_metadata
         FROM public.users WHERE id = $1`,
      [userId],
    );
    const user = rows[0];
    if (!user || !user.is_active) throw INVALID_CREDENTIALS();

    // Following a link from the address on file proves control of it, so this
    // doubles as verification for an account that had not confirmed yet.
    await tx.query(
      `UPDATE public.users
          SET last_sign_in_at = now(),
              email_confirmed_at = COALESCE(email_confirmed_at, now())
        WHERE id = $1`,
      [user.id],
    );

    const actor: Actor = { userId: user.id, email: user.email };
    return {
      accessToken: await issueAccessToken(actor),
      refreshToken: await mintRefreshToken(tx, user.id, randomUUID(), ctx),
      user: { id: user.id, email: user.email, userMetadata: user.user_metadata },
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

/** Ends every session for a user — password change, admin lockout, breach response. */
export async function revokeAllSessions(userId: string, reason: string): Promise<void> {
  await withoutActor(async (tx) => {
    await tx.query(
      `UPDATE public.refresh_tokens
          SET revoked_at = now(), revoked_reason = $2
        WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId, reason],
    );
  });
}

type Executor = { query: (text: string, values?: unknown[]) => Promise<unknown> };

async function mintRefreshToken(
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
        AND created_at > now() - make_interval(mins => $2::int)`,
    [email, String(LOCKOUT_WINDOW_MINUTES)],
  );
  return Number(rows[0]?.n ?? 0);
}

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
        AND ($3::text IS NULL OR ip_address = $3::inet)`,
    [String(LOCKOUT_WINDOW_MINUTES), email, ip],
  );

  const oldest = rows[0]?.oldest;
  if (!oldest) return LOCKOUT_WINDOW_MINUTES * 60;

  const freesUpAt = oldest.getTime() + LOCKOUT_WINDOW_MINUTES * 60_000;
  return Math.max(1, Math.ceil((freesUpAt - Date.now()) / 1000));
}

async function recordAttempt(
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
