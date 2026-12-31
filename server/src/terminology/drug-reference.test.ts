import { it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { licensedReference, readReference, referenceRequest } from './drug-reference.js';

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

it('loads the configured signed reference file and refuses one over the size limit', async (t) => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const dir = await mkdtemp(join(tmpdir(), 'drug-reference-'));
  const previous = [process.env.CLINIC_DRUG_RULES_FILE, process.env.CLINIC_DRUG_RULES_PUBLIC_KEY_FILE];
  t.after(async () => {
    [process.env.CLINIC_DRUG_RULES_FILE, process.env.CLINIC_DRUG_RULES_PUBLIC_KEY_FILE] = previous;
    if (previous[0] === undefined) delete process.env.CLINIC_DRUG_RULES_FILE;
    if (previous[1] === undefined) delete process.env.CLINIC_DRUG_RULES_PUBLIC_KEY_FILE;
    await rm(dir, { recursive: true, force: true });
  });
  const practiceId = randomUUID();
  const file = join(dir, 'reference.json'),
    key = join(dir, 'publisher.pem');
  const write = async (bytes: Buffer) => {
    await writeFile(file, bytes);
    await writeFile(file + '.sig', sign(null, bytes, privateKey));
  };
  await writeFile(key, publicKey.export({ type: 'spki', format: 'pem' }));
  const dataset = Buffer.from(
    JSON.stringify({
      country: 'CA',
      practiceId,
      publisher: 'Fixture',
      edition: '1',
      license: 'Test',
      effective: '2026-01-01',
      expires: '2026-01-31',
      products: [
        {
          din: '00000001',
          name: 'Synthetic',
          source: 'https://example.invalid',
          contraindications: ['Fixture'],
          renal: [{ metric: 'CrCl', lower: 0, upper: null, text: 'Fixture only' }],
        },
      ],
    }),
  );
  await write(dataset);
  delete process.env.CLINIC_DRUG_RULES_FILE;
  process.env.CLINIC_DRUG_RULES_PUBLIC_KEY_FILE = key;
  assert.equal(await licensedReference(practiceId, '00000001', '2026-01-15'), null);
  process.env.CLINIC_DRUG_RULES_FILE = file;
  assert.equal((await licensedReference(practiceId, '00000001', '2026-01-15'))?.name, 'Synthetic');
  // Still valid, signed JSON; only the size limit refuses it.
  await write(Buffer.concat([dataset, Buffer.alloc(16_000_001 - dataset.length, 0x20)]));
  assert.equal(await licensedReference(practiceId, '00000001', '2026-01-15'), null);
});
