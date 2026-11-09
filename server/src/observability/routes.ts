import express, { Router, type Express, type ErrorRequestHandler } from 'express';
import pino, { type Logger } from 'pino';
import { z } from 'zod';
import { limiter } from '../middleware.js';

// Separate frontend/API builds validate the wire contract at both boundaries.
// Never accept messages, stacks, URLs, context or arbitrary tags.
const reportSchema = z.strictObject({
  schemaVersion: z.literal(1),
  code: z.enum(['runtime_error', 'unhandled_rejection', 'render_error', 'manual_error', 'retry_failed']),
  buildRevision: z.string().length(40).regex(/^[a-f0-9]{40}$/).nullable(),
});

/** Mount BEFORE the general request logger and body parsers (after CORS).
 * A truncated/scrubbed message is still patient text. Even rejecting it is not
 * enough if a parser error or request headers reach the ordinary logger.
 * This router terminates every request within its mount; it never logs requests
 * or parser errors, and sends only validated fields to an independent logger.
 */
export function observabilityRoutes(app: Express, logger: Pick<Logger, 'warn'> = pino({ base: null })): void {
  const router = Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.post('/', limiter(20, 60_000), express.json({ limit: '1kb', inflate: false }), (req, res) => {
    const parsed = reportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_diagnostic_report' });
      return;
    }
    // Reconstruct rather than spreading input. This logger has no request
    // bindings, headers, IP address, cookies or caller-controlled request ID.
    const { code, buildRevision } = parsed.data;
    logger.warn({ clientError: { schemaVersion: 1, code, buildRevision } }, 'client error');
    res.status(204).end();
  });
  router.use((_req, res) => { res.set('Allow', 'POST').status(405).json({ error: 'method_not_allowed' }); });
  const refuse: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    // body-parser's SyntaxError can contain the entire body. Do not inspect,
    // return or log its message, stack, body, type or validation issue details.
    const status = (error as { status?: number } | null)?.status;
    const responseStatus = status === 400 || status === 413 || status === 415 ? status : 503;
    if (!res.headersSent) res.status(responseStatus).json({ error: 'diagnostic_report_rejected' });
  };
  router.use(refuse);
  app.use('/client-errors', router);
}
