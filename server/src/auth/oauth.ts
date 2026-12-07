import { signInCountryHint } from '../account/workspace-region.js';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Express } from 'express';
import { SignJWT, jwtVerify } from 'jose';
import { config, isProduction } from '../config.js';
import { withoutActor } from '../db.js';
import { createSessionFor } from './service.js';
import { PENDING_2FA_COOKIE, pending2faCookieOptions } from './cookies.js';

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
 * Binds the OAuth flow to the browser that started it.
 *
 * A signed, unexpired `state` JWT alone proves the server issued *some*
 * value to *someone* at some point — it does not prove the browser
 * presenting it at the callback is the one that requested it. `/auth/google/start`
 * takes no credentials, so anyone can call it themselves, get a validly
 * signed `state` back, and hand the resulting callback URL (their own
 * `code`+`state`) to a victim — whose browser would then complete the
 * exchange and receive a session tied to the attacker's Google identity.
 * Classic OAuth login CSRF.
 *
 * The fix is the same one signed cookies exist for generally: a value only
 * the legitimate browser has. This one is generated at start(), embedded in
 * the signed `state`, and also set as a short-lived, path-scoped cookie. The
 * callback only proceeds if both are present and match — a URL replayed by a
 * different browser carries the JWT but not the cookie that goes with it.
 */
const OAUTH_CSRF_COOKIE = 'gptdoc_oauth_csrf';
const oauthCsrfCookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax' as const,
  path: '/auth/google',
  maxAge: 10 * 60_000, // matches signState's 10-minute state expiry
};

async function signState(redirectTo: string, csrf: string): Promise<string> {
  const key = new TextEncoder().encode(config.JWT_SIGNING_KEY);
  return new SignJWT({ redirectTo, csrf })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(key);
}

async function verifyState(state: string): Promise<{ redirectTo: string; csrf: string }> {
  const key = new TextEncoder().encode(config.JWT_SIGNING_KEY);
  const { payload } = await jwtVerify(state, key, { algorithms: ['HS256'] });
  if (typeof payload.redirectTo !== 'string' || typeof payload.csrf !== 'string') {
    throw new Error('Malformed state');
  }
  return { redirectTo: payload.redirectTo, csrf: payload.csrf };
}

