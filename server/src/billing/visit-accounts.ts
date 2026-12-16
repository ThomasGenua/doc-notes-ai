import { z } from 'zod';
import { importSPKI, jwtVerify } from 'jose';
import type { Actor, Executor } from '../db.js';
import { digest, id, parse, WorkflowError } from '../clinical/connected/shared.js';
import { practiceTransaction } from '../clinical/connected/practice-work.js';
import {
  billingSource,
  inspect,
  practiceBilling,
  reviewFields,
  deadline,
  rulesFor,
  type Agreement,
} from './visit-review.js';

const prepare = z
  .object({ id, kind: z.enum(['claim', 'eligibility', 'invoice', 'excluded']), fields: reviewFields })
  .strict();
const save = prepare.extend({
  requestId: id,
  hash: z.string().length(64),
  approved: z.literal(true),
  evidence: z.array(z.string().trim().min(1).max(1200)).max(20),
});
const target = z.object({ id }).strict();
const receiptInput = target.extend({ signed: z.string().min(40).max(12000) });
const payment = target.extend({
  revision: z.int().positive(),
  amount: z.int().positive(),
  reference: z.string().trim().min(1).max(100),
});
const receipt = z.object({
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

export async function signedResult(
  jwt: string,
  account: { id: string; request_hash: string; kind: string },
  partner: Agreement,
) {
  try {
    const key = await importSPKI(partner.issuerKey, 'EdDSA');
    const result = await jwtVerify(jwt, key, {
      issuer: partner.partner,
      audience: 'gptdoc-visit-v1',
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
    return event;
  } catch {
    throw new WorkflowError(422, 'Verify the signed response, destination and request.');
  }
}

type Entry = {
  id: string;
  patient_id: string;
  physician_id: string;
  appointment_id: string | null;
  note_id: string | null;
  kind: 'claim' | 'eligibility' | 'invoice' | 'excluded';
  record_hash: string;
  source_hash: string;
  request_hash: string;
  stage: string;
  revision: number;
  paid_cents: number;
  packet: { amount?: number; day: string; partner?: string; account?: string };
  reference: string | null;
};
async function audit(tx: Executor, actor: Actor, a: Pick<Entry, 'id' | 'patient_id'>, event: string) {
  await tx.query(
    `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
 VALUES($1,$1,$2,'visit_accounts',$3,$4,$5::jsonb)`,
    [actor.userId, event === 'release' ? 'export' : 'update', a.id, a.patient_id, JSON.stringify({ event })],
  );
}

async function entry(tx: Executor, actor: Actor, accountId: string) {
  const access = await practiceBilling(tx, actor);
  if (!access) throw new WorkflowError(403, 'Ontario clinic required.');
  const a = (
    await tx.query<Entry>(
      `SELECT a.* FROM private.visit_accounts a JOIN public.patients p ON p.id=a.patient_id AND p.physician_id=a.physician_id
  WHERE a.id=$1 AND a.physician_id=$2 AND a.practice_id=$3 AND p.archived_at IS NULL FOR UPDATE OF a`,
      [accountId, actor.userId, access.clinic.id],
    )
  ).rows[0];
  if (!a) throw new WorkflowError(404, 'Billing item unavailable.');
  return { a, contract: access.contract };
}
function destination(a: Entry, c: Agreement | undefined) {
  if (
    !c ||
    !['claim', 'eligibility'].includes(a.kind) ||
    c.partner !== a.packet.partner ||
    c.account !== a.packet.account
  )
    throw new WorkflowError(409, 'The original billing destination is unavailable.');
  return c;
}
async function update(
  tx: Executor,
  actor: Actor,
  a: Entry,
  event: {
    revision: number;
    paidCents: number;
    stage: string;
    reference: string;
    reason: string;
    correctionDue?: string | null;
  },
  hash: string,
) {
  const prior = (
    await tx.query(
      'SELECT event_hash FROM private.visit_account_events WHERE account_id=$1 AND revision=$2',
      [a.id, event.revision],
    )
  ).rows[0];
  if (prior?.event_hash === hash) return { stage: a.stage, id: a.id };
  if (
    prior ||
    event.revision <= a.revision ||
    a.stage === 'rejected' ||
    a.stage === 'excluded' ||
    (a.stage === 'submitted' && event.stage === 'received') ||
    (['paid', 'adjusted'].includes(a.stage) && !['paid', 'adjusted'].includes(event.stage))
  )
    throw new WorkflowError(409, 'This item changed. Check the current status and receipt.');
  const values = [a.id, event.revision, event.stage, event.reference, event.paidCents, event.reason];
  await tx.query(
    'INSERT INTO private.visit_account_events(account_id,revision,stage,reference,paid_cents,reason,event_hash) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [...values, hash],
  );
  await tx.query(
    'UPDATE private.visit_accounts SET revision=$2,stage=$3,reference=$4,paid_cents=$5,reason=$6,correction_due=$7,updated_at=now() WHERE id=$1',
    [...values, event.correctionDue ?? null],
  );
  await audit(tx, actor, a, event.stage);
  return { stage: event.stage, id: a.id };
}
async function receive(actor: Actor, accountId: string, signed: string) {
  return practiceTransaction(actor, async (tx) => {
    // Serialize signed eligibility changes with local claim review and file generation.
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1 || ':ohip-batch'))", [actor.userId]);
    const { a, contract } = await entry(tx, actor, accountId);
    const event = await signedResult(signed, a, destination(a, contract));
    const rules = rulesFor(a.packet.day, contract);
    const explanation = event.rejectionCode && rules?.rejections[event.rejectionCode];
    const due =
      event.rejectedOn && rules?.resubmitDays
        ? deadline(event.rejectedOn, { unit: 'days', value: rules.resubmitDays })
        : null;
    const reason = [event.rejectionCode, event.reason, explanation, due && 'Correction due ' + due]
      .filter(Boolean)
      .join(' · ');
    return update(
      tx,
      actor,
      a,
      { ...event, reason, correctionDue: event.stage === 'rejected' ? due : null },
      digest(event),
    );
  });
}

export async function accountAction(actor: Actor, action: string, raw: unknown) {
  if (action === 'preview' || action === 'prepare') {
    const commit = action === 'prepare' ? parse(save, raw) : null;
    const b = commit ?? parse(prepare, raw);
    return practiceTransaction(actor, async (tx) => {
      if (commit) {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['account:' + b.id]);
        const existing = (
          await tx.query(
            'SELECT id,stage,source_hash FROM private.visit_accounts WHERE id=$1 AND physician_id=$2',
            [commit.requestId, actor.userId],
          )
        ).rows[0];
        if (existing) {
          if (existing.source_hash !== commit.hash)
            throw new WorkflowError(409, 'A different request used this identifier.');
          return { id: existing.id, stage: existing.stage };
        }
      }
      const source = await billingSource(tx, actor, b);
      const preview = inspect(source, b.kind, b.fields);
      if (!commit) {
        await audit(tx, actor, { id: b.id, patient_id: source.p.id }, 'review');
        return preview;
      }
      if (
        commit.hash !== preview.hash ||
        preview.issues.length ||
        commit.evidence.length !== preview.checklist.length ||
        commit.evidence.some((q) => !preview.note?.includes(q))
      )
        throw new WorkflowError(
          409,
          'Check the current visit, code requirements and exact supporting passages.',
        );
      const stage = b.kind === 'excluded' ? 'excluded' : b.kind === 'invoice' ? 'invoiced' : 'prepared';
      const requestHash = digest({ requestId: commit.requestId, packet: preview.packet });
      await tx.query(
        `INSERT INTO private.visit_accounts(id,practice_id,physician_id,patient_id,note_id,appointment_id,kind,source_hash,request_hash,packet,stage,record_hash,support_hashes)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          commit.requestId,
          source.clinic.id,
          actor.userId,
          source.p.id,
          source.record.note_id,
          source.record.appointment_id,
          b.kind,
          preview.hash,
          requestHash,
          preview.packet,
          stage,
          source.recordHash,
          commit.evidence.map((quote, i) => digest({ requirement: preview.checklist[i], quote })),
        ],
      );
      await audit(tx, actor, { id: commit.requestId, patient_id: source.p.id }, 'prepared');
      return { id: commit.requestId, stage };
    });
  }
  if (action === 'receipt') {
    const b = parse(receiptInput, raw);
    return receive(actor, b.id, b.signed);
  }
  if (action === 'payment') {
    const b = parse(payment, raw);
    return practiceTransaction(actor, async (tx) => {
      const { a } = await entry(tx, actor, b.id);
      if (a.kind !== 'invoice') throw new WorkflowError(409, 'Choose an uninsured invoice.');
      const total = a.paid_cents + b.amount,
        amount = a.packet.amount!;
      if (b.revision > a.revision && (total > amount || b.revision !== a.revision + 1))
        throw new WorkflowError(409, 'Check the invoice balance before posting.');
      return update(
        tx,
        actor,
        a,
        {
          revision: b.revision,
          paidCents: total,
          stage: amount === total ? 'paid' : 'invoiced',
          reference: b.reference,
          reason: 'Recorded payment',
        },
        digest(b),
      );
    });
  }
  const b = parse(target, raw);
  if (action === 'history' || action === 'invoice')
    return practiceTransaction(actor, async (tx) => {
      const { a } = await entry(tx, actor, b.id);
      if (action === 'invoice' && a.kind !== 'invoice')
        throw new WorkflowError(409, 'Choose an uninsured invoice.');
      await audit(tx, actor, a, action === 'invoice' ? 'release' : 'history');
      const events = (
        await tx.query(
          'SELECT revision,stage,reference,paid_cents,reason,created_at FROM private.visit_account_events WHERE account_id=$1 ORDER BY revision',
          [a.id],
        )
      ).rows;
      return { packet: a.packet, events };
    });
  if (action !== 'export' && action !== 'send') throw new WorkflowError(400, 'Unknown billing operation.');
  const { body, c } = await practiceTransaction(actor, async (tx) => {
    const { a, contract } = await entry(tx, actor, b.id);
    const c = destination(a, contract);
    if (['rejected', 'paid', 'eligible', 'ineligible'].includes(a.stage))
      throw new WorkflowError(409, 'This request is already resolved.');
    const current = await billingSource(tx, actor, { kind: a.kind, id: a.note_id ?? a.appointment_id! });
    if (
      current.restricted ||
      current.localClaims.length ||
      a.packet.day !== current.day ||
      current.recordHash !== a.record_hash
    )
      throw new WorkflowError(409, 'Patient or visit information changed. Reconcile with billing.');
    if (action === 'send' && (!c.endpoint || !c.tokenEnv || !process.env[c.tokenEnv]))
      throw new WorkflowError(409, 'Direct delivery requires clinic configuration.');
    await tx.query('SELECT public.log_phi_disclosure($1,$2,$3,$4)', [
      actor.userId,
      a.patient_id,
      'billing:' + action,
      JSON.stringify({ partner: c.partner, id: a.id }),
    ]);
    await audit(tx, actor, a, 'release');
    return { body: { requestId: a.id, requestHash: a.request_hash, packet: a.packet }, c };
  });
  if (action === 'export') return body;
  let signed: string;
  try {
    const response = await fetch(c.endpoint!, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': b.id,
        Authorization: 'Bearer ' + process.env[c.tokenEnv!],
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error();
    signed = receiptInput.shape.signed.parse(((await response.json()) as { signed?: unknown }).signed);
  } catch {
    throw new WorkflowError(502, 'Receipt unconfirmed. Retry using the existing request.');
  }
  return receive(actor, b.id, signed);
}
