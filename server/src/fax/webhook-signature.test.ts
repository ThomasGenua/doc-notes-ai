import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FAX_WEBHOOK_MAX_SKEW_SECONDS,
  signFaxWebhook,
  verifyFaxWebhook,
} from './webhook-signature.js';

/**
 * The only gate in front of PHI entering the holding queue. Synthetic secret
 * and body only; no provider is called.
 */

const SECRET = 'synthetic-fax-webhook-secret-32-chars';
const BODY = Buffer.from(JSON.stringify({
  event: 'inbound_fax',
  messageId: 'synthetic-msg-1',
  from: '9055550100',
  to: '4165550101',
  pages: 1,
  receivedAt: '2026-11-26T12:00:00.000Z',
  documentUrl: 'https://fax.example.test/doc/1.pdf',
}), 'utf8');
const NOW = 1_765_000_000;

describe('fax webhook signature', () => {
  it('accepts a signature over timestamp and exact bytes', () => {
    const signature = signFaxWebhook(SECRET, NOW, BODY);
    assert.deepEqual(verifyFaxWebhook(SECRET, String(NOW), `sha256=${signature}`, BODY, NOW), { ok: true });
  });

  it('rejects a changed byte, a wrong secret and a missing header', () => {
    const signature = signFaxWebhook(SECRET, NOW, BODY);
    const tampered = Buffer.from(BODY);
    tampered[tampered.length - 1] = 0x20;
    assert.equal(verifyFaxWebhook(SECRET, String(NOW), signature, tampered, NOW).ok, false);
    assert.equal(verifyFaxWebhook('another-synthetic-secret-32-chars!!', String(NOW), signature, BODY, NOW).ok, false);
    assert.equal(verifyFaxWebhook(SECRET, String(NOW), undefined, BODY, NOW).ok, false);
    assert.equal(verifyFaxWebhook(SECRET, undefined, signature, BODY, NOW).ok, false);
  });

  it('rejects a replay outside the five-minute window in either direction', () => {
    const stale = NOW - FAX_WEBHOOK_MAX_SKEW_SECONDS - 1;
    const signature = signFaxWebhook(SECRET, stale, BODY);
    assert.deepEqual(verifyFaxWebhook(SECRET, String(stale), signature, BODY, NOW), {
      ok: false,
      status: 401,
      error: 'Stale fax webhook timestamp.',
    });
    const future = NOW + FAX_WEBHOOK_MAX_SKEW_SECONDS + 1;
    assert.equal(verifyFaxWebhook(SECRET, String(future), signFaxWebhook(SECRET, future, BODY), BODY, NOW).ok, false);
  });

  it('fails closed without a configured secret', () => {
    assert.deepEqual(verifyFaxWebhook(undefined, String(NOW), 'a'.repeat(64), BODY, NOW), {
      ok: false,
      status: 503,
      error: 'Fax webhook is not configured.',
    });
  });
});
