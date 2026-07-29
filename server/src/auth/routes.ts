import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { isProduction } from '../config.js';
import { AuthError, login, logout, refresh, type RequestContext } from './service.js';

const REFRESH_COOKIE = 'gptdoc_rt';

/**
 * The refresh token is delivered as an httpOnly cookie rather than in the
 * response body. Supabase-js kept the session in localStorage, which means any
 * XSS in a 254-component application yields a long-lived credential to a
 * clinical record system. httpOnly removes that path; the short-lived access
 * token is the only thing script can touch.
 */
const refreshCookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax' as const,
  path: '/auth',
};

const credentialsSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(1).max(512),
});

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/auth/login', {
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
    handler: async (request, reply) => {
      const parsed = credentialsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: 'Email and password are required' });
      }

      try {
        const session = await login(parsed.data.email, parsed.data.password, contextOf(request));
        return reply
          .setCookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions)
          .send({ accessToken: session.accessToken, user: session.user });
      } catch (err) {
        return sendAuthError(reply, err);
      }
    },
  });

  app.post('/auth/refresh', {
    config: { rateLimit: { max: 60, timeWindow: '15 minutes' } },
    handler: async (request, reply) => {
      const token = request.cookies[REFRESH_COOKIE];
      if (!token) {
        return reply.status(401).send({ error: 'Not signed in', code: 'no_refresh_token' });
      }

      try {
        const session = await refresh(token, contextOf(request));
        return reply
          .setCookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions)
          .send({ accessToken: session.accessToken, user: session.user });
      } catch (err) {
        // Clear the cookie on any refresh failure. Leaving a dead token in the
        // browser makes the client retry forever against a revoked family.
        reply.clearCookie(REFRESH_COOKIE, refreshCookieOptions);
        return sendAuthError(reply, err);
      }
    },
  });

  app.post('/auth/logout', async (request, reply) => {
    const token = request.cookies[REFRESH_COOKIE];
    if (token) await logout(token);
    return reply.clearCookie(REFRESH_COOKIE, refreshCookieOptions).status(204).send();
  });

  app.get('/auth/me', { preHandler: app.authenticate }, async (request) => ({
    user: { id: request.actor.userId, email: request.actor.email },
  }));
}

function contextOf(request: { ip?: string; headers: Record<string, unknown> }): RequestContext {
  const ua = request.headers['user-agent'];
  return {
    ip: request.ip,
    userAgent: typeof ua === 'string' ? ua.slice(0, 512) : undefined,
  };
}

function sendAuthError(reply: { status: (n: number) => { send: (b: unknown) => unknown } }, err: unknown) {
  if (err instanceof AuthError) {
    return reply.status(err.status).send({ error: err.message, code: err.code });
  }
  console.error('[auth] unexpected error', err);
  return reply.status(500).send({ error: 'Authentication failed' });
}
