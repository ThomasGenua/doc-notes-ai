import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { isProduction } from '../config.js';
import { withoutActor } from '../db.js';
import {
  AuthError,
  createSessionFor,
  login,
  logout,
  refresh,
  type RequestContext,
} from './service.js';
import {
  changePassword,
  consumeToken,
  register,
  requestMagicLink,
  requestPasswordReset,
  resendVerification,
  resetPassword,
  verifyEmail,
} from './registration.js';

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

const registerSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(8).max(512),
  userMetadata: z.record(z.unknown()).optional(),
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

  app.post('/auth/register', {
    config: { rateLimit: { max: 5, timeWindow: '1 hour' } },
    handler: async (request, reply) => {
      const parsed = registerSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
      }

      try {
        const user = await register(
          parsed.data.email,
          parsed.data.password,
          parsed.data.userMetadata ?? {},
        );
        // No session is returned: the account is unusable until the address is
        // verified, and returning one here would skip that.
        return reply.status(201).send({ user });
      } catch (err) {
        return sendAuthError(reply, err);
      }
    },
  });

  app.post('/auth/verify-email', async (request, reply) => {
    const token = tokenFrom(request.body);
    if (!token) return reply.status(400).send({ error: 'Missing token' });

    try {
      await verifyEmail(token);
      return reply.send({ verified: true });
    } catch (err) {
      return sendAuthError(reply, err);
    }
  });

  app.post('/auth/resend-verification', {
    config: { rateLimit: { max: 5, timeWindow: '1 hour' } },
    handler: async (request, reply) => {
      const email = emailFrom(request.body);
      if (email) await resendVerification(email);
      // Always 202: whether the address exists is not disclosed.
      return reply.status(202).send({ sent: true });
    },
  });

  app.post('/auth/password-reset', {
    config: { rateLimit: { max: 5, timeWindow: '1 hour' } },
    handler: async (request, reply) => {
      const email = emailFrom(request.body);
      if (email) await requestPasswordReset(email);
      return reply.status(202).send({ sent: true });
    },
  });

  app.post('/auth/password-reset/confirm', async (request, reply) => {
    const body = (request.body ?? {}) as { token?: string; password?: string };
    if (!body.token || !body.password) {
      return reply.status(400).send({ error: 'Token and password are required' });
    }

    try {
      await resetPassword(body.token, body.password);
      return reply.send({ reset: true });
    } catch (err) {
      return sendAuthError(reply, err);
    }
  });

  app.post('/auth/magic-link', {
    config: { rateLimit: { max: 5, timeWindow: '1 hour' } },
    handler: async (request, reply) => {
      const email = emailFrom(request.body);
      if (email) await requestMagicLink(email);
      return reply.status(202).send({ sent: true });
    },
  });

  app.post('/auth/magic-link/consume', async (request, reply) => {
    const token = tokenFrom(request.body);
    if (!token) return reply.status(400).send({ error: 'Missing token' });

    try {
      const user = await consumeToken(token, 'magic_link');
      const session = await createSessionFor(user.id, contextOf(request));
      return reply
        .setCookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions)
        .send({ accessToken: session.accessToken, user: session.user });
    } catch (err) {
      return sendAuthError(reply, err);
    }
  });

  app.patch('/auth/user', { preHandler: app.authenticate }, async (request, reply) => {
    const body = (request.body ?? {}) as {
      password?: string;
      data?: Record<string, unknown>;
    };

    try {
      if (body.password) {
        await changePassword(request.actor.userId, body.password);
      }
      if (body.data) {
        await withoutActor(async (tx) => {
          await tx.query(
            `UPDATE public.users SET user_metadata = user_metadata || $1 WHERE id = $2`,
            [JSON.stringify(body.data), request.actor.userId],
          );
        });
      }
      return reply.send({
        user: { id: request.actor.userId, email: request.actor.email },
      });
    } catch (err) {
      return sendAuthError(reply, err);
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
