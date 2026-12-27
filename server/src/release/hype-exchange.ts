import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { receiptAction, signedResult } from '../billing/partner-receipt.js';
import { digest, WorkflowError } from '../clinical/connected/shared.js';
import { BILLING_EXERCISES } from './billing-pilot.js';

// Fixed, intentionally invalid identifiers. This exercise never reads a chart,
// practice configuration, destination URL or live request.
export const syntheticClaim = {
  kind: 'claim',
  model: 'fee',
  protocol: 'services-v2' as const,
  partner: 'hype-sandbox',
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

const ids = z
  .array(z.uuidv4())
  .length(5)
  .refine((values) => new Set(values).size === values.length);
const version = z.string().regex(/^[a-f0-9]{40}$/);

function claim(requestId: string, day: string, original?: string) {
  const packet = {
    ...structuredClone(syntheticClaim),
    day,
    ...(original ? { corrects: original, priorReference: 'TEST-REJECTED' } : {}),
  };
  return { requestId, requestHash: digest({ requestId, packet }), packet };
}

function expected(
  request: ReturnType<typeof claim>,
  reference: string,
  revision: number,
  amounts: [number, number],
) {
  const services = request.packet.services.map(({ code, amount }, i) => {
    const paidCents = amounts[i]!;
    const status = paidCents === amount ? 'paid' : paidCents ? 'adjusted' : 'rejected';
    return { position: i + 1, code, status, paidCents, reason: status === 'paid' ? '' : 'Synthetic review' };
  });
  const paidCents = amounts[0] + amounts[1];
  const stage = paidCents === request.packet.amount ? 'paid' : paidCents ? 'adjusted' : 'rejected';
  return {
    requestId: request.requestId,
    requestHash: request.requestHash,
    reference,
    revision,
    services,
    stage,
    paidCents,
    reason: stage === 'rejected' ? 'Synthetic rejection' : '',
    ...(stage === 'rejected' ? { rejectedOn: '2026-01-20' } : {}),
  };
}

export function prepareExchange(
  revision: string,
  requestIds: string[] = Array.from({ length: 5 }, () => randomUUID()),
) {
  const keys = ids.parse(requestIds);
  const mixed = claim(keys[0]!, '2026-01-10');
  const original = claim(keys[1]!, '2026-01-11');
  const replacement = claim(keys[2]!, '2026-01-11', original.requestId);
  const reduction = claim(keys[3]!, '2026-01-12');
  const duplicate = claim(keys[4]!, '2026-01-13');
  return {
    purpose: 'SYNTHETIC_ONLY_NO_SUBMISSION',
    schema: 1,
    revision: version.parse(revision),
    requestIds: keys,
    issuer: syntheticClaim.partner,
    audience: 'gptdoc-visit-v2',
    algorithm: 'EdDSA',
    requests: [mixed, original, replacement, reduction, duplicate],
    receipts: {
      'mixed-correction': [
        expected(mixed, 'TEST-PARTIAL', 1, [5000, 0]),
        expected(mixed, 'TEST-CORRECTED', 2, [5000, 1200]),
      ],
      replacement: [
        expected(original, 'TEST-REJECTED', 1, [0, 0]),
        expected(replacement, 'TEST-REPLACEMENT', 1, [5000, 1200]),
      ],
      reduction: [
        expected(reduction, 'TEST-PAID', 1, [5000, 1200]),
        expected(reduction, 'TEST-REDUCED', 2, [3800, 1200]),
      ],
      'duplicate-and-conflict': [
        expected(duplicate, 'TEST-RETRY', 1, [5000, 0]),
        expected(duplicate, 'TEST-CONFLICT', 1, [5000, 1200]),
      ],
    },
  };
}

type Exchange = ReturnType<typeof prepareExchange>;

export function replyTemplate(exchange: Exchange) {
  return Object.fromEntries(
    Object.values(exchange.receipts)
      .flat()
      .map(({ reference }) => [reference, '']),
  );
}

export class ExchangeError extends Error {}

// Consume only signed business events. A failed signature on the deliberately
// conflicting fixture cannot count as a successful revision check.
export async function checkExchange(input: unknown, replies: unknown, issuerKey: string, revision: string) {
  const { requestIds } = z.object({ requestIds: ids }).parse(input);
  const exchange = prepareExchange(revision, requestIds);
  if (!isDeepStrictEqual(input, exchange))
    throw new ExchangeError('Check the retained request set and candidate revision.');
  const signed = z.record(z.string(), z.string().min(40).max(24000)).parse(replies);
  if (Object.keys(signed).length !== Object.keys(replyTemplate(exchange)).length)
    throw new ExchangeError('Return exactly eight signed test receipts.');
  const partner = { partner: exchange.issuer, issuerKey, claimProtocol: syntheticClaim.protocol };
  const results = [];
  for (const exercise of BILLING_EXERCISES) {
    const seen = new Map<number, string>();
    const initial = { stage: 'prepared', revision: 0, paidCents: 0, requestId: '', reference: '' };
    let current = initial;
    let first: number | null = null;
    let decisions = 0;
    for (const fixture of exchange.receipts[exercise.id]) {
      const request = exchange.requests.find((r) => r.requestId === fixture.requestId)!;
      const token = signed[fixture.reference];
      if (!token) throw new ExchangeError('Missing test receipt ' + fixture.reference);
      const event = await signedResult(
        token,
        {
          id: request.requestId,
          kind: request.packet.kind,
          request_hash: request.requestHash,
          packet: request.packet,
        },
        partner,
      ).catch(() => {
        throw new ExchangeError('Cannot verify ' + fixture.reference);
      });
      const hash = digest(event);
      if (!isDeepStrictEqual(event, fixture))
        throw new ExchangeError('Unexpected test outcome for ' + fixture.reference);
      if (current.requestId && current.requestId !== event.requestId) {
        if (
          current.stage !== 'rejected' ||
          current.requestId !== request.packet.corrects ||
          current.reference !== request.packet.priorReference
        )
          throw new ExchangeError('Missing original rejection.');
        current = initial;
        seen.clear();
      }
      if (fixture.reference === 'TEST-CONFLICT') {
        try {
          receiptAction(current, event, seen.get(event.revision), hash);
        } catch (error) {
          if (error instanceof WorkflowError && error.status === 409) continue;
          throw error;
        }
        throw new ExchangeError('Conflicting revision accepted.');
      }
      if (receiptAction(current, event, seen.get(event.revision), hash) !== 'record')
        throw new ExchangeError('Expected a new payment decision.');
      seen.set(event.revision, hash);
      current = event;
      first ??= event.paidCents;
      decisions++;
      if (receiptAction(current, event, seen.get(event.revision), hash) !== 'replay')
        throw new ExchangeError('Duplicate receipt recorded.');
    }
    if (
      first !== exercise.first ||
      current.paidCents !== exercise.current ||
      decisions !== exercise.decisions
    )
      throw new ExchangeError('Unexpected ledger for ' + exercise.id);
    results.push({
      exercise: exercise.id,
      firstPaidCents: first,
      currentPaidCents: current.paidCents,
      decisions,
    });
  }
  return { revision, results, clinicValidated: false, liveFilingEnabled: false };
}

// The CLI and offline walkthrough use the same throwaway signer. The browser
// receives only the invented business outcomes after the complete check passes.
export async function verifyRehearsal(exercise: Exchange) {
  const keys = generateKeyPairSync('ed25519');
  const replies = replyTemplate(exercise);
  for (const event of Object.values(exercise.receipts).flat()) {
    replies[event.reference] = await new SignJWT(event)
      .setProtectedHeader({ alg: exercise.algorithm })
      .setAudience(exercise.audience)
      .setIssuer(exercise.issuer)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(keys.privateKey);
  }
  const key = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  return checkExchange(exercise, replies, key, exercise.revision);
}
