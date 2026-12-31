import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

const HAS_KEY = Boolean(process.env.OSCAR_CREDENTIAL_ENCRYPTION_KEY);
type Selection = typeof import('./appointment-selection.js');

describe('OSCAR appointment selections', { skip: !HAS_KEY }, () => {
  // The module reads the configuration as it loads, so it is loaded only when
  // this suite runs; a static import fails the file wherever the key is unset.
  let createAppointmentSelection: Selection['createAppointmentSelection'];
  let readAppointmentSelection: Selection['readAppointmentSelection'];
  before(async () => {
    ({ createAppointmentSelection, readAppointmentSelection } = await import('./appointment-selection.js'));
  });
  const integrationId = randomUUID();
  const providerConnectionId = randomUUID();
  const userId = randomUUID();
  const now = Date.now();

  const create = () => createAppointmentSelection({
    integrationId,
    providerConnectionId,
    userId,
    appointmentReference: 'appointment-123',
    demographicReference: 'demographic-456',
    patientLabel: 'Designated Test Patient',
    startsAt: '2026-09-14T09:00:00',
  }, now);

  it('round-trips a short-lived provider-bound selection', () => {
    const result = readAppointmentSelection({
      token: create(), integrationId, providerConnectionId, userId, now: now + 1,
    });
    assert.equal(result.appointmentReference, 'appointment-123');
    assert.equal(result.demographicReference, 'demographic-456');
  });

  it('rejects tampering, another provider connection, and expiry', () => {
    const token = create();
    const changed = token.slice(0, -1) + (token.endsWith('x') ? 'y' : 'x');
    assert.notEqual(changed, token);
    assert.throws(() => readAppointmentSelection({
      token: changed, integrationId, providerConnectionId, userId, now,
    }), /invalid or has expired/i);
    assert.throws(() => readAppointmentSelection({
      token, integrationId, providerConnectionId: randomUUID(), userId, now,
    }), /invalid or has expired/i);
    assert.throws(() => readAppointmentSelection({
      token, integrationId, providerConnectionId, userId, now: now + 16 * 60_000,
    }), /invalid or has expired/i);
  });

  it('rejects a non-canonical base64url alias of the authenticated ciphertext', () => {
    const token = create();
    const [version, iv, tag, ciphertext] = token.split('.');
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    // A 16-byte GCM tag always has unused bits in its final unpadded base64url
    // character, making this a deterministic alias rather than a probabilistic
    // one based on the JSON ciphertext length.
    const finalIndex = alphabet.indexOf(tag!.at(-1)!);
    const aliasedIndex = finalIndex ^ 1;
    const alias = `${tag!.slice(0, -1)}${alphabet[aliasedIndex]}`;

    // A decoder that ignores unused trailing bits can treat the two different
    // strings as the same bytes. Security tokens must reject that ambiguity.
    assert.deepEqual(Buffer.from(alias, 'base64url'), Buffer.from(tag!, 'base64url'));
    assert.throws(() => readAppointmentSelection({
      token: [version, iv, alias, ciphertext].join('.'),
      integrationId,
      providerConnectionId,
      userId,
      now,
    }), /invalid or has expired/i);
  });
});
