// Meeting demonstration only. Synthetic inputs, ephemeral keys, no network or database.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { digest } from '../src/clinical/connected/shared.js';
import { signedResult } from '../src/billing/partner-receipt.js';

const keys = generateKeyPairSync('ed25519');
const partner = {
  partner: 'hype-sandbox',
  issuerKey: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  claimProtocol: 'services-v2' as const,
};
const packet = {
  kind: 'claim',
  model: 'fee',
  protocol: partner.claimProtocol,
  partner: partner.partner,
  day: '2026-01-10',
  clinic: 'Synthetic clinic',
  account: 'demo-only',
  patient: { dob: '2000-01-01', healthNumber: '0000000000', versionCode: 'XX' },
  referring: '',
  services: [
    { code: 'X901A', units: 1, diagnosis: '000', amount: 5000 },
    { code: 'X902A', units: 1, diagnosis: '000', amount: 1200 },
  ],
  amount: 6200,
};
const requestId = randomUUID();
const requestHash = digest({ requestId, packet });
const request = { id: requestId, kind: packet.kind, request_hash: requestHash, packet };
console.log('Proposed HYPE Systems handoff · offline simulation · invented services and prices');
console.table(packet.services);

for (const revision of [1, 2]) {
  const resolved = revision === 2;
  const services = packet.services.map(({ code, amount }, i) => {
    const rejected = !resolved && i === 1;
    return {
      position: i + 1,
      code,
      status: rejected ? 'rejected' : 'paid',
      paidCents: rejected ? 0 : amount,
      reason: rejected ? 'Synthetic correction needed' : '',
    };
  });
  const signed = await new SignJWT({
    requestId,
    requestHash,
    revision,
    reference: 'TEST-' + revision,
    stage: resolved ? 'paid' : 'adjusted',
    services,
    paidCents: resolved ? packet.amount : 5000,
  })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setIssuer(partner.partner)
    .setAudience('gptdoc-visit-v2')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(keys.privateKey);
  const verified = await signedResult(signed, request, partner);
  console.log('Verified revision', revision, verified.stage, 'CAD', (verified.paidCents / 100).toFixed(2));
  console.table(verified.services);
  await assert.rejects(signedResult(signed, { ...request, request_hash: '0'.repeat(64) }, partner));
}
console.log('The same request was reconciled. A mismatched request hash was refused.');
