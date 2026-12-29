import { decodeJwt } from 'jose';
import { z } from 'zod';
import { receiptAction, signedResult, type ServiceOutcome } from './partner-receipt.js';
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
  type PartnerService,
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
// Leave room for 20 UTF-8 line reasons after JWT encoding.
const receiptInput = target.extend({ signed: z.string().min(40).max(24000) });
const payment = target.extend({
  revision: z.int().positive(),
  amount: z.int().positive(),
  reference: z.string().trim().min(1).max(100),
});
type Entry = {
  id: string;
  practice_id:string;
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
  packet: {
    amount?: number;
    day: string;
    partner?: string;
    account?: string;
    protocol?: string;
    services?: PartnerService[];
  };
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
    (a.packet.protocol && c.claimProtocol !== a.packet.protocol) ||
    c.account !== a.packet.account
  )
    throw new WorkflowError(409, 'The original billing destination is unavailable.');
  return c;
}
async function disposition(tx: Executor, a: Entry, event: { revision: number; stage: string }, hash: string) {
  const prior = (
    await tx.query(
      'SELECT event_hash FROM private.visit_account_events WHERE account_id=$1 AND revision=$2',
      [a.id, event.revision],
    )
  ).rows[0];
  return receiptAction(a, event, prior?.event_hash, hash);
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
    services?: ServiceOutcome[] | undefined;
  },
  hash: string,
) {
  if ((await disposition(tx, a, event, hash)) === 'replay') return { stage: a.stage, id: a.id };
  const values = [a.id, event.revision, event.stage, event.reference, event.paidCents, event.reason];
  await tx.query(
    'INSERT INTO private.visit_account_events(account_id,revision,stage,reference,paid_cents,reason,event_hash,service_lines) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)',
    [...values, hash, event.services ? JSON.stringify(event.services) : null],
  );
  await tx.query(
    'UPDATE private.visit_accounts SET revision=$2,stage=$3,reference=$4,paid_cents=$5,reason=$6,correction_due=$7,updated_at=now() WHERE id=$1',
    [...values, event.correctionDue ?? null],
  );
  await audit(tx, actor, a, event.stage);
  return { stage: event.stage, id: a.id };
}
async function verifiedReceipt(signed: string, a: Entry, contract: Agreement | undefined) {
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
  return {
    event: { ...event, reason, correctionDue: event.stage === 'rejected' ? due : null },
    hash: digest(event),
  };
}

async function receive(actor: Actor, accountId: string, signed: string) {
  return practiceTransaction(actor, async (tx) => {
    // Serialize signed eligibility changes with local claim review and file generation.
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1 || ':ohip-batch'))", [actor.userId]);
    const { a, contract } = await entry(tx, actor, accountId);
    const { event, hash } = await verifiedReceipt(signed, a, contract);
    return update(tx, actor, a, event, hash);
  });
}

const receipts = z
  .object({
    practiceId: id,
    receipts: z.array(receiptInput.shape.signed).min(1).max(10),
    approval: z
      .object({ snapshot: z.string().length(64), confirmed: z.literal(true) })
      .strict()
      .optional(),
  })
  .strict();
