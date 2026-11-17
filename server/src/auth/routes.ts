import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { authenticate, limiter } from '../middleware.js';
import { config, isProduction } from '../config.js';
import { withActor, withoutActor } from '../db.js';
import {
  AuthError,
  completeTwoFactorLogin,
  login,
  logout,
  revokeAllSessions,
  refresh,
  type RequestContext,
  type SessionResult,
} from './service.js';
import {
  changeOwnPassword,
  register,
  requestPasswordReset,
  resendVerification,
  resetPassword,
  verifyEmail,
} from './registration.js';

const REFRESH_COOKIE = 'gptdoc_rt';

/**
 * The refresh token is delivered as an httpOnly cookie rather than in the
 * response body. previous hosted database platform-js kept the session in localStorage, which means any
 * XSS in a 254-component application yields a long-lived credential to a
 * clinical record system. httpOnly removes that path; the short-lived access
 * token is the only thing script can touch.
 */
const REFRESH_COOKIE_BASE = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax' as const,
  path: '/auth',
} as const;

/** Companion flag so /auth/refresh can re-apply a persistent maxAge after rotation. */
const REMEMBER_COOKIE = 'gptdoc_remember';

/** Express cookie maxAge is milliseconds. 30 days. */
const REMEMBER_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function refreshCookieOptions(remember: boolean) {
  return remember
    ? { ...REFRESH_COOKIE_BASE, maxAge: REMEMBER_MAX_AGE_MS }
    : { ...REFRESH_COOKIE_BASE };
}

function rememberCookieOptions(remember: boolean) {
  // Same scope as the refresh cookie; value is only a boolean flag (not a secret).
  return remember
    ? { ...REFRESH_COOKIE_BASE, maxAge: REMEMBER_MAX_AGE_MS }
    : { ...REFRESH_COOKIE_BASE };
}

function wantsRemember(req: Request, bodyRemember?: boolean): boolean {
  if (bodyRemember === true) return true;
  if (bodyRemember === false) return false;
  return req.cookies?.[REMEMBER_COOKIE] === '1';
}

const credentialsSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(1).max(512),
  remember: z.boolean().optional(),
});

const twoFactorLoginSchema = z.object({
  pendingToken: z.string().min(1).max(2048),
  // 6-digit TOTP or a backup code (two-factor.ts's shape).
  code: z.string().min(6).max(64),
  remember: z.boolean().optional(),
});

const updateUserSchema = z.object({
  password: z.string().min(1).max(512).optional(),
  currentPassword: z.string().max(512).optional(),
  // 6-digit TOTP or a backup code, as at /auth/login/verify-2fa.
  code: z.string().max(64).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});

/** Sets the refresh (and remember) cookies for a session just created by sign-in. */
function sendNewSession(res: Response, session: SessionResult, remember: boolean) {
  const response = res.cookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions(remember));
  if (remember) {
    response.cookie(REMEMBER_COOKIE, '1', rememberCookieOptions(true));
  } else {
    response.clearCookie(REMEMBER_COOKIE, rememberCookieOptions(false));
  }
  return response.json({ accessToken: session.accessToken, user: session.user });
}

