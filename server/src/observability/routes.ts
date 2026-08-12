import { Router, type Express } from 'express';
import { limiter } from '../middleware.js';

/**
 * Receives client-side errors so they reach somewhere a human can see.
 *
 * The frontend caught runtime errors, unhandled rejections and React render
 * failures into a 100-entry in-memory ring buffer that was wiped on refresh,
 * and called console.error. A physician hitting a crash mid-encounter therefore
 * produced no signal at all outside their own devtools — the team would learn
 * about it from a phone call, if ever.
 *
 * This logs them through pino to stdout, which is where any log shipper already
 * collects the server's own output. Deliberately NOT written to a table: these
 * are unauthenticated, client-controlled strings, and putting them in the
 * database would mean a retention obligation and an audit story for data whose
 * whole purpose is to be read once and acted on.
 *
 * Unauthenticated on purpose. The errors most worth seeing are the ones that
 * happen before or during sign-in — a crash on the auth page produces no
 * session to attach. The trade is that it is a public write endpoint, so it is
 * rate limited hard, bounded in size, and accepts a fixed shape rather than
 * arbitrary JSON.
 */
export function observabilityRoutes(app: Express): void {
  const router = Router();

  router.post(
    '/client-errors',
    // Tighter than anything else on the server. A browser in a crash loop can
    // emit hundreds of these per minute, and this endpoint needs no
    // credentials, so it is the easiest thing here to point a flood at.
    limiter(20, 60_000),
    (request, response) => {
      const body = (request.body ?? {}) as Record<string, unknown>;

      const message = typeof body.message === 'string' ? body.message.slice(0, 500) : '';
      if (!message) {
        return void response.status(400).json({ error: 'message is required' });
      }

      // Re-truncated server-side rather than trusted. The client scrubs and
      // caps before sending (src/lib/errorScrub.ts), but this endpoint is
      // reachable by anything that can make an HTTP request, so the limits have
      // to hold here too.
      request.log.warn(
        {
          clientError: {
            message,
            source: typeof body.source === 'string' ? body.source.slice(0, 32) : 'unknown',
            url: typeof body.url === 'string' ? body.url.slice(0, 200) : undefined,
            stack: typeof body.stack === 'string' ? body.stack.slice(0, 4000) : undefined,
            userAgent: request.headers['user-agent']?.slice(0, 200),
          },
        },
        'client error',
      );

      // 204 rather than a body: nothing the client can do with a response, and
      // the reporting path must never itself become a source of errors.
      return void response.status(204).end();
    },
  );

  app.use(router);
}
