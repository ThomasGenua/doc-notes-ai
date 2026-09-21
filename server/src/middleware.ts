import type { NextFunction, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { verifyAccessToken } from './auth/tokens.js';
import { isPaidSubscriptionStatus } from './billing/plans.js';
import type { Actor } from './db.js';
import { adminPool } from './db.js';

/**
 * Shared HTTP middleware.
 *
 * Deliberately its own module rather than living in app.ts. Every route module
 * needs `authenticate`, and app.ts imports every route module — so exporting it
 * from there makes a cycle: app -> auth/routes -> app. That happens to resolve,
 * because both exports are hoisted function declarations and neither is called
 * during module evaluation, but it is only safe by accident. The first time a
 * route module called `limiter(...)` at its top level instead of inside its
 * registration function, it would read an uninitialised binding and fail at
 * boot with a message pointing nowhere near the cause.
 *
 * This module imports no route module, so there is no cycle to reason about.
 */

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /**
       * Set by `authenticate` before any handler behind it runs, so handlers
       * never null-check it. Routes not behind `authenticate` must not read it —
       * there is no runtime default, and reading it there is a bug the type
       * system cannot see.
       */
      actor: Actor;
    }
  }
}

/**
 * Rejects a request that does not carry a valid access token.
 *
 * Express 5 propagates a rejected promise from a *handler* to the error
 * middleware, but middleware itself is still callback-shaped, so the async work
 * is chained rather than awaited. Every path either calls next() or sends —
 * never both, and never neither.
 */
export function authenticate(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing bearer token' });
    return;
  }

  void verifyAccessToken(header.slice(7))
    .then((claims) => {
      // JWTs are intentionally short-lived, but a suspension must not leave a
      // clinician or administrator with up to fifteen minutes of access. The
      // current account state is checked for every protected request; refresh
      // sessions are revoked separately by the suspension action.
      void adminPool
        .query<{
          is_active: boolean;
          platform_role: 'doctor' | 'superadmin';
          professional_verification_status: 'pending' | 'verified' | 'rejected' | 'needs_more_information' | 'suspended';
          professional_verification_deadline: Date;
        }>(
          `SELECT is_active,platform_role,professional_verification_status,
                  professional_verification_deadline
             FROM public.users WHERE id=$1`,
          [claims.sub],
        )
        .then(({ rows }) => {
          const account = rows[0];
          if (!account?.is_active) {
            res.status(403).json({ error: 'This account has been deactivated', code: 'account_inactive' });
            return;
          }
          if (account.platform_role === 'doctor' && account.professional_verification_status === 'rejected') {
            res.status(403).json({
              error: 'Your medical credentials could not be verified. Please contact the webmaster.',
              code: 'professional_verification_rejected',
            });
            return;
          }
          if (account.platform_role === 'doctor' && account.professional_verification_status === 'suspended') {
            res.status(403).json({
              error: 'This account has been suspended. Please contact support.',
              code: 'professional_verification_suspended',
            });
            return;
          }
          // PENDING verification never blocks a paying doctor. The five-day
          // window is an administrative SLA only; SUSPENDED uses is_active.
          req.actor = { userId: claims.sub, email: claims.email };
          next();
        })
        .catch(next);
    })
    .catch(() => {
      res.status(401).json({ error: 'Invalid or expired token' });
    });
}

/**
 * Per-route rate limiters. Fastify took these as route config; Express takes
 * middleware, so they are constructed here and applied by the route modules.
 *
 * One behavioural difference worth knowing: under @fastify/rate-limit a route's
 * own config REPLACED the global limit, whereas Express middleware stacks — a
 * request to a route with its own limiter is counted against both that limiter
 * and the global one in app.ts. Every per-route limit here is far stricter than
 * the global 300/min, so the strict one still binds and the effective ceiling
 * is unchanged; the only real consequence is that failed logins also consume an
 * IP's global budget, which is a defensible direction for that to move.
 */
export function limiter(max: number, windowMs: number) {
  return rateLimit({
    max,
    windowMs,
    standardHeaders: true,
    legacyHeaders: false,
    /**
     * One 429 shape for every limiter, with Retry-After always set.
     *
     * The default handler sends the `message` body and leaves the client to
     * guess when to come back. That guess is what produced issue #36's worst
     * symptom: the browser had no idea it had been refused for a reason it
     * could wait out, so it rendered a page with no data in it and said
     * nothing. A chart missing its allergies with no error on screen is a
     * clinical hazard, not a networking inconvenience.
     *
     * `code` lets the client distinguish this from any other 4xx without
     * matching on prose, and `retryAfterSeconds` duplicates the header in the
     * body because fetch() in a browser cannot read Retry-After on an opaque
     * or CORS-restricted response unless the server exposes it — which is why
     * it is also in Access-Control-Expose-Headers below.
     */
    handler: (req, res) => {
      const resetAt = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
      const retryAfterSeconds = resetAt
        ? Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000))
        : Math.ceil(windowMs / 1000);

      res
        .status(429)
        .set('Retry-After', String(retryAfterSeconds))
        .json({
          error: 'Too many requests. Please wait a moment and try again.',
          code: 'rate_limited',
          retryAfterSeconds,
        });
    },
  });
}

/** Paid clinical features require an active Stripe-synced subscription. */
export function requirePaidSubscription(req: import('express').Request, res: import('express').Response, next: import('express').NextFunction): void {
  void adminPool
    .query<{ status: string; plan_key: string; platform_role: string }>(
      `SELECT u.platform_role, s.status, s.plan_key
       FROM public.users u
       LEFT JOIN public.gptdoc_subscriptions s ON s.user_id = u.id
       WHERE u.id=$1`,
      [req.actor.userId],
    )
    .then(({ rows }) => {
      const row = rows[0];
      if (row?.platform_role === 'superadmin') {
        next();
        return;
      }
      const paid =
        Boolean(row)
        && isPaidSubscriptionStatus(row?.status)
        && (row?.plan_key === 'pro_monthly' || row?.plan_key === 'pro_yearly');
      if (!paid) {
        res.status(402).json({
          error: 'An active GPTDoc subscription is required.',
          code: 'subscription_required',
        });
        return;
      }
      next();
    })
    .catch(next);
}

/** Same rule as requirePaidSubscription — prefer this name on clinical mounts. */
export const requireClinicalAccess = requirePaidSubscription;
