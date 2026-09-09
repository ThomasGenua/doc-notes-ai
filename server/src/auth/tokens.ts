import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify, type JWTPayload } from 'jose';
import { config } from '../config.js';
import type { Actor } from '../db.js';

const signingKey = new TextEncoder().encode(config.JWT_SIGNING_KEY);
const ISSUER = 'gptdoc-api';
const AUDIENCE = 'gptdoc-app';
/**
 * A different audience, not a flag on the same token shape.
 *
 * `jwtVerify`'s `audience` check is enforced by the `jose` library itself, not
 * by application code remembering to look at a claim — so a pending-2FA token
 * is refused by `verifyAccessToken` (and therefore by `authenticate`) by
 * construction, the same way an access token is refused here. Two disjoint
 * token spaces rather than one token with a "still needs 2FA" bit that every
 * protected route would have to remember to check.
 */
const PENDING_2FA_AUDIENCE = 'gptdoc-2fa-pending';

export interface AccessTokenClaims extends JWTPayload {
  sub: string;
  email: string;
  /**
   * Mirrors the claim PostgREST expected, so the same token shape can drive
   * `auth.uid()` if the database is ever put back in front of the client.
   */
  role: 'authenticated';
}

export async function issueAccessToken(actor: Actor): Promise<string> {
  return new SignJWT({ email: actor.email, role: 'authenticated' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(actor.userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${config.ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(signingKey);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenClaims> {
  const { payload } = await jwtVerify(token, signingKey, {
    issuer: ISSUER,
    audience: AUDIENCE,
    algorithms: ['HS256'],
  });

  if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') {
    throw new Error('Access token is missing required claims');
  }

  return payload as AccessTokenClaims;
}

/**
 * Issued once a password has been verified for an account with 2FA enabled,
 * and good for nothing else: it identifies the account and asserts "the
 * password was correct", and nothing more. A route behind `authenticate`
 * cannot be reached with it — the audience does not match — so it cannot
 * stand in for a session no matter what a client does with it.
 *
 * Five minutes: long enough to read a authenticator app, short enough that a
 * pending token left in a browser tab is not a standing credential.
 */
export async function issuePending2FAToken(actor: Actor): Promise<string> {
  return new SignJWT({ email: actor.email })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(actor.userId)
    .setIssuer(ISSUER)
    .setAudience(PENDING_2FA_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(signingKey);
}

export async function verifyPending2FAToken(token: string): Promise<{ userId: string; email: string }> {
  const { payload } = await jwtVerify(token, signingKey, {
    issuer: ISSUER,
    audience: PENDING_2FA_AUDIENCE,
    algorithms: ['HS256'],
  });

  if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') {
    throw new Error('Pending 2FA token is missing required claims');
  }

  return { userId: payload.sub, email: payload.email };
}

/**
 * Refresh tokens are opaque random strings, not JWTs. There is nothing to
 * encode in them — every property that matters (validity, expiry, revocation,
 * which family it belongs to) is server state, and making them self-describing
 * would only mean a stolen one could not be revoked.
 */
export function generateRefreshToken(): string {
  return randomBytes(48).toString('base64url');
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Constant-time comparison for anywhere a caller-supplied digest is checked
 * against a stored one outside of a SQL equality lookup.
 */
export function digestsMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function refreshTokenExpiry(): Date {
  return new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
}

export function oneTimeTokenExpiry(minutes: number): Date {
  return new Date(Date.now() + minutes * 60_000);
}

/**
 * One-time tokens are emailed, so they are generated and hashed the same way as
 * refresh tokens: the plaintext exists only in the message, and the database
 * holds a digest that is useless if read.
 */
export function generateOneTimeToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: createHash('sha256').update(token).digest('hex') };
}
