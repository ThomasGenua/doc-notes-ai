import {mailDeliveryRoute} from './notifications/delivery.js';
import { RoutingRefusal } from './ai/us-routing.js';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { pinoHttp } from 'pino-http';
import pino from 'pino';
import { config, isProduction } from './config.js';
import { authRoutes } from './auth/routes.js';
import { oauthRoutes } from './auth/oauth.js';
import { channelSignIn } from './auth/channel-signin.js';
import { channelRoutes } from './billing/partners.js';
import { twoFactorRoutes } from './auth/two-factor.js';
import { dataRoutes } from './data/routes.js';
import { rpcRoutes } from './data/rpc.js';
import { storageRoutes } from './storage/routes.js';
import { usReviewRoutes } from './clinical/us-review-routes.js';
import { aiRoutes } from './ai/routes.js';
import { instructionRoutes } from './instructions/routes.js';
import { scribeRoutes } from './scribe/routes.js';
import { letterRoutes } from './letters/routes.js';
import { patientExportRoutes } from './clinical/patient-export.js';
import { terminologyRoutes } from './terminology/routes.js';
import { aiConsentRoutes } from './ai/consent-routes.js';
import { transcribeRoutes } from './ai/transcribe.js';
import { audioIndexRoutes } from './ai/audio-index.js';
import { visitPacketRoutes } from './clinical/visit-packet-routes.js';
import { preChartBriefRoutes } from './clinical/pre-chart-brief.js';
import { telehealthRoutes } from './clinical/telehealth.js';
import { triageMessageRoutes } from './clinical/triage-message.js';
import { riskCalculatorRoutes } from './clinical/risk-calculator.js';
import { eligibilityRoutes } from './clinical/eligibility.js';
import { reminderRoutes } from './clinical/reminders.js';
import { accountRoutes } from './account/delete.js';
import { directoryListingRoutes } from './account/directoryListing.js';
import { directorySearchRoutes } from './public/directorySearch.js';
import { publicSymptomCheckerRoutes } from './public/symptomChecker.js';
import { cronRoutes } from './cron/routes.js';
import { interopRoutes } from './interop/routes.js';
import { billingRoutes } from './billing/routes.js';
import { clinicMemberRoutes } from './billing/clinic-members.js';
import { stripeWebhookRoute, subscriptionRoutes } from './billing/subscription-routes.js';
import { platformAdminRoutes } from './platform/routes.js';
import { frontDeskRoutes } from './frontdesk/routes.js';
import { coverageGrantRoutes } from './coverage/routes.js';
import { faxRoutes, faxWebhookRoutes } from './fax/routes.js';
import { citationRoutes } from './citations/routes.js';
import {companionRoutes} from './companion/routes.js';
import { formDraftingRoutes } from './forms/routes.js';
import { documentTextRoutes } from './documents/routes.js';
import { taskHandoffRoutes } from './clinical/task-handoffs.js';
import { medicationReconciliationRoutes } from './clinical/medication-reconciliation.js';
import { regimenHistoryRoutes } from './clinical/regimen-history.js';
import { prescriptionRefillRoutes } from './clinical/prescription-refill.js';
import { workspaceRegionRoutes } from './account/workspace-region.js';
import { oscarRoutes } from './oscar/routes.js';
import { healthCanadaDrugRoutes } from './clinical/health-canada-drugs.js';
import { landingAnalyticsRoutes } from './public/landing-analytics.js';
import { guidanceRegisterRoutes } from './public/guidance-register.js';
import { connectedWorkflowRoutes } from './clinical/connected/routes.js';
import { documentationPreferenceRoutes } from './documentation/preferences.js';
import { reminderSettingsRoutes } from './notifications/settings.js';
import { unsubscribeRoutes } from './notifications/unsubscribe.js';
import { observabilityRoutes } from './observability/routes.js';
import { practiceCodingJurisdiction } from './ai/practiceJurisdiction.js';
import { authenticate, globalLimiters } from './middleware.js';
import { adminPool, pool } from './db.js';
import { versionRoutes } from './version.js';

