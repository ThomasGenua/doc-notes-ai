import Fastify, { type FastifyError, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import { config, isProduction } from './config.js';
import { authRoutes } from './auth/routes.js';
import { oauthRoutes } from './auth/oauth.js';
import { twoFactorRoutes } from './auth/two-factor.js';
import { dataRoutes } from './data/routes.js';
import { storageRoutes } from './storage/routes.js';
import { aiRoutes } from './ai/routes.js';
import { preChartBriefRoutes } from './clinical/pre-chart-brief.js';
import { triageMessageRoutes } from './clinical/triage-message.js';
import { riskCalculatorRoutes } from './clinical/risk-calculator.js';
import { eligibilityRoutes } from './clinical/eligibility.js';
import { reminderRoutes } from './clinical/reminders.js';
import { accountRoutes } from './account/delete.js';
import { cronRoutes } from './cron/routes.js';
import { realtimeRoutes } from './realtime/routes.js';
import { verifyAccessToken } from './auth/tokens.js';
import type { Actor } from './db.js';

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor;
  }
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export async function buildApp() {
  const app = Fastify({
    logger: {
      level: isProduction ? 'info' : 'debug',
      // Request bodies on this API routinely contain PHI. Never let the
      // framework log them, and keep credentials out of the log even in dev.
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'req.body'],
        remove: true,
      },
    },
    trustProxy: isProduction,
    bodyLimit: 10 * 1024 * 1024,
  });

  await app.register(cors, {
    origin: config.CORS_ORIGINS,
    credentials: true,
  });

  await app.register(cookie);
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  await app.register(websocket);

  // `actor` is always set by the `authenticate` preHandler before any route
  // handler reads it, so the field itself stays non-nullable (Actor, not
  // Actor | null) — callers never need to null-check it. The runtime default
  // registered here has to be `null` regardless (Fastify decorates every
  // request with this value before a hook runs), hence the cast: it is a
  // statement about what Fastify needs at registration time, not about what
  // the type actually allows once a request is in flight.
  app.decorateRequest('actor', null as unknown as Actor);

  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      return reply.status(401).send({ error: 'Missing bearer token' });
    }

    try {
      const claims = await verifyAccessToken(header.slice(7));
      request.actor = { userId: claims.sub, email: claims.email };
    } catch {
      return reply.status(401).send({ error: 'Invalid or expired token' });
    }
  });

  app.get('/health', async () => ({ status: 'ok' }));

  // MUST be registered before the route plugins below, not after. Each
  // app.register() creates an encapsulated child context that inherits the
  // parent's error handler as it stands AT THAT MOMENT; setting the handler
  // afterwards leaves every already-registered route on Fastify's default
  // one. That is not a style point — with this call placed after the
  // registrations, the whole block below was dead code, and a failing insert
  // returned the raw driver error to the client:
  //   {"statusCode":500,"code":"23505","error":"Internal Server Error",
  //    "message":"duplicate key value violates unique constraint
  //               \"profiles_user_id_key\""}
  // leaking table, column and constraint names off a PHI system. Verified by
  // hitting a live server before and after moving this call.
  app.setErrorHandler((error: FastifyError, request, reply) => {
    request.log.error({ err: error }, 'unhandled error');
    // Never surface internals: stack traces and driver errors on a PHI system
    // routinely leak schema and, via constraint messages, row contents.
    //
    // Both `statusCode` and `status` are read because this codebase's own
    // error classes (Forbidden and BadRequest in data/, AuthError in auth/)
    // carry `status`, while Fastify's built-in errors carry `statusCode`.
    // Fastify's default handler happens to accept either, so while this
    // handler was unreachable the distinction never showed; reading only
    // `statusCode` here turned every 400 and 403 into a 500 the moment it
    // started running.
    const status = error.statusCode ?? (error as { status?: number }).status ?? 500;
    reply.status(status).send({
      error: status < 500 ? error.message : 'Internal server error',
    });
  });

  await app.register(authRoutes);
  await app.register(oauthRoutes);
  await app.register(twoFactorRoutes);
  await app.register(dataRoutes);
  await app.register(storageRoutes);
  await app.register(aiRoutes);
  await app.register(preChartBriefRoutes);
  await app.register(triageMessageRoutes);
  await app.register(riskCalculatorRoutes);
  await app.register(eligibilityRoutes);
  await app.register(reminderRoutes);
  await app.register(accountRoutes);
  await app.register(cronRoutes);
  await app.register(realtimeRoutes);

  return app;
}
