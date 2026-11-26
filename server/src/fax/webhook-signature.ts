import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signature verification for the inbound fax webhook.
 *
 * Deliberately separate from database/config modules so it can be exercised
 * without a DATABASE_URL or JWT_SIGNING_KEY. The wire contract is:
 *
 *   X-Fax-Timestamp: <unix seconds>
 *   X-Fax-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>
 *
 * The timestamp is inside the signed bytes, so changing it invalidates the
 * signature instead of merely ageing it. A replay older than five minutes is
 * refused before the HMAC work; idempotency by provider message id is what
 * stops a fresh retry from creating a second document.
 */

export const FAX_WEBHOOK_MAX_SKEW_SECONDS = 5 * 60;

export type WebhookVerification =
  | { ok: true }
  | { ok: false; status: number; error: string };

export function signFaxWebhook(secret: string, timestamp: string | number, rawBody: Buffer): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
}

export function verifyFaxWebhook(
  secret: string | undefined,
  timestampHeader: string | undefined,
  signatureHeader: string | undefined,
  rawBody: Buffer,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): WebhookVerification {
  if (!secret) {
    return { ok: false, status: 503, error: 'Fax webhook is not configured.' };
  }
  if (!timestampHeader || !/^\d{1,12}$/.test(timestampHeader)) {
    return { ok: false, status: 401, error: 'Missing or malformed fax webhook timestamp.' };
  }
  const timestamp = Number(timestampHeader);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > FAX_WEBHOOK_MAX_SKEW_SECONDS) {
    return { ok: false, status: 401, error: 'Stale fax webhook timestamp.' };
  }
  if (!signatureHeader) {
    return { ok: false, status: 401, error: 'Missing fax webhook signature.' };
  }

  const hex = signatureHeader.replace(/^sha256=/i, '').trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    return { ok: false, status: 401, error: 'Malformed fax webhook signature.' };
  }
  const expected = createHmac('sha256', secret).update(`${timestampHeader}.`).update(rawBody).digest();
  const provided = Buffer.from(hex, 'hex');
  // Both sides are 32 bytes here (the regex above guarantees it), so the length
  // check cannot be used as an oracle.
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return { ok: false, status: 401, error: 'Invalid fax webhook signature.' };
  }
  return { ok: true };
}