export function buildApp(options: { testOnlyRoutes?: (app: Express) => void } = {}): Express {
  if (options.testOnlyRoutes && config.NODE_ENV !== 'test') {
    throw new Error('Additional test routes require NODE_ENV=test');
  }
  const app = express();

  // Behind a load balancer the client IP arrives in X-Forwarded-For, and the
  // rate limiters key on it. Left off outside production because trusting the
  // header when nothing sets it lets any client spoof its own address and walk
  // straight through the per-IP limits.
  app.set('trust proxy', isProduction ? 1 : false);
  app.disable('x-powered-by');

  // Pinned rather than left to the framework default, because /data depends on
  // the shape. A repeated key is PostgREST's syntax for a range filter
  // (?scheduled_at=gte.X&scheduled_at=lt.Y) and data/routes.ts ANDs every
  // repetition; it needs `string[]` for repeats, which is what the simple
  // parser produces and what Fastify produced before it. The extended parser
  // would additionally interpret bracket syntax as nested objects, which this
  // API has no use for and which would arrive at the filter parser as an object
  // where it expects a string.
  app.set('query parser', 'simple');

  app.use(
    cors({
      origin: config.CORS_ORIGINS,
      credentials: true,
      exposedHeaders: ['Retry-After', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset',
        // The official-form fill route returns a PDF whose blank/output hashes
        // are the only way a client can check the file against the export
        // ledger (forms/routes.ts).
        'X-Form-Blank-Sha256', 'X-Form-Output-Sha256', 'X-Form-Verification'],
    }),
  );
  // Own bounded parser, limiter and logger. Must precede the ordinary request
  // logger/parser so rejected legacy reports and malformed JSON cannot leak.
  observabilityRoutes(app);
  versionRoutes(app);

  app.use(
    pinoHttp({
      level: isProduction ? 'info' : 'debug',
      serializers: {
        err: errorForLog,
      },
      // Request bodies on this API routinely contain PHI. Never let the
      // framework log them, and keep credentials out of the log even in dev.
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers["x-lab-interface-key"]',
          'req.headers.cookie',
          'req.body',
          'req.url',
          'req.originalUrl',
          'req.query',
          'req.params',
          'res.body',
        ],
        remove: true,
      },
    }),
  );

  // Before the JSON parser: the fax provider signs the exact bytes it sent,
  // and the route verifies that HMAC over the raw body.
  faxWebhookRoutes(app);

  // Before the JSON parser: Stripe signs the exact bytes it sent, and the
  // route reads them unparsed (billing/subscription-routes.ts).
  stripeWebhookRoute(app);

  // Global floor: per signed-in clinician, per address for everything else,
  // and a ceiling per address over both (see globalLimiters). Individual routes
  // tighten this considerably; see the per-route limiters in auth/routes.ts.
  //
  // Before the parsers, because a body that does not parse goes straight to the
  // error handler: counted after them, malformed requests were never counted,
  // and reading ten megabytes of each was free to send without limit.
  app.use(...globalLimiters(config.RATE_LIMIT_MAX_PER_MINUTE, 60_000));

  // 10MB matches the previous bodyLimit. Uploads do not pass through here —
  // storage issues presigned S3 URLs and the file goes straight to the bucket —
  // so this bounds JSON payloads only. Compressed bodies are refused (415): no
  // client of this API sends one, and ten kilobytes of gzip inflates to the
  // full ten megabytes.
  mailDeliveryRoute(app);
  app.use(express.json({ limit: '10mb', inflate: false }));
  app.use(express.urlencoded({ extended: false, limit: '10mb', inflate: false }));
  app.use(cookieParser());

  /**
   * Nothing this API returns may be cached by the browser.
   *
   * Two separate problems, found together by the first end-to-end test that
   * added a patient and then looked at the dashboard (issue #18).
   *
   * The visible one: Express sets a weak ETag from the response body, and a
   * `count=exact&head=true` query returns the count in the Content-Range header
   * with an EMPTY BODY. Every such response therefore has the same ETag, so
   * after the first one the browser revalidates, gets 304, and reuses the
   * cached headers — including the old count. The dashboard's "Total Patients"
   * tile froze at whatever it read on the first load: three patients in the
   * database, three in the list, and the tile still showing two. A stat tile
   * that silently stops updating is worse than one that reads zero, because
   * nothing about it looks wrong.
   *
   * The one that matters more: without this, chart data is written to the
   * browser's HTTP cache, which is on disk and outlives the session. That is
   * the same exposure src/lib/phiStorage.ts exists to manage for localStorage —
   * a clinician signs out of a shared workstation and the next person can read
   * the previous patient's data — reached through a channel nobody had looked
   * at. `clearPhiBrowserStorage()` cannot touch it.
   *
   * `no-store` rather than `no-cache`: no-cache still permits storing the
   * response and revalidating, which leaves the PHI on disk.
   *
   * /health and /ready are exempt. They carry nothing, and a probe hitting them
   * every few seconds is the one place a cache directive is pointless noise.
   */
  app.use((req, res, next) => {
    if (req.path !== '/health' && req.path !== '/ready') {
      res.set('Cache-Control', 'no-store');
    }
    next();
  });

  // Liveness: is the process up and able to answer? Deliberately touches
  // nothing external, so a restart policy keyed on this does not cycle the
  // process over a dependency it cannot fix by restarting.
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Readiness: can this instance actually serve a request that needs data?
  //
  // Separate from /health because they answer different questions and a load
  // balancer needs the second one. Verified by stopping Postgres under a
  // running server: the process correctly stayed up and kept answering /health
  // 200 — which on its own would have kept traffic routed to an instance that
  // could not read a chart. Draining on readiness while staying alive on
  // liveness is what lets an instance ride out a database restart instead of
  // being killed and restarted into the same outage.
  //
  // Both pools, because they sign in to the database as different roles.
  // Signing in, and checking the account on every request, use the admin one:
  // with only its password wrong, this said ready while nobody could sign in.
  app.get('/ready', (_req, res) => {
    void Promise.all([pool.query('SELECT 1'), adminPool === pool ? null : adminPool.query('SELECT 1')])
      .then(() => res.json({ status: 'ready' }))
      .catch(() => {
        // Deliberately no detail in the body: this endpoint is reachable
        // without authentication so a probe can call it, and a driver message
        // names hosts and roles.
        res.status(503).json({ status: 'not_ready', reason: 'database unreachable' });
      });
  });

  authRoutes(app);
  oauthRoutes(app);
  channelRoutes(app);
  channelSignIn(app);
  twoFactorRoutes(app);
  dataRoutes(app);
  rpcRoutes(app);
  storageRoutes(app);
  aiConsentRoutes(app);
  aiRoutes(app);
  usReviewRoutes(app);
  instructionRoutes(app);
  scribeRoutes(app);
  letterRoutes(app);
  patientExportRoutes(app);
  terminologyRoutes(app);
  transcribeRoutes(app);
  audioIndexRoutes(app);
  visitPacketRoutes(app);
  preChartBriefRoutes(app);
  formDraftingRoutes(app);
  documentTextRoutes(app);
  taskHandoffRoutes(app);
  medicationReconciliationRoutes(app);
  regimenHistoryRoutes(app);
  prescriptionRefillRoutes(app);
  healthCanadaDrugRoutes(app);
  guidanceRegisterRoutes(app);
  workspaceRegionRoutes(app);
  connectedWorkflowRoutes(app);
  documentationPreferenceRoutes(app);
  reminderSettingsRoutes(app);
  // Unauthenticated by design: the signed token in the link is the credential.
  unsubscribeRoutes(app);
  telehealthRoutes(app);
  triageMessageRoutes(app);
  riskCalculatorRoutes(app);
  eligibilityRoutes(app);
  reminderRoutes(app);
  interopRoutes(app);
  app.use('/billing/ohip', authenticate, async (req, res, next) => {
    if (await practiceCodingJurisdiction(req.actor) !== 'CA') return void res.sendStatus(404);
    next();
  });
  billingRoutes(app);
  subscriptionRoutes(app);
  // A clinic's clinicians, for its owner and admins: who holds a seat, removing
  // one who has left, and handing the clinic over.
  clinicMemberRoutes(app);
  // A clinic's office staff, with a paid seat, on the schedules of the
  // clinicians who allow it. Its own guard covers everything under /front-desk.
  frontDeskRoutes(app);
  // Timed chart coverage: a practice owner grants one account a window on one
  // patient's chart. Its own guard covers /practice/coverage-grants.
  coverageGrantRoutes(app);
  faxRoutes(app);
  accountRoutes(app);
  directoryListingRoutes(app);
  // Unauthenticated: no actor, no consent flow, nothing PHI-shaped. See
  // public/symptomChecker.ts and public/directorySearch.ts for why that is
  // safe here in a way it is not for every other route in this file.
  directorySearchRoutes(app);
  publicSymptomCheckerRoutes(app);
  landingAnalyticsRoutes(app, config.GA4_HOMEPAGE_API_SECRET);
  cronRoutes(app);
  citationRoutes(app);
  companionRoutes(app);
  // The administrator's console. Its guard covers everything under /admin,
  // so it is registered once all the clinical routes are.
  platformAdminRoutes(app);

  // Only the isolated test adapter has a qualified note payload.
  if (config.NODE_ENV !== 'production' && config.OSCAR_TEST_MODE_ENABLED && !config.OSCAR_LIVE_MODE_ENABLED) {
    oscarRoutes(app);
  }

  // Prepared modules can be exercised with the real middleware/error handling
  // without mounting them in the shipped app or adding an activation env flag.
  options.testOnlyRoutes?.(app);

  // Unmatched routes, before the error handler.
  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // MUST be registered after every route: Express runs error middleware in
  // registration order and only considers handlers declared after the one that
  // threw. This is the mirror image of the Fastify ordering hazard it replaces,
  // where the handler had to come BEFORE the routes because each register()
  // captured the parent's handler as it stood at that moment — and, registered
  // afterwards, was dead code that let a failing insert return the raw driver
  // error:
  //   {"statusCode":500,"code":"23505", ... "duplicate key value violates
  //    unique constraint \"profiles_user_id_key\""}
  // leaking table, column and constraint names off a PHI system. Same failure,
  // opposite placement rule, so it is worth stating rather than assuming.
  app.use(handleError);

  return app;
}