async function receiptBatch(actor: Actor, raw: unknown) {
  const b = parse(receipts, raw);
  return practiceTransaction(actor, async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1 || ':ohip-batch'))", [actor.userId]);
    const seen = new Set<string>();
    const checked = [];
    for (const [index, signed] of b.receipts.entries()) {
      const invalid = () =>
        new WorkflowError(422, `Check receipt ${index + 1}, its current claim and the billing destination.`);
      // An unverified request ID is only a lookup hint. All displayed and
      // applied fields must pass the original signature and request checks.
      let accountId: string;
      try {
        accountId = id.parse(decodeJwt(signed).requestId);
      } catch {
        throw invalid();
      }
      if (seen.has(accountId)) throw new WorkflowError(400, 'Use one receipt per request.');
      seen.add(accountId);
      const { a, contract } = await entry(tx, actor, accountId);
      if (a.practice_id !== b.practiceId || a.kind !== 'claim' || !a.note_id) throw invalid();
      const { event, hash } = await verifiedReceipt(signed, a, contract);
      const source = await billingSource(tx, actor, { kind: 'claim', id: a.note_id });
      if (
        source.restricted ||
        source.localClaims.length ||
        source.recordHash !== a.record_hash ||
        source.clinic.id !== b.practiceId ||
        source.previous?.id !== a.id
      )
        throw invalid();
      const replay = (await disposition(tx, a, event, hash)) === 'replay';
      const row = {
        id: a.id,
        patient: [source.p.first_name, source.p.last_name].join(' '),
        day: a.packet.day,
        amount: a.packet.amount,
        stage: a.stage,
        revision: a.revision,
        paid: a.paid_cents,
        incoming: event.stage,
        incomingRevision: event.revision,
        reference: event.reference,
        balance: event.paidCents,
        reason: event.reason,
        services: event.services,
        correctionDue: event.correctionDue,
        replay,
      };
      checked.push({ a, event, hash, row });
    }
    const items = checked.map((c) => c.row);
    const snapshot = digest([actor.userId, b.practiceId, b.receipts, items]);
    const changes = checked.filter((c) => !c.row.replay);
    const delta = changes.reduce((total, c) => total + c.event.paidCents - c.a.paid_cents, 0);
    if (!b.approval) {
      for (const { a } of checked)
        await tx.query(
          `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id)
        VALUES($1,$1,'view','visit_accounts',$2,$3)`,
          [actor.userId, a.id, a.patient_id],
        );
      return { items, snapshot, changes: changes.length, delta };
    }
    if (snapshot !== b.approval.snapshot || !changes.length)
      throw new WorkflowError(409, 'Refresh the receipt preview and check the current balances.');
    for (const { a, event, hash } of changes) await update(tx, actor, a, event, hash);
    return { saved: true, changes: changes.length, delta };
  });
}

export async function accountAction(actor: Actor, action: string, raw: unknown) {
  if (action === 'receipt-batch') return receiptBatch(actor, raw);
  if (action === 'receipt-status') {
    const b = parse(target.extend({ confirmed: z.literal(true), revision: z.int().positive() }), raw);
    const { body, c } = await practiceTransaction(actor, async (tx) => {
      const { a, contract } = await entry(tx, actor, b.id);
      const c = destination(a, contract);
      if (
        !c.statusEndpoint ||
        !c.tokenEnv ||
        !process.env[c.tokenEnv] ||
        a.revision !== b.revision ||
        a.kind !== 'claim'
      )
        throw new WorkflowError(409, 'Refresh the existing claim and verify the partner connection.');
      const current = await billingSource(tx, actor, { kind: 'claim', id: a.note_id! });
      if (current.restricted || current.recordHash !== a.record_hash || current.previous?.id !== a.id)
        throw new WorkflowError(409, 'Review the current visit before checking for a payment update.');
      await tx.query('SELECT public.log_phi_disclosure($1,$2,$3,$4)', [
        actor.userId,
        a.patient_id,
        'billing:receipt-status',
        JSON.stringify({ partner: c.partner, id: a.id }),
      ]);
      await audit(tx, actor, a, 'release');
      return { body: { requestId: a.id, requestHash: a.request_hash, revision: a.revision }, c };
    });
    // Poll only for an already acknowledged request. Never resend the claim packet.
    let signed: string;
    try {
      const response = await fetch(c.statusEndpoint!, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env[c.tokenEnv!] },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw Error();
      signed = receiptInput.shape.signed.parse(((await response.json()) as { signed?: unknown }).signed);
    } catch {
      throw new WorkflowError(502, 'Unable to verify an updated receipt. The claim was not resubmitted.');
    }
    return receive(actor, b.id, signed);
  }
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
          'SELECT revision,stage,reference,paid_cents,reason,created_at,service_lines FROM private.visit_account_events WHERE account_id=$1 ORDER BY revision',
          [a.id],
        )
      ).rows;
      const paymentLink =
        action === 'invoice' && a.stage === 'invoiced' && a.packet.amount && a.packet.amount > a.paid_cents
          ? invoiceLink(a.practice_id, a.id, a.revision, a.packet.amount - a.paid_cents)
          : undefined;
      return { packet: a.packet, events, paymentLink };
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

// Operator-provisioned, invoice-specific hosted checkout. A partial payment
// invalidates the association. Never put patient or invoice data in a query.
export function invoiceLink(practice:string,id:string,revision:number,balance:number,raw=process.env.CLINIC_CHECKOUT_LINKS){
 if(!raw||balance<=0)return;
 try{
 const item=JSON.parse(raw)?.[practice]?.[id];
 if(!item||item.revision!==revision||item.cents!==balance||typeof item.url!=='string')return;
 if(/^https:\/\/buy\.stripe\.com\/[A-Za-z0-9_]{8,150}$/.test(item.url))return item.url as string;
 }catch{return;}
}