function csrfMatches(cookieValue: string, stateValue: string): boolean {
  const a = Buffer.from(cookieValue);
  const b = Buffer.from(stateValue);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Whether this deployment can complete a Google sign-in at all. */
export function googleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function oauthRoutes(app: Express): void {
  // Which sign-in buttons the page should offer. Without it the Google button
  // was always shown, and on a server with no Google client configured a click
  // landed the clinician on a bare JSON 503. Public, and says nothing about
  // any account.
  app.get('/auth/providers', (req, res) => {
    const country = signInCountryHint(req);
    res.set('Cache-Control', 'private, no-store').json({ google: googleConfigured(), ...(country ? { signInCountry: country } : {}) });
  });

  app.get('/auth/google/start', async (req, res) => {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    // A full-page navigation, so an error has to be a page: back to sign-in
    // with a code it knows how to explain, not a JSON body in the address bar.
    if (!clientId) return res.redirect(errorRedirect('not_configured'));

    const redirectTo = normalizeRedirect((req.query)?.redirect);
    const csrf = randomBytes(32).toString('base64url');
    const state = await signState(redirectTo, csrf);

    res.cookie(OAUTH_CSRF_COOKIE, csrf, oauthCsrfCookieOptions);

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callbackUrl(),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      access_type: 'online',
      prompt: 'select_account',
    });

    return res.redirect(`${AUTHORIZE_URL}?${params.toString()}`);
  });

  app.get('/auth/google/callback', async (req, res) => {
    const query = req.query as { code?: string; state?: string; error?: string };

    // Single-use regardless of outcome: cleared before any branch below,
    // rather than only on success, so a failed or abandoned attempt cannot
    // leave a valid CSRF cookie sitting around for a later callback to reuse.
    const cookieCsrf = req.cookies[OAUTH_CSRF_COOKIE] as string | undefined;
    res.clearCookie(OAUTH_CSRF_COOKIE, oauthCsrfCookieOptions);

    if (query.error) {
      return res.redirect(errorRedirect(query.error));
    }
    if (!query.code || !query.state) {
      return res.redirect(errorRedirect('missing_code'));
    }

    let redirectTo: string;
    let csrf: string;
    try {
      ({ redirectTo, csrf } = await verifyState(query.state));
    } catch {
      return res.redirect(errorRedirect('invalid_state'));
    }

    // The check this whole mechanism exists for: a `state` JWT with a valid
    // signature only proves the server issued it to someone at some point.
    // Requiring it to match the cookie set in the same response as this
    // JWT proves the browser presenting it now is the one that started this
    // specific flow — which a URL handed to a different browser cannot satisfy.
    if (!cookieCsrf || !csrfMatches(cookieCsrf, csrf)) {
      return res.redirect(errorRedirect('invalid_state'));
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) return res.redirect(errorRedirect('not_configured'));

    try {
      const tokenResp = await fetch(TOKEN_URL, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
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
        req.log.error({ status: tokenResp.status }, 'oauth: token exchange failed');
        return res.redirect(errorRedirect('token_exchange_failed'));
      }

      const { access_token } = (await tokenResp.json()) as { access_token: string };

      const userInfoResp = await fetch(USERINFO_URL, {
        signal: AbortSignal.timeout(15_000),
        headers: { Authorization: `Bearer ${access_token}` },
      });
      if (!userInfoResp.ok) return res.redirect(errorRedirect('userinfo_failed'));

      const profile = (await userInfoResp.json()) as {
        email: string;
        email_verified?: boolean;
        name?: string;
        picture?: string;
      };

      if (!profile.email) return res.redirect(errorRedirect('no_email'));

      // The whole of upsertOAuthUser's identity model is "this address is
      // you". `email_verified` is the only thing in the response that says
      // Google agrees, and it was being destructured and then ignored.
      //
      // Without it, an address Google has not verified is enough to adopt an
      // existing account by ON CONFLICT (email) — a confirmed clinician's
      // account, with their charts on it — because the upsert matches on the
      // email alone and does not care where the claim came from. Requiring
      // `true` rather than merely not-false is deliberate: Google documents
      // this field as always present for the `email` scope, so an absent one
      // means the response is not what we think it is, and guessing in the
      // permissive direction here costs a patient record.
      if (profile.email_verified !== true) {
        req.log.warn({ verified: profile.email_verified }, 'oauth: unverified email refused');
        return res.redirect(errorRedirect('email_unverified'));
      }

      const userId = await upsertOAuthUser(profile.email, {
        full_name: profile.name,
        avatar_url: profile.picture,
        oauth_provider: 'google',
      });

      const outcome = await createSessionFor(userId, {
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      });

      // A Google account proves an identity, not two factors. An account with
      // TOTP enrolled owes its code here exactly as it does at /auth/login —
      // otherwise enrolling in 2FA would lock the password door and leave this
      // one open, which is worse than not offering 2FA at all.
      //
      // The pending token travels as a cookie rather than in the redirect URL;
      // see cookies.ts for why. The frontend never reads it — it lands on the
      // 2FA screen, posts the code, and the server pairs the two up.
      if (outcome.requiresTwoFactor) {
        res.cookie(PENDING_2FA_COOKIE, outcome.pendingToken, pending2faCookieOptions);
        return res.redirect(twoFactorRedirect());
      }

      res.cookie(REFRESH_COOKIE, outcome.session.refreshToken, refreshCookieOptions);
      return res.redirect(redirectTo);
    } catch (err) {
      req.log.error({ err }, 'oauth: callback failed');
      return res.redirect(errorRedirect('unexpected_error'));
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
 *
 * ON CONFLICT adopts an existing account with this address, which is the
 * point — one clinician, one account, whichever door they came through. It is
 * safe only because the caller has checked `email_verified` first; matching on
 * an address nobody verified would make this an account-takeover primitive
 * rather than account linking. A previously-unconfirmed account being adopted
 * has its password cleared by createSessionFor(); see the note there.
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
  return `${config.API_URL ?? 'http://localhost:8080'}/auth/google/callback`;
}

/** Only same-origin app paths are honoured — an open redirect otherwise. */
function normalizeRedirect(raw: unknown): string {
  const appUrl = config.APP_URL ?? 'http://localhost:5173';
  if (typeof raw !== 'string' || !raw.startsWith('/')) return appUrl;
  return `${appUrl}${raw}`;
}

function errorRedirect(code: string): string {
  const appUrl = config.APP_URL ?? 'http://localhost:5173';
  return `${appUrl}/auth?error=${encodeURIComponent(code)}`;
}

/**
 * Where the browser lands when the account owes a second factor. The pending
 * token is not in this URL — it is in the cookie set alongside the redirect.
 */
function twoFactorRedirect(): string {
  const appUrl = config.APP_URL ?? 'http://localhost:5173';
  return `${appUrl}/auth?mode=verify-2fa`;
}