/**
 * An error as the request log may hold it.
 *
 * The default serializer copies every enumerable property of an error. A
 * Postgres error's `detail` quotes the offending value — "Key
 * (email)=(dr@clinic.ca) already exists", a check violation's row — and
 * `where`/`internalQuery` carry the statement. The HTTP response is scrubbed
 * elsewhere; this scrubs the log line, which is the copy that persists.
 * `message` and `code` stay: they name the failure without repeating the data.
 *
 * `body` is the request itself. The JSON parser attaches everything it could
 * not parse to its error, so a lab that posted HL7 labelled as JSON had names,
 * birth dates and results written to the log. That one error's message quotes
 * the text around the mistake too, and its stack repeats the message.
 */
export function errorForLog(err: unknown): Record<string, unknown> {
  const out = pino.stdSerializers.err(err as Error) as Record<string, unknown>;
  for (const key of ['detail', 'hint', 'where', 'internalQuery', 'internalPosition', 'body']) {
    delete out[key];
  }
  if ((err as { type?: unknown } | null)?.type === 'entity.parse.failed') {
    out.message = 'The request body is not valid JSON';
    delete out.stack;
  }
  return out;
}

/**
 * The last word on any error a route or middleware passes on.
 *
 * Registered by buildApp after every route; exported so its logging can be
 * tested without a database.
 */
