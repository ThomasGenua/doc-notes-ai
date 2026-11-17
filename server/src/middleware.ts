import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { ipKeyGenerator, rateLimit, type Options } from 'express-rate-limit';
import { verifyAccessToken } from './auth/tokens.js';
import { accessRefusal, accountAccess, aiAccessRefusal, type AccessLevel } from './billing/access.js';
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
            res.status(403).json({ error: 'This account has been suspended. Please contact the GPTDoc administrator.', code: 'account_inactive' });
            return;
          }

          if (account.platform_role === 'doctor' && account.professional_verification_status === 'suspended') {
            res.status(403).json({
              error: 'This account has been suspended. Please contact the GPTDoc administrator.',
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

/** The address half of a key, with IPv6 collapsed to a /56 as the library's default is. */
const byAddress = (req: Request) => `ip:${ipKeyGenerator(req.ip ?? '')}`;

/**
 * Whose budget a request spends: a signed-in clinician's own, otherwise its
 * address's.
 *
 * Keyed by address alone, every workstation in a clinic — one public IP
 * between them — drew on a single budget, and a busy morning refused every
 * clinician there at once, each seeing a screen with data missing. `actor` is
 * set by `authenticate`, which every per-route limiter on a signed-in route
 * runs after. Sign-in, refresh and public routes have no clinician yet and stay
 * per address, which is what a brute-force limit needs.
 */
const byClinician = (req: Request) => {
  const actor = (req as Request & { actor?: Actor }).actor;
  return actor ? `user:${actor.userId}` : byAddress(req);
};

/**
 * One 429 shape for every limiter, with Retry-After always set.
 *
 * The default handler sends the `message` body and leaves the client to guess
 * when to come back. That guess is what produced issue #36's worst symptom: the
 * browser had no idea it had been refused for a reason it could wait out, so it
 * rendered a page with no data in it and said nothing. A chart missing its
 * allergies with no error on screen is a clinical hazard, not a networking
 * inconvenience.
 *
 * `code` lets the client distinguish this from any other 4xx without matching
 * on prose, and `retryAfterSeconds` duplicates the header in the body because
 * fetch() in a browser cannot read Retry-After on an opaque or CORS-restricted
 * response unless the server exposes it — which is why it is also in
 * Access-Control-Expose-Headers in app.ts.
 */
function refuse(windowMs: number): Options['handler'] {
  return (req, res) => {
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
  };
}

function limit(max: number, windowMs: number, keyGenerator: Options['keyGenerator']) {
  return rateLimit({ max, windowMs, standardHeaders: true, legacyHeaders: false, keyGenerator, handler: refuse(windowMs) });
}

/**
 * Per-route rate limiters. Fastify took these as route config; Express takes
 * middleware, so they are constructed here and applied by the route modules.
 *
 * One behavioural difference worth knowing: under @fastify/rate-limit a route's
 * own config REPLACED the global limit, whereas Express middleware stacks — a
 * request to a route with its own limiter is counted against both that limiter
 * and the global ones in app.ts. Every per-route limit here is far stricter than
 * the global 300/min, so the strict one still binds and the effective ceiling
 * is unchanged; the only real consequence is that failed logins also consume an
 * address's global budget, which is a defensible direction for that to move.
 */
export function limiter(max: number, windowMs: number) {
  return limit(max, windowMs, byClinician);
}

/**
 * Limits for a sign-in-adjacent route that has no clinician yet but does name
 * one: an email, or a single-use token. Issue #36.
 *
 * Keyed by address alone, a clinic's whole connection shared one allowance —
 * five magic links an hour for the building — and colleagues refused each
 * other by succeeding. So the tight limit follows the thing an attacker would
 * actually hammer (one account, one token), and the address only gets a looser
 * ceiling, which is what still bounds spraying across many accounts.
 *
 *   * `perIdentifier` per `identify(req)` per window. With `withAddress`, the
 *     key is address + identifier: right for /auth/login, where an
 *     address-independent key would let anyone on the internet refuse a
 *     clinician's sign-in (login()'s own failure lockout already counts across
 *     addresses). Without it, the identifier alone: right for routes that send
 *     mail, where the thing to protect is the recipient's inbox wherever the
 *     requests come from.
 *   * `perAddress` per address per window, over every identifier.
 *
 * Identifiers are hashed so the in-memory store never holds an email or token.
 * A body with no identifier is counted against its address under the tight
 * limit, so omitting the field cannot buy a fresh budget.
 */
export function identifierLimiters(options: {
  perIdentifier: number;
  perAddress: number;
  windowMs: number;
  identify: (req: Request) => string | null;
  withAddress?: boolean;
}) {
  const { perIdentifier, perAddress, windowMs, identify, withAddress = false } = options;
  const byIdentifier = (req: Request) => {
    const identifier = identify(req);
    if (!identifier) return `anon:${byAddress(req)}`;
    const digest = createHash('sha256').update(identifier).digest('base64url');
    return withAddress ? `id:${byAddress(req)}:${digest}` : `id:${digest}`;
  };
  return [limit(perAddress, windowMs, byAddress), limit(perIdentifier, windowMs, byIdentifier)];
}

/**
 * The global limits, registered before any route — so before `authenticate`,
 * which is why the first verifies the access token itself.
 *
 *   * `max` per clinician for a request carrying a valid access token, `max`
 *     per address for anything else. A token that does not verify is counted
 *     against its address, so a forged one cannot open a fresh budget.
 *   * Under both, ten times `max` per address, so one machine cannot multiply
 *     its budget by signing in as many accounts. At the default that is 3,000
 *     a minute from one address — room for a practice's worth of clinicians.
 */
export function globalLimiters(max: number, windowMs: number) {
  const signedInOrAddress = async (req: Request) => {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      try {
        return `user:${(await verifyAccessToken(header.slice(7))).sub}`;
      } catch {
        // Not a clinician: counted where it came from.
      }
    }
    return byAddress(req);
  };
  return [limit(max * 10, windowMs, byAddress), limit(max, windowMs, signedInOrAddress)];
}

type Handler = (req: Request, res: Response, next: NextFunction) => void;

/** Lets the request through when the account's access is one of `levels`; 402 says why otherwise. */
function requireAccess(levels: (method: string) => readonly AccessLevel[]): Handler {
  return (req, res, next) => {
    void accountAccess(req.actor.userId)
      .then((access) => {
        if (levels(req.method).includes(access.level)) next();
        else res.status(402).json(accessRefusal(access));
      })
      .catch(next);
  };
}

/**
 * Paid clinical features: an active subscription, or a trial with notes left
 * (billing/access.ts). Everything that sends, orders or connects asks this.
 */
export const requirePaidSubscription = requireAccess(() => ['full']);

/** Same rule as requirePaidSubscription — prefer this name on clinical mounts. */
export const requireClinicalAccess = requirePaidSubscription;

/**
 * The chart itself. Reading stays open to an account whose trial or
 * subscription has ended: these are its patients' records. Writing needs
 * access that is current, or a trial still inside its finishing window.
 */
export const requireRecordAccess = requireAccess((method) =>
  method === 'GET' || method === 'HEAD' ? ['full', 'finishing', 'read_only'] : ['full', 'finishing'],
);

/**
 * A model call the operator pays for. Refused unless the account may spend on
 * one, and counted against the allowance when the account is on a trial.
 */
export const requireAiAccess: Handler = (req, res, next) => {
  void aiAccessRefusal(req.actor.userId)
    .then((refusal) => {
      if (refusal) res.status(refusal.status).json(refusal.body);
      else next();
    })
    .catch(next);
};
