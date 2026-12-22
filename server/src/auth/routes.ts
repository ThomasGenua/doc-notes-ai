import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { authenticate, identifierLimiters, limiter } from '../middleware.js';
import { config } from '../config.js';
import { withoutActor } from '../db.js';
import {
  AuthError,
  completeTwoFactorLogin,
  createSessionFor,
  endAccessElsewhere,
  login,
  logout,
  revokeAllSessions,
  refresh,
  signInHistory,
  type RequestContext,
} from './service.js';
import {
  changePassword,
  consumeToken,
  register,
  requestMagicLink,
  requestPasswordReset,
  resendVerification,
  resetPassword,
  verifyEmail,
} from './registration.js';
import { PENDING_2FA_COOKIE, pending2faCookieOptions, REFRESH_COOKIE, refreshCookieOptions } from './cookies.js';

const credentialsSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(1).max(512),
});

const twoFactorLoginSchema = z.object({
  // Optional because the OAuth callback cannot hand the token to the client —
  // it is a redirect — so it leaves it in a cookie instead and the client posts
  // only the code. Password and magic-link sign-in both send it in the body.
  pendingToken: z.string().min(1).optional(),
  // 6-digit TOTP or an 8+ character backup code (two-factor.ts's shape).
  code: z.string().min(6).max(64),
});

const updateUserSchema = z.object({
  password: z.string().min(1).max(512).optional(),
  currentPassword: z.string().max(512).optional(),
  // 6-digit TOTP or a backup code, as at /auth/login/verify-2fa.
  code: z.string().max(64).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});

const registerSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(8).max(512),
  // Two arguments since zod 4: the key schema, then the value schema. The
  // one-argument form still parses at runtime — which is why nothing caught
  // this except tsc — but it reads the lone argument as the KEY schema, so
  // what looked like "any values" was "keys that are unknown".
  userMetadata: z.record(z.string(), z.unknown()).optional(),
});

