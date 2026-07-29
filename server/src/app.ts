import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { config, isProduction } from './config.js';
import { authRoutes } from './auth/routes.js';
import { dataRoutes } from './data/routes.js';
import { storageRoutes } from './storage/routes.js';
import { aiRoutes } from './ai/routes.js';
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

  app.decorateRequest('actor', null);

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

  await app.register(authRoutes);
  await app.register(dataRoutes);
  await app.register(storageRoutes);
  await app.register(aiRoutes);

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, 'unhandled error');
    // Never surface internals: stack traces and driver errors on a PHI system
    // routinely leak schema and, via constraint messages, row contents.
    reply.status(error.statusCode ?? 500).send({
      error: (error.statusCode ?? 500) < 500 ? error.message : 'Internal server error',
    });
  });

  return app;
}
