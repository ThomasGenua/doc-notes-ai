import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { SignJWT, jwtVerify } from 'jose';
import { config, isProduction } from '../config.js';
import { withoutActor } from '../db.js';
import { createSessionFor } from './service.js';

/**
 * Replaces GoTrue's Google OAuth. GoTrue handled the whole redirect/exchange
 * dance; this reimplements it directly against Google rather than through
 * Lovable's cloud-auth SDK, which is what the frontend used previously (see
 * src/integrations/lovable/index.ts) — that dependency goes away along with
 * Supabase.
 *
 * Flow: browser is redirected (full page, not fetch) to /auth/google/start,
 * which redirects to Google; Google redirects back to /auth/google/callback,
 * which exchanges the code, upserts the user, sets the refresh cookie, and
 * redirects to the frontend. The frontend's existing getSession() call on
 * mount then exchanges that cookie for an access token via /auth/refresh —
 * no separate OAuth-specific client code needed.
 */
const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';

const REFRESH_COOKIE = 'gptdoc_rt';
const refreshCookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax' as const,
  path: '/auth',
};

/**
 * `state` is a short-lived signed JWT rather than a server-side record. It
 * only needs to (a) prove this callback corresponds to a start() we issued —
 * not an attacker driving the user through their own OAuth session (CSRF) —
 * and (b) carry the post-login redirect target. Both are satisfiable by
 * signature and expiry alone, so there is nothing to look up and nothing to
 * clean up afterward.
 */
async function signState(redirectTo: string): Promise<string> {
  const key = new TextEncoder().encode(config.JWT_SIGNING_KEY);
  return new SignJWT({ redirectTo, nonce: randomUUID() })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(key);
}

async function verifyState(state: string): Promise<{ redirectTo: string }> {
  const key = new TextEncoder().encode(config.JWT_SIGNING_KEY);
  const { payload } = await jwtVerify(state, key, { algorithms: ['HS256'] });
  if (typeof payload.redirectTo !== 'string') throw new Error('Malformed state');
  return { redirectTo: payload.redirectTo };
}

export async function oauthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/auth/google/start', async (request, reply) => {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) return reply.status(503).send({ error: 'Google sign-in is not configured' });

    const redirectTo = normalizeRedirect((request.query as any)?.redirect);
    const state = await signState(redirectTo);

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callbackUrl(),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      access_type: 'online',
      prompt: 'select_account',
    });

    return reply.redirect(`${AUTHORIZE_URL}?${params.toString()}`);
  });

  app.get('/auth/google/callback', async (request, reply) => {
    const query = request.query as { code?: string; state?: string; error?: string };

    if (query.error) {
      return reply.redirect(errorRedirect(query.error));
    }
    if (!query.code || !query.state) {
      return reply.redirect(errorRedirect('missing_code'));
    }

    let redirectTo: string;
    try {
      ({ redirectTo } = await verifyState(query.state));
    } catch {
      return reply.redirect(errorRedirect('invalid_state'));
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) return reply.redirect(errorRedirect('not_configured'));

    try {
      const tokenResp = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: query.code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: callbackUrl(),
          grant_type: 'authorization_code',
        }),
      });

      if (!tokenResp.ok) {
        request.log.error({ status: tokenResp.status }, 'oauth: token exchange failed');
        return reply.redirect(errorRedirect('token_exchange_failed'));
      }

      const { access_token } = (await tokenResp.json()) as { access_token: string };

      const userInfoResp = await fetch(USERINFO_URL, {
        headers: { Authorization: `Bearer ${access_token}` },
      });
      if (!userInfoResp.ok) return reply.redirect(errorRedirect('userinfo_failed'));

      const profile = (await userInfoResp.json()) as {
        email: string;
        email_verified?: boolean;
        name?: string;
        picture?: string;
      };

      if (!profile.email) return reply.redirect(errorRedirect('no_email'));

      const userId = await upsertOAuthUser(profile.email, {
        full_name: profile.name,
        avatar_url: profile.picture,
        oauth_provider: 'google',
      });

      const session = await createSessionFor(userId, {
        ip: request.ip,
        userAgent: request.headers['user-agent'],
      });

      reply.setCookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions);
      return reply.redirect(redirectTo);
    } catch (err) {
      request.log.error({ err }, 'oauth: callback failed');
      return reply.redirect(errorRedirect('unexpected_error'));
    }
  });
}

/**
 * Finds or creates a user for this OAuth identity, matched by email — the
 * same identity key GoTrue used. `encrypted_password` stays NULL for a new
 * account, which is what makes password login correctly refuse it (see
 * verifyPassword() in password.ts: a NULL hash always fails verification, so
 * an OAuth-only account cannot be logged into with a guessed password) while
 * still allowing the account to add a password later via the normal
 * change-password flow if it ever needs one.
 */
async function upsertOAuthUser(
  email: string,
  metadata: Record<string, unknown>,
): Promise<string> {
  return withoutActor(async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.users (id, email, user_metadata, email_confirmed_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (email) DO UPDATE SET
         user_metadata = public.users.user_metadata || EXCLUDED.user_metadata,
         last_sign_in_at = now()
       RETURNING id`,
      [randomUUID(), email, JSON.stringify(metadata)],
    );
    const userId = rows[0]!.id;

    // Same gap as registration.ts's register(): handle_new_user() no longer
    // fires (it's a trigger on auth.users, which OAuth sign-in never touches
    // either), so a first-time OAuth sign-in needs its own profile row too.
    // ON CONFLICT DO NOTHING makes this a no-op on every subsequent sign-in.
    await tx.query(
      `INSERT INTO public.profiles (user_id, full_name) VALUES ($1, $2)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId, (metadata as { full_name?: string }).full_name ?? null],
    );

    return userId;
  });
}

function callbackUrl(): string {
  return `${process.env.API_URL ?? 'http://localhost:8080'}/auth/google/callback`;
}

/** Only same-origin app paths are honoured — an open redirect otherwise. */
function normalizeRedirect(raw: unknown): string {
  const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
  if (typeof raw !== 'string' || !raw.startsWith('/')) return appUrl;
  return `${appUrl}${raw}`;
}

function errorRedirect(code: string): string {
  const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
  return `${appUrl}/auth?error=${encodeURIComponent(code)}`;
}
