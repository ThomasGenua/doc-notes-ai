import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

/**
 * The unsubscribe link is a credential, so its properties are tested like one:
 * it expires, it is bound to the patient and channel it was issued for, and the
 * URL does not name the patient.
 */

describe('unsubscribe tokens', () => {
  let tokens: typeof import('./unsubscribe-token.js');
  const patientId = '11111111-1111-4111-8111-111111111111';
  const otherPatient = '22222222-2222-4222-8222-222222222222';

  before(async () => {
    process.env.DATABASE_URL ??= 'postgres://user:pw@localhost:5432/db';
    process.env.JWT_SIGNING_KEY ??= 'a-signing-key-that-is-at-least-32-bytes-long';
    tokens = await import('./unsubscribe-token.js');
  });

  it('round-trips a token for the patient and channel it was issued for', () => {
    const issued = tokens.issueUnsubscribeToken(patientId, 'email');
    const parts = tokens.parseUnsubscribeToken(issued.token);
    assert.ok(parts);
    assert.equal(parts.tokenId, issued.tokenId);

    const row = { patient_id: patientId, channel: 'email', expires_at: issued.expiresAt };
    assert.equal(tokens.verifyUnsubscribeToken(parts, row), true);
  });

  it('does not put the patient id in the link', () => {
    const issued = tokens.issueUnsubscribeToken(patientId, 'email');
    const url = tokens.unsubscribeUrl('https://clinic.example.test', issued.token);
    assert.doesNotMatch(url, new RegExp(patientId));
    assert.doesNotMatch(issued.token, new RegExp(patientId));
  });

  it('rejects an expired token before any lookup', () => {
    const now = Date.now();
    const issued = tokens.issueUnsubscribeToken(patientId, 'email', now - tokens.UNSUBSCRIBE_TOKEN_TTL_MS - 1_000);
    assert.equal(tokens.parseUnsubscribeToken(issued.token, now), null);

    const parts = tokens.parseUnsubscribeToken(issued.token, issued.expiresAt.getTime() - 1);
    assert.ok(parts, 'the token was valid while it was still inside its 30 days');
    assert.equal(
      tokens.verifyUnsubscribeToken(parts, {
        patient_id: patientId,
        channel: 'email',
        expires_at: issued.expiresAt,
      }, now),
      false,
    );
  });

  it('rejects a tampered signature', () => {
    const issued = tokens.issueUnsubscribeToken(patientId, 'email');
    const parts = tokens.parseUnsubscribeToken(issued.token);
    assert.ok(parts);
    // Flip a character in the MIDDLE of the MAC. The final base64url character
    // of a 32-byte MAC carries only two significant bits, so changing it can
    // decode to the very same bytes: the tampering proves nothing, and the case
    // passed or failed depending on which character happened to be last.
    const [prefix, tokenId, expires, mac] = issued.token.split('.');
    assert.ok(mac, 'the issued token has four segments');
    const at = Math.floor(mac.length / 2);
    const replacement = mac[at] === 'A' ? 'B' : 'A';
    const tamperedMac = mac.slice(0, at) + replacement + mac.slice(at + 1);
    const tampered = tokens.parseUnsubscribeToken([prefix, tokenId, expires, tamperedMac].join('.'));
    assert.ok(tampered);
    assert.equal(
      tokens.verifyUnsubscribeToken(tampered, {
        patient_id: patientId,
        channel: 'email',
        expires_at: issued.expiresAt,
      }),
      false,
    );
  });

  it('rejects a token presented for another patient or channel', () => {
    const issued = tokens.issueUnsubscribeToken(patientId, 'email');
    const parts = tokens.parseUnsubscribeToken(issued.token);
    assert.ok(parts);
    assert.equal(
      tokens.verifyUnsubscribeToken(parts, {
        patient_id: otherPatient,
        channel: 'email',
        expires_at: issued.expiresAt,
      }),
      false,
    );
    assert.equal(
      tokens.verifyUnsubscribeToken(parts, {
        patient_id: patientId,
        channel: 'sms',
        expires_at: issued.expiresAt,
      }),
      false,
    );
  });

  it('rejects an unknown token id even with a well-formed signature', () => {
    const issued = tokens.issueUnsubscribeToken(patientId, 'email');
    const parts = tokens.parseUnsubscribeToken(issued.token);
    assert.ok(parts);
    assert.equal(tokens.verifyUnsubscribeToken(parts, null), false);
  });
});