export function authRoutes(app: Express): void {
  // Two controls, doing different jobs.
  //
  // This limiter counts REQUESTS and is not the brute-force defence — login()
  // counts failures, per account and per source address, from login_attempts.
  // It used to be 10 per 15 minutes keyed on IP, which on one clinic
  // connection meant ten sign-ins per quarter hour for everybody, and staff
  // arriving together locked each other out by succeeding. Sizing it per
  // minute leaves it doing the one thing it is good for — bounding how fast
  // one address can make the server hash passwords — without standing in for
  // a control that already exists. See issue #36.
  app.post('/auth/login', limiter(config.LOGIN_REQUESTS_PER_MINUTE, 60_000), async (req, res) => {
    const parsed = credentialsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    try {
      const outcome = await login(parsed.data.email, parsed.data.password, contextOf(req));
      // The password was right, but that is not a session yet: no cookie, no
      // access token. Only completeTwoFactorLogin() below can turn this into
      // one, and only with the code that goes with it.
      if (outcome.requiresTwoFactor) {
        return res.json({ requiresTwoFactor: true, pendingToken: outcome.pendingToken });
      }
      const { session } = outcome;
      return res
        .cookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions)
        .json({ accessToken: session.accessToken, user: session.user });
    } catch (err) {
      return sendAuthError(res, err);
    }
  });

  // The second half of a 2FA sign-in. Rate-limited per IP like /auth/login
  // itself, and completeTwoFactorLogin() separately counts and locks out
  // repeated wrong codes per account — a six-digit code needs a much tighter
  // per-account ceiling than an IP-keyed request limiter can express on its
  // own, the same reasoning login()'s own lockout exists for.
  app.post(
    '/auth/login/verify-2fa',
    limiter(config.LOGIN_REQUESTS_PER_MINUTE, 60_000),
    async (req, res) => {
      const parsed = twoFactorLoginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'A pending token and code are required' });
      }

      // Body first, then the cookie the OAuth callback left.
      const pendingToken = parsed.data.pendingToken ?? req.cookies[PENDING_2FA_COOKIE];
      if (!pendingToken) {
        return res.status(400).json({ error: 'A pending token and code are required' });
      }

      try {
        const session = await completeTwoFactorLogin(
          pendingToken,
          parsed.data.code,
          contextOf(req),
        );
        // Cleared only once the code is accepted. Clearing it on a wrong code
        // would make a typo cost the whole Google round trip, where the
        // password path just lets the clinician type it again — and it would
        // buy nothing: the pending token expires in five minutes either way,
        // and repeated wrong codes are already bounded by the per-account
        // lockout in completeTwoFactorLogin.
        res.clearCookie(PENDING_2FA_COOKIE, pending2faCookieOptions);
        return res
          .cookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions)
          .json({ accessToken: session.accessToken, user: session.user });
      } catch (err) {
        return sendAuthError(res, err);
      }
    },
  );

  app.post('/auth/refresh', limiter(config.REFRESH_REQUESTS_PER_MINUTE, 60_000), async (req, res) => {
    const token = req.cookies[REFRESH_COOKIE];
    if (!token) {
      return res.status(401).json({ error: 'Not signed in', code: 'no_refresh_token' });
    }

    try {
      const session = await refresh(token, contextOf(req));
      return res
        .cookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions)
        .json({ accessToken: session.accessToken, user: session.user });
    } catch (err) {
      // A database/network failure does not prove the cookie is invalid.
      // Clearing it on a 500 turned a temporary outage into a lasting 401.
      if (err instanceof AuthError && err.code === 'invalid_refresh_token') {
        res.clearCookie(REFRESH_COOKIE, refreshCookieOptions);
      }
      return sendAuthError(res, err);
    }
  });

  app.post('/auth/logout', async (req, res) => {
    const token = req.cookies[REFRESH_COOKIE];
    if (token) await logout(token);
    return res.clearCookie(REFRESH_COOKIE, refreshCookieOptions).status(204).end();
  });

  /**
   * Revokes every refresh token the account holds, not just this device's.
   *
   * The control this backs is "I lost a laptop" — the one moment where logging
   * out of the current browser is precisely not what the user means. Until this
   * existed, revokeAllSessions() was reachable only as a side effect of
   * changing or resetting a password, so the honest answer to a global sign-out
   * request was that the server could not do it.
   *
   * Authenticated by access token rather than by the refresh cookie, because
   * the caller is asking about the whole account rather than about the session
   * the cookie identifies.
   */
  app.post('/auth/logout-all', authenticate, async (req, res) => {
    await revokeAllSessions(req.actor.userId, 'user_requested_global_signout');
    return res.clearCookie(REFRESH_COOKIE, refreshCookieOptions).status(204).end();
  });

  // The account as the server holds it. Used to return only the id and email,
  // so a session started from an email link had no name in it until a reload
  // replaced it with one from /auth/refresh, and the profile screen's Created
  // and Last Sign In rows could only ever show a dash.
  app.get('/auth/me', authenticate, async (req, res) => {
    const account = await withoutActor(async (tx) => {
      const { rows } = await tx.query<{
        user_metadata: Record<string, unknown>;
        created_at: Date;
        last_sign_in_at: Date | null;
      }>(
        `SELECT user_metadata, created_at, last_sign_in_at FROM public.users WHERE id = $1`,
        [req.actor.userId],
      );
      return rows[0] ?? null;
    });
    if (!account) return res.status(401).json({ error: 'Sign in again', code: 'no_account' });
    return res.json({
      user: {
        id: req.actor.userId,
        email: req.actor.email,
        userMetadata: account.user_metadata,
        created_at: account.created_at.toISOString(),
        last_sign_in_at: account.last_sign_in_at?.toISOString() ?? null,
      },
    });
  });

  // The anonymous account routes. Each used to be five an hour per address,
  // which on one clinic connection was five magic links, resets or sign-ups an
  // hour for the whole building (#36). Five an hour now follows the email —
  // wherever the requests come from, so an inbox still cannot be flooded — or
  // the single-use token, and the address keeps only a looser ceiling over
  // every account, which is what still bounds spraying from one place.
  const perEmail = () =>
    identifierLimiters({
      perIdentifier: 5,
      perAddress: config.AUTH_ANONYMOUS_REQUESTS_PER_HOUR,
      windowMs: 60 * 60_000,
      identify: (req) => emailFrom(req.body)?.trim().toLowerCase() ?? null,
    });
  const perToken = () =>
    identifierLimiters({
      perIdentifier: 5,
      perAddress: config.AUTH_ANONYMOUS_REQUESTS_PER_HOUR,
      windowMs: 60 * 60_000,
      identify: (req) => tokenFrom(req.body),
    });

  // The caller's own recent sign-in attempts. See signInHistory().
  app.get('/auth/sign-in-history', authenticate, limiter(30, 60_000), async (req, res) => {
    return res.json(await signInHistory(req.actor.userId));
  });

  app.post('/auth/register', ...perEmail(), async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
    }

    try {
      const user = await register(
        parsed.data.email,
        parsed.data.password,
        parsed.data.userMetadata ?? {},
      );
      // No session is returned: the account is unusable until the address is
      // verified, and returning one here would skip that.
      return res.status(201).json({ user });
    } catch (err) {
      return sendAuthError(res, err);
    }
  });

  app.post('/auth/verify-email', ...perToken(), async (req, res) => {
    const token = tokenFrom(req.body);
    if (!token) return res.status(400).json({ error: 'Missing token' });

    try {
      await verifyEmail(token);
      return res.json({ verified: true });
    } catch (err) {
      return sendAuthError(res, err);
    }
  });

  app.post('/auth/resend-verification', ...perEmail(), async (req, res) => {
    const email = emailFrom(req.body);
    if (email) await resendVerification(email);
    // Always 202: whether the address exists is not disclosed.
    return res.status(202).json({ sent: true });
  });

  app.post('/auth/password-reset', ...perEmail(), async (req, res) => {
    const email = emailFrom(req.body);
    if (email) await requestPasswordReset(email);
    return res.status(202).json({ sent: true });
  });

  app.post('/auth/password-reset/confirm', ...perToken(), async (req, res) => {
    const body = (req.body ?? {}) as { token?: string; password?: string };
    if (!body.token || !body.password) {
      return res.status(400).json({ error: 'Token and password are required' });
    }

    try {
      await resetPassword(body.token, body.password, contextOf(req));
      return res.json({ reset: true });
    } catch (err) {
      return sendAuthError(res, err);
    }
  });

  app.post('/auth/magic-link', ...perEmail(), async (req, res) => {
    const email = emailFrom(req.body);
    if (email) await requestMagicLink(email);
    return res.status(202).json({ sent: true });
  });

  app.post('/auth/magic-link/consume', ...perToken(), async (req, res) => {
    const token = tokenFrom(req.body);
    if (!token) return res.status(400).json({ error: 'Missing token' });

    try {
      const user = await consumeToken(token, 'magic_link');
      const outcome = await createSessionFor(user.id, contextOf(req));
      // True when this link confirmed the address and, in doing so, removed a
      // password set before anyone had proved they own it (see
      // createSessionFor). The page says so; otherwise the password the
      // clinician remembers setting just stops working, with no reason given.
      const { passwordCleared } = outcome;
      // Following a link sent to the address on file is one factor. An account
      // with TOTP enrolled still owes its code, exactly as at /auth/login.
      if (outcome.requiresTwoFactor) {
        return res.json({ requiresTwoFactor: true, pendingToken: outcome.pendingToken, passwordCleared });
      }
      const { session } = outcome;
      return res
        .cookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions)
        .json({ accessToken: session.accessToken, user: session.user, passwordCleared });
    } catch (err) {
      return sendAuthError(res, err);
    }
  });

  // Counted per clinician (authenticate runs first). changePassword() keeps
  // its own, tighter count of wrong current passwords; this only bounds how
  // fast one session can make the server hash.
  app.patch('/auth/user', authenticate, limiter(config.LOGIN_REQUESTS_PER_MINUTE, 60_000), async (req, res) => {
    const parsed = updateUserSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
    }
    const body = parsed.data;
    const changedAt = new Date();

    try {
      const session = body.password
        ? await changePassword(
            req.actor.userId,
            { newPassword: body.password, currentPassword: body.currentPassword, code: body.code },
            contextOf(req),
          )
        : null;
      if (body.data) {
        await withoutActor(async (tx) => {
          await tx.query(
            `UPDATE public.users SET user_metadata = user_metadata || $1 WHERE id = $2`,
            [JSON.stringify(body.data), req.actor.userId],
          );
        });
      }
      if (session) {
        // Every session was just revoked, this device's included. The new one
        // replaces its cookie and access token, so the clinician who changed
        // the password stays signed in here and nowhere else.
        res.once('finish', () => void endAccessElsewhere(req.actor.userId, changedAt));
        return res
          .cookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions)
          .json({ accessToken: session.accessToken, user: session.user });
      }
      return res.json({
        user: { id: req.actor.userId, email: req.actor.email },
      });
    } catch (err) {
      return sendAuthError(res, err);
    }
  });
}