export function handleError(error: unknown, req: Request, res: Response, _next: NextFunction): void {
  // Never surface internals: stack traces and driver errors on a PHI system
  // routinely leak schema and, via constraint messages, row contents.
  //
  // Both `status` and `statusCode` are read because this codebase's own error
  // classes (Forbidden and BadRequest in data/, AuthError in auth/) carry
  // `status`, while http-errors-style middleware carries `statusCode`.
  if (error instanceof RoutingRefusal) { res.status(error.status).json({error: error.message}); return; }
  const err = error as {
    status?: number;
    statusCode?: number;
    message?: string;
    code?: string;
  };
  const status = err.status ?? err.statusCode ?? pgStatus(err.code) ?? 500;

  // Only a 5xx is a failure. A 4xx is the server refusing on purpose — no
  // token, another physician's patient, an RLS policy saying no, a malformed
  // body — and logging every one as an "unhandled error" buried the real
  // failures under the refusals and made an alert on error-level lines
  // useless. Refusals are still logged, with their cause, at info.
  if (status >= 500) req.log?.error({ err: error }, 'unhandled error');
  else req.log?.info({ err: error, status }, 'request refused');

  // A malformed JSON body reaches here from express.json() as a SyntaxError
  // with status 400. Reporting that as an internal error would be a lie and
  // would send a client retrying a request that can never succeed.
  // Driver errors carry the raw constraint text, which is exactly what must
  // not reach a client on a PHI system. When the status came from a Postgres
  // code rather than one of this codebase's own error classes, the message is
  // replaced with a fixed one.
  const message =
    status >= 500
      ? 'Internal server error'
      : err.status || err.statusCode
        ? (err.message ?? 'Bad request')
        : (PG_MESSAGES[err.code ?? ''] ?? 'Bad request');

  if (res.headersSent) return;
  // The code travels with the message, but only for codes this file already
  // classifies — never the driver's raw code for something unmapped, which
  // would leak which constraint or which internal failure was hit. A mapped
  // SQLSTATE says no more than the status already does, and it is the
  // difference between "reload and try again" and telling a clinician
  // whether somebody else moved the record or it was never in that state.
  const code = PG_MESSAGES[err.code ?? ''] !== undefined ? err.code : undefined;
  res.status(status).json(code ? { error: message, code } : { error: message });
}

