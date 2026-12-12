import { randomBytes, createHash } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import type { Express } from 'express';
import { channels } from '../billing/partners.js';
import { config, isProduction } from '../config.js';
import { createSessionFor } from './service.js';
import { limiter } from '../middleware.js';
import {
  PENDING_2FA_COOKIE,
  pending2faCookieOptions,
  REFRESH_COOKIE,
  refreshCookieOptions,
} from './cookies.js';

const cookie = 'gptdoc_partner_signin';
const scope = { httpOnly: true, secure: isProduction, path: '/auth/partner', sameSite: 'lax' as const };
const random = () => randomBytes(32).toString('base64url');
const session = z.object({
  nonce: z.string(),
  verifier: z.string(),
  state: z.string(),
  partner: z.string(),
  issuer: z.string(),
  clientId: z.string(),
});

export function channelSignIn(app: Express) {
  const key = new TextEncoder().encode(config.JWT_SIGNING_KEY);
  const callback = (config.API_URL ?? 'http://localhost:8080') + '/auth/partner/callback';
  const front = config.APP_URL ?? 'http://localhost:5173';
  const rate = limiter(15, 60000);
  app.get('/auth/partner/start', rate, async (req, res) => {
    const partner = (await channels()).find((p) => p.code === req.query.partner);
    const oidc = partner?.oidc;
    if (!partner || !oidc || !process.env[oidc.secretEnv]) return res.sendStatus(404);
    const nonce = random(),
      verifier = random(),
      state = random();
    const signed = await new SignJWT({
      state,
      verifier,
      nonce,
      partner: partner.code,
      issuer: oidc.issuer,
      clientId: oidc.clientId,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setAudience('partner-login')
      .setExpirationTime('5m')
      .sign(key);
    res.cookie(cookie, signed, { ...scope, maxAge: 300000 });
    const query = new URLSearchParams({
      scope: 'openid',
      client_id: oidc.clientId,
      redirect_uri: callback,
      response_type: 'code',
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    return res.redirect(oidc.authorize + '?' + query.toString());
  });
  app.get('/auth/partner/callback', rate, async (req, res) => {
    const signed = req.cookies[cookie];
    res.clearCookie(cookie, scope);
    try {
      const { payload } = await jwtVerify(signed, key, { algorithms: ['HS256'], audience: 'partner-login' });
      const expected = session.parse(payload);
      const oidc = (await channels()).find((p) => p.code === expected.partner)?.oidc;
      if (
        !oidc ||
        oidc.issuer !== expected.issuer ||
        oidc.clientId !== expected.clientId ||
        req.query.state !== expected.state ||
        typeof req.query.code !== 'string'
      )
        throw Error();
      const secret = process.env[oidc.secretEnv];
      if (!secret) throw Error();
      const exchange = await fetch(oidc.token, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: req.query.code,
          redirect_uri: callback,
          client_id: oidc.clientId,
          client_secret: secret,
          code_verifier: expected.verifier,
        }),
      });
      if (!exchange.ok) throw Error();
      const { id_token } = z.object({ id_token: z.string() }).parse(await exchange.json());
      const verified = await jwtVerify(id_token, createRemoteJWKSet(new URL(oidc.keys)), {
        issuer: oidc.issuer,
        audience: oidc.clientId,
        requiredClaims: ['sub', 'exp', 'iat'],
        algorithms: ['RS256', 'ES256'],
        maxTokenAge: '5m',
      });
      const claims = verified.payload;
      if (
        claims.nonce !== expected.nonce ||
        ((claims.azp !== undefined || Array.isArray(claims.aud)) && claims.azp !== oidc.clientId)
      )
        throw Error();
      const matches = oidc.identities.filter((i) => i.subject === claims.sub);
      if (matches.length !== 1) throw Error();
      const result = await createSessionFor(
        matches[0]!.userId,
        { ip: req.ip, userAgent: req.headers['user-agent'] },
        'partner',
      );
      if (result.requiresTwoFactor) {
        res.cookie(PENDING_2FA_COOKIE, result.pendingToken, pending2faCookieOptions);
        return res.redirect(front + '/auth?mode=verify-2fa');
      }
      res.cookie(REFRESH_COOKIE, result.session.refreshToken, refreshCookieOptions);
      return res.redirect(front + '/app');
    } catch {
      return res.redirect(front + '/auth?partner_error=1');
    }
  });
}
