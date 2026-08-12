import type { NextFunction, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { verifyAccessToken } from './auth/tokens.js';
import type { Actor } from './db.js';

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
      req.actor = { userId: claims.sub, email: claims.email };
      next();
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
    message: { error: 'Rate limit exceeded, try again later' },
  });
}