function emailFrom(body: unknown): string | null {
  const parsed = z.object({ email: z.string().email().max(320) }).safeParse(body);
  return parsed.success ? parsed.data.email : null;
}

function tokenFrom(body: unknown): string | null {
  const parsed = z.object({ token: z.string().min(1).max(512) }).safeParse(body);
  return parsed.success ? parsed.data.token : null;
}

function contextOf(request: Request): RequestContext {
  const ua = request.headers['user-agent'];
  return {
    ip: request.ip,
    userAgent: typeof ua === 'string' ? ua.slice(0, 512) : undefined,
  };
}

function sendAuthError(res: Response, err: unknown) {
  if (err instanceof AuthError) {
    // Retry-After whenever the error knows when it lifts, so a refused client
    // can say how long rather than guessing. Duplicated in the body because a
    // browser only sees the header when CORS exposes it (app.ts does), and a
    // client behind a misconfigured deployment should still be able to tell
    // the user something true.
    if (err.retryAfterSeconds !== undefined) {
      res.set('Retry-After', String(err.retryAfterSeconds));
      return res.status(err.status).json({
        error: err.message,
        code: err.code,
        retryAfterSeconds: err.retryAfterSeconds,
      });
    }
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  console.error('[auth] unexpected error', err);
  return res.status(500).json({ error: 'Authentication failed' });
}