export const registerSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(8).max(512),
  userMetadata: z.object({
    full_name: z.string().trim().min(2).max(160),
    country: z.enum(['CA', 'GB', 'US']),
    province: z.string().trim().min(2).max(100),
    licensing_college: z.string().trim().min(3).max(240),
    license_number: z.string().trim().min(3).max(100),
    specialty: z.string().trim().min(2).max(160),
    practice_setting: z.enum(['independent_custodian', 'institution_agent']),
    privacy_officer_approval: z.boolean().default(false),
  }).refine(metadata => metadata.practice_setting !== 'institution_agent' || metadata.privacy_officer_approval, {
    message: 'Confirm Privacy Officer approval before recording.',
    path: ['privacy_officer_approval'],
  }),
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
      const remember = parsed.data.remember === true;
      const outcome = await login(parsed.data.email, parsed.data.password, contextOf(req));
      // The password was right, but that is not a session yet: no cookie, no
      // access token. Only /auth/login/verify-2fa can turn this into one, and
      // only with the code that goes with it. The client carries `remember`
      // over to that call.
      if (outcome.requiresTwoFactor) {
        return res.json({ requiresTwoFactor: true, pendingToken: outcome.pendingToken });
      }
      return sendNewSession(res, outcome.session, remember);
    } catch (err) {
      return sendAuthError(res, err);
    }
  });

  // The second half of a 2FA sign-in. Rate-limited per IP like /auth/login
  // itself (its own bucket); completeTwoFactorLogin() separately counts and
  // locks out repeated wrong codes per account.
  app.post('/auth/login/verify-2fa', limiter(config.LOGIN_REQUESTS_PER_MINUTE, 60_000), async (req, res) => {
    const parsed = twoFactorLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'A pending token and code are required' });
    }

    try {
      const session = await completeTwoFactorLogin(parsed.data.pendingToken, parsed.data.code, contextOf(req));
      return sendNewSession(res, session, parsed.data.remember === true);
    } catch (err) {
      return sendAuthError(res, err);
    }
  });

  app.post('/auth/refresh', limiter(config.REFRESH_REQUESTS_PER_MINUTE, 60_000), async (req, res) => {
    const token = req.cookies[REFRESH_COOKIE];
    if (!token) {
      return res.status(401).json({ error: 'Not signed in', code: 'no_refresh_token' });
    }

    try {
      const remember = wantsRemember(req);
      const session = await refresh(token, contextOf(req));
      const cookieOpts = refreshCookieOptions(remember);
      const response = res.cookie(REFRESH_COOKIE, session.refreshToken, cookieOpts);
      if (remember) {
        response.cookie(REMEMBER_COOKIE, '1', rememberCookieOptions(true));
      }
      return response.json({ accessToken: session.accessToken, user: session.user });
    } catch (err) {
      // Only a definitive authentication refusal invalidates the cookie.
      // A database outage must not destroy a valid refresh credential.
      if (err instanceof AuthError && (err.status === 401 || err.status === 403)) {
        res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(false));
        res.clearCookie(REMEMBER_COOKIE, rememberCookieOptions(false));
      }
      return sendAuthError(res, err);
    }
  });

  app.post('/auth/logout', async (req, res) => {
    const token = req.cookies[REFRESH_COOKIE];
    if (token) await logout(token);
    return res
      .clearCookie(REFRESH_COOKIE, refreshCookieOptions(false))
      .clearCookie(REMEMBER_COOKIE, rememberCookieOptions(false))
      .status(204)
      .end();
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
    return res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(false)).clearCookie(REMEMBER_COOKIE, rememberCookieOptions(false)).status(204).end();
  });

  app.get('/auth/me', authenticate, (req, res) => {
    res.json({ user: { id: req.actor.userId, email: req.actor.email } });
  });

  /**
   * Everything the doctor shell needs to decide what it may render.
   *
   * This intentionally lives behind one authenticated endpoint. The previous
   * boot path made four dependent generic-data requests (roles, permissions,
   * membership and practice), so a remote database could leave the entire
   * application on a loading skeleton for tens of seconds. Keeping the read in
   * one actor-bound transaction also gives every part of the shell one
   * consistent authorization snapshot.
   */
  app.get('/auth/access-context', authenticate, async (req, res) => {
    const context = await withActor(req.actor, async (tx) => {
      const result = await tx.query<{
        roles: string[];
        permissions: string[];
        practice_id: string | null;
        practice_country: string | null;
        platform_role: 'doctor' | 'superadmin';
        verification_status: 'pending' | 'verified' | 'rejected' | 'needs_more_information' | 'suspended';
        verification_deadline: Date;
      }>(
        `WITH assigned_roles AS MATERIALIZED (
           SELECT ur.role::text AS role
           FROM public.user_roles ur
           WHERE ur.user_id = $1
         ),
         effective_roles AS (
           SELECT role FROM assigned_roles
           UNION ALL
           SELECT 'physician'
           WHERE NOT EXISTS (SELECT 1 FROM assigned_roles)
         ),
         effective_permissions AS (
           SELECT DISTINCT rp.permission::text AS permission
           FROM public.role_permissions rp
           JOIN effective_roles er ON er.role = rp.role::text
         ),
         preferred_practice AS (
           SELECT pm.practice_id, p.country
           FROM public.practice_members pm
           JOIN public.practices p ON p.id = pm.practice_id
           WHERE pm.user_id = $1
             AND pm.is_active = true
           ORDER BY CASE pm.role
             WHEN 'owner' THEN 0
             WHEN 'admin' THEN 1
             WHEN 'provider' THEN 2
             WHEN 'staff' THEN 3
             ELSE 4
           END,
           pm.joined_at NULLS LAST,
           pm.practice_id
           LIMIT 1
         )
         SELECT
           COALESCE(
             (SELECT array_agg(role ORDER BY role) FROM assigned_roles),
             ARRAY[]::text[]
           ) AS roles,
           COALESCE(
             (SELECT array_agg(permission ORDER BY permission) FROM effective_permissions),
             ARRAY[]::text[]
           ) AS permissions,
           (SELECT practice_id::text FROM preferred_practice) AS practice_id,
           (SELECT country::text FROM preferred_practice) AS practice_country,
           u.platform_role,
           u.professional_verification_status AS verification_status,
           u.professional_verification_deadline AS verification_deadline
         FROM public.users u
         WHERE u.id = $1`,
        [req.actor.userId],
      );

      const row = result.rows[0];
      const roles = row?.roles ?? [];
      const permissions = new Set(row?.permissions ?? []);

      // Preserve the established first-user behaviour: accounts created
      // before explicit role assignment act as the owning physician and can
      // configure their practice. This is resolved on the trusted server,
      // never from a role or claim supplied by the browser.
      if (roles.length === 0) {
        for (const permission of [
          'manage_roles',
          'admin_settings',
          'manage_staff',
          'manage_practice',
          'view_audit_log',
        ]) {
          permissions.add(permission);
        }
      }

      const subResult = await tx.query<{ status: string; plan_key: string }>(
        `SELECT status, plan_key FROM public.gptdoc_subscriptions WHERE user_id = $1`,
        [req.actor.userId],
      );
      const sub = subResult.rows[0];
      const isSuperadmin = row?.platform_role === 'superadmin';
      const hasActiveSubscription = isSuperadmin || Boolean(
        sub
        && sub.status === 'active'
        && (sub.plan_key === 'pro_monthly' || sub.plan_key === 'pro_yearly'),
      );

      return {
        roles,
        permissions: [...permissions].sort(),
        practiceId: row?.practice_id ?? null,
        practiceCountry: row?.practice_country ?? null,
        platformRole: row?.platform_role ?? 'doctor',
        verificationStatus: isSuperadmin ? 'verified' : (row?.verification_status ?? 'pending'),
        verificationDeadline: row?.verification_deadline ?? null,
        hasActiveSubscription,
        subscriptionStatus: sub?.status ?? 'inactive',
        subscriptionPlanKey: sub?.plan_key ?? null,
      };
    });

    return res.json(context);
  });

  app.post('/auth/register', limiter(5, 60 * 60_000), async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
    }

    try {
      const user = await register(
        parsed.data.email,
        parsed.data.password,
        parsed.data.userMetadata,
      );
      // No session is returned: the account is unusable until the address is
      // verified, and returning one here would skip that.
      return res.status(201).json({ user });
    } catch (err) {
      return sendAuthError(res, err);
    }
  });

  app.post('/auth/verify-email', async (req, res) => {
    const token = tokenFrom(req.body);
    if (!token) return res.status(400).json({ error: 'Missing token' });

    try {
      await verifyEmail(token);
      return res.json({ verified: true });
    } catch (err) {
      return sendAuthError(res, err);
    }
  });

  app.post('/auth/resend-verification', limiter(5, 60 * 60_000), async (req, res) => {
    const email = emailFrom(req.body);
    if (email) await resendVerification(email);
    // Always 202: whether the address exists is not disclosed.
    return res.status(202).json({ sent: true });
  });

  app.post('/auth/password-reset', limiter(5, 60 * 60_000), async (req, res) => {
    const email = emailFrom(req.body);
    if (email) await requestPasswordReset(email);
    return res.status(202).json({ sent: true });
  });

  app.post('/auth/password-reset/confirm', async (req, res) => {
    const body = (req.body ?? {}) as { token?: string; password?: string };
    if (!body.token || !body.password) {
      return res.status(400).json({ error: 'Token and password are required' });
    }

    try {
      await resetPassword(body.token, body.password);
      return res.json({ reset: true });
    } catch (err) {
      return sendAuthError(res, err);
    }
  });

  // A password change needs the current password, plus a TOTP or backup code
  // when two-factor is on (changeOwnPassword). The request limiter only bounds
  // how fast one address can make the server hash; changeOwnPassword keeps its
  // own per-clinician count of wrong answers.
  app.patch('/auth/user', authenticate, limiter(config.LOGIN_REQUESTS_PER_MINUTE, 60_000), async (req, res) => {
    const parsed = updateUserSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
    }
    const body = parsed.data;

    try {
      if (body.password) {
        await changeOwnPassword(
          req.actor.userId,
          { newPassword: body.password, currentPassword: body.currentPassword, code: body.code },
          contextOf(req),
        );
      }
      if (body.data) {
        await withoutActor(async (tx) => {
          await tx.query(
            `UPDATE public.users SET user_metadata = user_metadata || $1 WHERE id = $2`,
            [JSON.stringify(body.data), req.actor.userId],
          );
        });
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
