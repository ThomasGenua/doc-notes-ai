import { it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { readReference, referenceRequest } from './drug-reference.js';

it('requires a current practice license, exact DIN, signature and unambiguous renal bands', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const key = publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    practiceId = randomUUID();
  const entry = {
    din: '00000001',
    name: 'Synthetic',
    source: 'https://example.invalid',
    contraindications: ['Fixture'],
    renal: [{ metric: 'CrCl', lower: 0, upper: null, text: 'Fixture only' }],
  };
  const file = {
    country: 'CA',
    practiceId,
    publisher: 'Fixture',
    edition: '1',
    license: 'Test',
    effective: '2026-01-01',
    expires: '2026-01-31',
    products: [entry],
  };
  const check = (
    value = file,
    id = practiceId,
    date = '2026-01-15',
    requested = entry.din,
    alter = false,
  ) => {
    const bytes = Buffer.from(JSON.stringify(value));
    return readReference(
      bytes,
      sign(null, alter ? Buffer.from('other') : bytes, privateKey),
      key,
      id,
      requested,
      date,
    );
  };
  assert.equal(check()?.name, 'Synthetic');
  assert.equal(check(file, randomUUID()), null);
  assert.equal(check(file, practiceId, '2026-02-01'), null);
  assert.equal(check(file, practiceId, '2026-01-02', '00000002'), null);
  assert.equal(check(file, practiceId, '2026-01-02', entry.din, true), null);
  assert.equal(check({ ...file, products: [entry, entry] }), null);
  assert.equal(check({ ...file, products: [{ ...entry, renal: [...entry.renal, ...entry.renal] }] }), null);
  assert.ok(!referenceRequest.safeParse({ din: entry.din, patient: 'x' }).success);
});
