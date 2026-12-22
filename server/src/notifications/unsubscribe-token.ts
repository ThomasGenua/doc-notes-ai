import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';

/**
 * A one-click unsubscribe link that is signed, expiring, and carries no
 * patient identity.
 *
 * The link in a reminder email is opened by whoever receives the forwarded
 * message, by a mail scanner, and by the patient. It must therefore work
 * without a login — that is the whole point of one click — while still
 * refusing to be guessed, replayed after 30 days, or used to identify the
 * patient from the URL alone.
 *
 * So the URL holds three things: a random token id, an expiry, and an HMAC
 * over both plus the patient and channel. The patient id lives only in
 * notification_unsubscribe_tokens, keyed by the random id. Nothing in the link
 * (or in a mail provider's click log) names a patient.
 *
 * The key is the deployment's existing JWT signing key. A second secret that
 * has to be rotated separately is a second secret that will be forgotten.
 */

export const UNSUBSCRIBE_TOKEN_TTL_MS = 30 * 24 * 60 * 60_000;

export interface UnsubscribeTokenParts {
  tokenId: string;
  expiresAt: number;
  mac: Buffer;
}

export interface UnsubscribeTokenRow {
  patient_id: string;
  channel: string;
  expires_at: Date | string;
}

const TOKEN_PATTERN = /^v1\.([A-Za-z0-9_-]{20,64})\.(\d{13})\.([A-Za-z0-9_-]{43})$/;

function macFor(tokenId: string, expiresAt: number, patientId: string, channel: string): Buffer {
  return createHmac('sha256', config.JWT_SIGNING_KEY)
    .update(`notification-unsubscribe-v1\n${tokenId}\n${expiresAt}\n${patientId}\n${channel}`)
    .digest();
}

export interface IssuedUnsubscribeToken {
  token: string;
  tokenId: string;
  expiresAt: Date;
}

/**
 * Issues a token for one patient and channel. The caller stores tokenId,
 * patientId, channel and expiresAt before the email leaves; a token whose row
 * is missing is refused even if the HMAC is valid.
 */
export function issueUnsubscribeToken(
  patientId: string,
  channel: 'email',
  now = Date.now(),
): IssuedUnsubscribeToken {
  const tokenId = randomBytes(16).toString('base64url');
  const expiresAt = now + UNSUBSCRIBE_TOKEN_TTL_MS;
  const mac = macFor(tokenId, expiresAt, patientId, channel).toString('base64url');
  return {
    token: `v1.${tokenId}.${expiresAt}.${mac}`,
    tokenId,
    expiresAt: new Date(expiresAt),
  };
}

/** Format and expiry only. The row lookup and HMAC check follow in verifyUnsubscribeToken. */
export function parseUnsubscribeToken(token: unknown, now = Date.now()): UnsubscribeTokenParts | null {
  if (typeof token !== 'string') return null;
  const match = TOKEN_PATTERN.exec(token);
  if (!match) return null;
  const tokenId = match[1]!;
  const expiresAt = Number(match[2]);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return null;
  const mac = Buffer.from(match[3]!, 'base64url');
  if (mac.length !== 32 || mac.toString('base64url') !== match[3]) return null;
  return { tokenId, expiresAt, mac };
}

/**
 * Full verification against the stored row: the row must exist (it is passed
 * in), be unexpired, and match the HMAC exactly. A token issued for another
 * patient or channel fails even with a valid-looking signature.
 */
export function verifyUnsubscribeToken(
  parts: UnsubscribeTokenParts,
  row: UnsubscribeTokenRow | null | undefined,
  now = Date.now(),
): row is UnsubscribeTokenRow {
  if (!row || row.channel !== 'email') return false;
  const rowExpiry = new Date(row.expires_at).getTime();
  if (!Number.isSafeInteger(rowExpiry) || rowExpiry !== parts.expiresAt || rowExpiry <= now) return false;
  const expected = macFor(parts.tokenId, parts.expiresAt, row.patient_id, row.channel);
  return expected.length === parts.mac.length && timingSafeEqual(expected, parts.mac);
}

/**
 * The link the patient clicks. The base URL is configuration, never the request
 * host, and it is this server's own: the route is here (unsubscribe.ts). Built
 * on the web app's address, every link in every reminder was a 404.
 */
export function unsubscribeUrl(apiUrl: string, token: string): string {
  return `${apiUrl.replace(/\/$/, '')}/notifications/unsubscribe?token=${encodeURIComponent(token)}`;
}
