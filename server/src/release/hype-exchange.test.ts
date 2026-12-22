import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { it } from 'node:test';
import { SignJWT } from 'jose';
import { checkExchange, prepareExchange, replyTemplate } from './hype-exchange.js';

const revision = 'b'.repeat(40);
const keys = generateKeyPairSync('ed25519');
const pem = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const exercise = prepareExchange(revision);
const sign = (
  event: Record<string, unknown>,
  options = { issuer: exercise.issuer, audience: exercise.audience, exp: '5m' },
) =>
  new SignJWT(event)
    .setProtectedHeader({ alg: 'EdDSA' })
    .setIssuer(options.issuer)
    .setAudience(options.audience)
    .setIssuedAt()
    .setExpirationTime(options.exp)
    .sign(keys.privateKey);
const replies = replyTemplate(exercise);
for (const entry of Object.values(exercise.receipts).flat()) replies[entry.reference] = await sign(entry);

it('checks all four cases without exposing tokens, reference text, request IDs or patient fields', async () => {
  const report = await checkExchange(JSON.parse(JSON.stringify(exercise)), replies, pem, revision);
  assert.deepEqual(
    report.results.map((r) => [r.exercise, r.firstPaidCents, r.currentPaidCents, r.decisions]),
    [
      ['mixed-correction', 5000, 6200, 2],
      ['replacement', 0, 6200, 2],
      ['reduction', 6200, 5000, 2],
      ['duplicate-and-conflict', 5000, 5000, 1],
    ],
  );
  assert.equal(report.clinicValidated, false);
  assert.equal(report.liveFilingEnabled, false);
  const text = JSON.stringify(report);
  for (const value of [
    ...Object.values(replies),
    ...exercise.requestIds,
    '0000000000',
    'Synthetic review',
    'TEST-CONFLICT',
    pem,
  ])
    assert.ok(!text.includes(value));
  assert.equal(exercise.requests[2]!.packet.corrects, exercise.requests[1]!.requestId);
  assert.equal(exercise.requests[2]!.packet.priorReference, exercise.receipts.replacement[0]!.reference);
  assert.equal(Object.values(replyTemplate(exercise)).filter(Boolean).length, 0);
});

it('binds the responses to the original candidate, request data and independently supplied public key', async () => {
  const otherKey = generateKeyPairSync('ed25519')
    .publicKey.export({ type: 'spki', format: 'pem' })
    .toString();
  await assert.rejects(checkExchange(exercise, replies, otherKey, revision), /Cannot verify/);
  await assert.rejects(checkExchange(prepareExchange(revision), replies, pem, revision), /Cannot verify/);
  await assert.rejects(checkExchange(exercise, replies, pem, 'c'.repeat(40)), /candidate/);
  const changed = structuredClone(exercise);
  changed.requests[0]!.packet.patient.healthNumber = 'changed';
  await assert.rejects(checkExchange(changed, replies, pem, revision), /retained/);
  const altered = structuredClone(exercise);
  altered.receipts.reduction[1]!.paidCents = 6200;
  await assert.rejects(checkExchange(altered, replies, pem, revision), /retained/);
  assert.throws(() => prepareExchange(revision, Array(5).fill(exercise.requestIds[0])));
});

it('refuses expired or misaddressed receipts even on the expected conflict', async () => {
  const fixture = exercise.receipts['duplicate-and-conflict'][1]!;
  const envelope = { issuer: exercise.issuer, audience: exercise.audience, exp: '5m' };
  for (const patch of [{ issuer: 'other' }, { audience: 'gptdoc-visit-v1' }, { exp: '-30s' }]) {
    const token = await sign(fixture, { ...envelope, ...patch });
    await assert.rejects(
      checkExchange(exercise, { ...replies, [fixture.reference]: token }, pem, revision),
      /Cannot verify TEST-CONFLICT/,
    );
  }
  const missing = { ...replies };
  delete missing[fixture.reference];
  await assert.rejects(checkExchange(exercise, missing, pem, revision), /eight/);
  await assert.rejects(
    checkExchange(exercise, { ...replies, extra: replies['TEST-PAID'] }, pem, revision),
    /eight/,
  );
});

it('refuses a validly signed different result and keeps untrusted text out of diagnostics', async () => {
  const fixture = exercise.receipts.reduction[1]!;
  const token = await sign({
    ...fixture,
    paidCents: 4800,
    services: [
      { ...fixture.services[0], paidCents: 3600, reason: 'must never be printed' },
      fixture.services[1],
    ],
  });
  await assert.rejects(checkExchange(exercise, { ...replies, [fixture.reference]: token }, pem, revision), {
    message: 'Unexpected test outcome for TEST-REDUCED',
  });
  const wrong = { ...replies, 'TEST-PAID': replies['TEST-RETRY'] };
  await assert.rejects(checkExchange(exercise, wrong, pem, revision), /Cannot verify TEST-PAID/);
});