/**
 * Postgres error codes that describe a rejected request rather than a broken
 * server, mapped to the status the client should actually see.
 *
 * `42501` is the one that matters. With ENFORCE_DATABASE_RLS=true, a write the
 * caller is not entitled to make is refused by the row-level security policy
 * before the application's own scope re-check can run — the database backstop
 * doing its job. Without this mapping the client got a 500, which says "the
 * server is broken" for what is in fact "you are not allowed to do that", and
 * the request was logged as an unhandled error on every authorization refusal.
 * Confirmed against a live server: one physician inserting a row carrying
 * another physician's id produced exactly this code.
 */
function pgStatus(code: string | undefined): number | undefined {
  switch (code) {
    case '42501': // insufficient_privilege — includes an RLS policy refusal
      return 403;
    case '23505': // unique_violation
      return 409;
    case '23P01': // exclusion_violation — used by the appointment conflict trigger
      return 409;
    case '40001': // serialization_failure — note optimistic-concurrency conflict
      return 409;
    case '55000':
      // object_not_in_prerequisite_state — raised by the allowlisted functions
      // when the row is real and the caller is entitled to it, but it is not in
      // a state the action fits: completing a reminder that is already closed,
      // reopening one that was never closed. Without this it reported as a 500,
      // which tells a clinician the server is broken about a decision the
      // server made on purpose.
      return 409;
    case '23503': // foreign_key_violation
      return 409;
    case '23502': // not_null_violation
    case '23514': // check_violation
    case '22P02': // invalid_text_representation, e.g. a malformed uuid
    case '22023':
      // invalid_parameter_value — what the allowlisted database functions raise
      // when they reject an argument (see create_practice). Without this a
      // function validating its own input reported the refusal as a 500.
      return 400;
    default:
      return undefined;
  }
}

/**
 * Fixed replacements for the driver's own text. A unique-violation message
 * names the constraint, and constraint names on this schema name the table and
 * column; a check-violation message can quote the offending value, which on
 * these tables is patient data.
 */
const PG_MESSAGES: Record<string, string> = {
  '42501': 'You are not permitted to perform this action',
  '23505': 'That record already exists',
  '23P01': 'That time overlaps another active appointment',
  '40001': 'That record was changed by someone else — reload and try again',
  '55000': 'That record is no longer in a state where this is allowed — reload and try again',
  '23503': 'That change references a record that does not exist',
  '23502': 'A required field is missing',
  '23514': 'That value is not allowed',
  '22023': 'That value is not allowed',
  '22P02': 'Malformed value in request',
};
