import { z } from 'zod';
import { importSPKI, jwtVerify } from 'jose';
import { id, WorkflowError } from '../clinical/connected/shared.js';
import type { Agreement, PartnerService } from './visit-review.js';

const line = z
  .object({
    position: z.int().min(1).max(20),
    code: z.string().regex(/^[A-Z]\d{3}[A-Z]$/),
    status: z.enum(['paid', 'adjusted', 'rejected']),
    paidCents: z.int().min(0).max(999999),
    reason: z.string().trim().max(120).default(''),
  })
  .strict();
export type ServiceOutcome = z.infer<typeof line>;
const receipt = z.object({
  services: z.array(line).min(1).max(20).optional(),
  requestId: id,
  requestHash: z.string().length(64),
  revision: z.int().positive().max(2147483647),
  reference: z.string().trim().min(1).max(120),
  stage: z.enum(['eligible', 'ineligible', 'received', 'submitted', 'rejected', 'paid', 'adjusted']),
  paidCents: z.int().nonnegative().max(999999).default(0),
  reason: z.string().trim().max(260).default(''),
  rejectionCode: z.string().trim().max(32).optional(),
  rejectedOn: z.iso.date().optional(),
});

type Revision = { stage: string; revision: number };

// Call after verifying the receipt, with the stored hash for this exact
// revision. An old identical replay must never reset the current balance.
export function receiptAction(
  current: Revision,
  event: Revision,
  storedHash: string | undefined,
  hash: string,
) {
  if (storedHash === hash) return 'replay';
  if (
    storedHash !== undefined ||
    event.revision <= current.revision ||
    current.stage === 'rejected' ||
    current.stage === 'excluded' ||
    (current.stage === 'submitted' && event.stage === 'received') ||
    (['paid', 'adjusted'].includes(current.stage) && !['paid', 'adjusted'].includes(event.stage))
  )
    throw new WorkflowError(409, 'This item changed. Check the current status and receipt.');
  return 'record';
}

export async function signedResult(
  jwt: string,
  account: {
    id: string;
    request_hash: string;
    kind: string;
    packet: { protocol?: string; services?: PartnerService[] };
  },
  partner: Pick<Agreement, 'issuerKey' | 'claimProtocol' | 'partner'>,
) {
  try {
    const multi = account.kind === 'claim' && account.packet.protocol === 'services-v2';
    if (multi && partner.claimProtocol !== 'services-v2') throw Error();
    const key = await importSPKI(partner.issuerKey, 'EdDSA');
    const result = await jwtVerify(jwt, key, {
      issuer: partner.partner,
      audience: multi ? 'gptdoc-visit-v2' : 'gptdoc-visit-v1',
      algorithms: ['EdDSA'],
      requiredClaims: ['iat', 'exp'],
    });
    const event = receipt.parse(result.payload);
    if (
      event.requestId !== account.id ||
      event.requestHash !== account.request_hash ||
      (account.kind === 'eligibility') !== ['eligible', 'ineligible'].includes(event.stage) ||
      (!['paid', 'adjusted'].includes(event.stage) && event.paidCents !== 0) ||
      (event.stage === 'rejected' && (!event.rejectedOn || !event.reason))
    )
      throw Error();
    const final = ['paid', 'adjusted', 'rejected'].includes(event.stage);
    if (multi && final) {
      const expected = account.packet.services;
      const lines = event.services;
      if (!expected || !lines || lines.length !== expected.length) throw Error();
      for (const [i, service] of expected.entries()) {
        const outcome = lines[i]!;
        if (
          outcome.position !== i + 1 ||
          outcome.code !== service.code ||
          (outcome.status === 'paid' && outcome.paidCents !== service.amount) ||
          (outcome.status === 'rejected' && outcome.paidCents !== 0) ||
          (outcome.status !== 'paid' && !outcome.reason)
        )
          throw Error();
      }
      // A mixed outcome stays attached to this request. Only complete
      // rejection may open a replacement for the full visit.
      const stage = lines.every((l) => l.status === 'paid')
        ? 'paid'
        : lines.every((l) => l.status === 'rejected')
          ? 'rejected'
          : 'adjusted';
      if (stage !== event.stage || lines.reduce((n, l) => n + l.paidCents, 0) !== event.paidCents)
        throw Error();
    } else if (event.services) throw Error();
    return event;
  } catch {
    throw new WorkflowError(422, 'Verify the signed response, destination and request.');
  }
}
