import { feeImpact } from './fee-impact.js';
import { serviceReview } from './service-opportunities.js';
import { corrections, auditPackage } from './ohip-corrections.js';
import { periodAction } from './ohip-period.js';
import { visitSuggestions } from './ohip-suggestions.js';
import { recovery, remittanceLines, reviewLine } from './ohip-recovery.js';
import { paymentPlan } from './ohip-payment-plan.js';
import { payment, paymentContext, payments, report } from './ohip-payments.js';
import { feeBooks, feeProbe } from './ohip-books.js';
import { externalCheck, recordEligibility } from './ohip-eligibility.js';
import { deposits } from './ohip-deposits.js';
import { worksheet } from './ohip-worksheet.js';
import { z } from 'zod';
import type { Actor } from '../db.js';
import { id, parse, digest, WorkflowError } from '../clinical/connected/shared.js';
import { practiceTransaction } from '../clinical/connected/practice-work.js';
import { deadline, practiceBilling } from './visit-review.js';
import { buildBatchFile, validateBatch, type OhipClaimInput } from './ohip.js';
import { persistBatch } from './batch-ledger.js';
import {
  assess,
  audit,
  conflict,
  displayVisit,
  editFields,
  getVisit,
  saveVisit,
  type Scope,
  type Review,
  type Visit,
} from './ohip-visit.js';
import { checkAdjustment, claimFields, outcomeLine, readBook, scheduleFor, settle } from './ohip-schedule.js';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const note = z.object({ noteId: id }).strict();
const current = note.extend({ stamp: hash });
const edit = current.extend({ fields: claimFields });
const provider = z
  .object({
    providerNumber: z.string().regex(/^\d{6}$/),
    groupNumber: z.string().regex(/^[0-9A-Z]{4}$/),
    specialtyCode: z.string().regex(/^\d{2}$/),
    mohOfficeCode: z.string().regex(/^[A-Z]$/),
  })
  .strict();
const selected = z.object({ noteId: id, revision: id }).strict();
const batchRequest = z
  .object({
    provider,
    confirmed: z.literal(true),
    claims: z
      .array(selected)
      .min(1)
      .max(100)
      .refine((a) => new Set(a.map((c) => c.noteId)).size === a.length),
  })
  .strict();
const advice = current.extend({
  reference: z.string().trim().min(1).max(100),
  day: z.iso.date(),
  lines: z.array(outcomeLine).min(1).max(99),
  confirmed: z.literal(true),
});

async function generate(s: Scope, input: z.infer<typeof batchRequest>) {
  const { actor, tx } = s;
  const ids: string[] = [];
  const inputs: OhipClaimInput[] = [];
  const reviews: Review[] = [];
  for (const c of [...input.claims].sort((a, b) => a.noteId.localeCompare(b.noteId))) {
    const v = await getVisit(s, c.noteId);
    const { row } = v;
    if (
      !row ||
      row.revision !== c.revision ||
      row.status !== 'ready' ||
      v.source !== row.source_hash ||
      !row.review.approved
    )
      conflict();
    const { claim, preview, review } = await assess(s, v, editFields(v));
    if (preview.issues.length || digest(review) !== digest(row.review)) conflict();
    inputs.push(claim);
    ids.push(row.id);
    reviews.push(review);
  }
  const result = await persistBatch(tx, actor, input.provider, ids, inputs);
  if (result.status !== 200) throw new WorkflowError(result.status, result.error);
  const { batchId } = result.payload;
  await tx.query(
    `INSERT INTO private.ohip_attempts(batch_id,claim_id,physician_id,position,payload,review)
   SELECT $1,u.id,$2,u.position,u.payload,u.review FROM jsonb_to_recordset($3::jsonb) AS u(id uuid,position int,payload jsonb,review jsonb)`,
    [
      batchId,
      actor.userId,
      JSON.stringify(ids.map((id, i) => ({ id, position: i + 1, payload: inputs[i], review: reviews[i] }))),
    ],
  );
  await audit(s, 'export', batchId);
  return result.payload;
}

async function handleBatch(
  s: Scope,
  batchId: string,
  decision?: { kind: 'submitted' | 'cancelled'; reference: string },
) {
  const { tx, actor, clinic } = s;
  const batch = (
    await tx.query(
      `SELECT *,to_char(batch_date,'YYYYMMDD') AS day FROM public.ohip_claim_batches
   WHERE id=$1 AND physician_id=$2 AND status='generated' FOR UPDATE`,
      [batchId, actor.userId],
    )
  ).rows[0];
  if (!batch) conflict();
  const attempts = (
    await tx.query<{ id: string; note_id: string; payload: OhipClaimInput }>(
      `SELECT c.id,c.note_id,a.payload FROM private.ohip_attempts a
   JOIN private.ohip_reviews r ON r.claim_id=a.claim_id AND r.physician_id=a.physician_id
   JOIN public.ohip_claims c ON c.id=a.claim_id AND c.physician_id=a.physician_id AND c.batch_id=a.batch_id
   WHERE a.batch_id=$1 AND a.physician_id=$2 AND r.practice_id=$3 AND c.status='batched' ORDER BY a.position FOR UPDATE OF c`,
      [batchId, actor.userId, clinic],
    )
  ).rows;
  if (attempts.length !== batch.claim_count) conflict();
  if (decision) {
    await tx.query(
      'INSERT INTO private.ohip_acknowledgements(batch_id,physician_id,kind,reference) VALUES($1,$2,$3,$4)',
      [batchId, actor.userId, decision.kind, decision.reference],
    );
    if (decision.kind === 'cancelled') {
      const returned = await tx.query(
        "UPDATE public.ohip_claims SET status='draft',batch_id=NULL WHERE id=ANY($1) AND physician_id=$2 AND status='batched' AND batch_id=$3",
        [attempts.map((a) => a.id), actor.userId, batchId],
      );
      if (returned.rowCount !== attempts.length) conflict();
      await tx.query(
        'UPDATE private.ohip_reviews SET revision=gen_random_uuid() WHERE claim_id=ANY($1) AND physician_id=$2',
        [attempts.map((a) => a.id), actor.userId],
      );
      await audit(s, 'cancelled', batchId);
      return { status: 'cancelled' };
    }
    await tx.query(
      "UPDATE public.ohip_claim_batches SET status='submitted',submitted_at=now() WHERE id=$1 AND physician_id=$2",
      [batchId, actor.userId],
    );
    const moved = await tx.query(
      "UPDATE public.ohip_claims SET status='submitted' WHERE id=ANY($1) AND physician_id=$2 AND status='batched' AND batch_id=$3",
      [attempts.map((a) => a.id), actor.userId, batchId],
    );
    if (moved.rowCount !== attempts.length) conflict();
    await audit(s, 'submitted', batchId);
    return { status: 'submitted' };
  }
  for (const a of attempts) {
    const v = await getVisit(s, a.note_id);
    if (v.src.restricted || v.row?.source_hash !== v.source) conflict();
  }
  const content = buildBatchFile(
    {
      batchDate: batch.day,
      batchSequence: batch.batch_sequence,
      providerNumber: batch.provider_number,
      groupNumber: batch.group_number,
      specialtyCode: batch.specialty_code,
      mohOfficeCode: batch.moh_office_code,
    },
    attempts.map((a) => a.payload),
  );
  if (digest(content) !== batch.file_sha256) conflict();
  await audit(s, 'download', batchId);
  return {
    batchId,
    fileName: batch.file_name,
    fileSha256: batch.file_sha256,
    content,
    claimCount: batch.claim_count,
    totalFeeCents: Number(batch.total_fee_cents),
  };
}

async function postAdvice(s: Scope, v: Visit, body: z.infer<typeof advice>, file?: string) {
  const { tx, actor } = s;
  const { row, src, history } = v;
  if (!row) conflict();
  const attempt = history.find((h) => h.id === (file ?? row.batch_id));
  if (!attempt?.submitted || attempt.advice.some((a) => a.reference === body.reference)) conflict();
  const historical = attempt.id !== row.batch_id;
  const prior = attempt.advice[0];
  // A mixed result is revisable only against the explicitly selected file.
  const mixed = prior?.lines.some((line) => line.status === 'rejected');
  if (historical || row.status === 'rejected') {
    if (!file || !mixed || !prior) conflict();
  } else if (!['submitted', 'paid'].includes(row.status)) conflict();
  if (file && prior) checkAdjustment(prior.lines, body.lines);
  const firstDay = attempt.items[0]!.serviceDate;
  if (body.day > s.today || body.day < (attempt.advice[0]?.day ?? firstDay))
    throw new WorkflowError(422, 'Check the report date.');
  const result = settle(attempt.items, body.lines);
  const rejected = result.rejected.length > 0;
  if (!historical && rejected && row.status === 'paid')
    throw new WorkflowError(422, 'Record a subsequent adjustment against the existing payment.');
  const status = rejected ? 'rejected' : 'paid';
  // Use the approved rules for this exact file, even if the clinic has
  // replaced its book or changed an appointment since the upload.
  const version = attempt.review.version;
  const schedule = version
    ? scheduleFor(
        version === s.book.version ? s.book : await readBook(tx, actor.userId, s.clinic, version),
        firstDay,
      )
    : undefined;
  const reasons = body.lines
    .filter((l) => l.reason)
    .map((l) => [l.feeCode, l.reason, schedule?.rejections[l.reason]].filter(Boolean).join(' · '));
  const due =
    rejected && schedule?.resubmitDays
      ? deadline(body.day, { unit: 'days', value: schedule.resubmitDays })
      : null;
  await tx.query(
    `INSERT INTO private.ohip_advice(physician_id,batch_id,claim_id,reference,reported_on,lines) VALUES($1,$2,$3,$4,$5,$6)`,
    [actor.userId, attempt.id, row.id, body.reference, body.day, JSON.stringify(body.lines)],
  );
  if (historical && prior) {
    // Settled lines from previous attempts are already in both balances.
    // Leave the resubmission, its deadline and its own advice untouched.
    const delta = result.paid - prior.lines.reduce((sum, l) => sum + l.paidCents, 0);
    await tx.query(
      'UPDATE private.ohip_reviews SET revision=gen_random_uuid(),paid_cents=paid_cents+$3,carried_paid=carried_paid+$3 WHERE claim_id=$1 AND physician_id=$2',
      [row.id, actor.userId, delta],
    );
    await audit(s, 'adjust-previous-payment', row.id, src.p.id);
    return { status: row.status, paid: row.paid_cents + delta };
  }
  await tx.query('UPDATE public.ohip_claims SET status=$3,disposition=$4 WHERE id=$1 AND physician_id=$2', [
    row.id,
    actor.userId,
    status,
    reasons.join(' / ') || null,
  ]);
  await tx.query(
    'UPDATE private.ohip_reviews SET revision=gen_random_uuid(),paid_cents=carried_paid+$3,correction_due=CASE WHEN $5 THEN correction_due ELSE $4 END WHERE claim_id=$1 AND physician_id=$2',
    [row.id, actor.userId, result.paid, due, !!mixed],
  );
  await audit(s, status, row.id, src.p.id);
  return { status, paid: row.carried_paid + result.paid };
}

export async function ohipAction(actor: Actor, action: string, raw: unknown): Promise<unknown> {
  return practiceTransaction(actor, async (tx) => {
    const access = await practiceBilling(tx, actor);
    if (!access) throw new WorkflowError(403, 'Ontario practice membership required.');
    const clinic = access.clinic.id;
    // All changes to books, approvals, outcomes and batches use the same per-clinician lock.
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1 || ':ohip-batch'))", [actor.userId]);
    const today = (await tx.query("SELECT (now() AT TIME ZONE 'America/Toronto')::date AS day")).rows[0]!.day;
    const book = await readBook(tx, actor.userId, clinic);
    const s: Scope = { tx, actor, clinic, book, today };
    if (action === 'corrections') return corrections(s, raw);
    if (action === 'audit-package') return auditPackage(s, raw);
    if (['period', 'close-period', 'statement', 'reverse-statement'].includes(action))
      return periodAction(s, action, raw);
    if (action === 'recovery') return recovery(s, raw);
    if (action === 'remittance-lines') return remittanceLines(s, raw);
    if (action === 'review-line') return reviewLine(s, raw);
    if (action === 'payment-plan') return paymentPlan(s, raw);
    if (action === 'payments') return payments(s, raw);
    if (action === 'payment' || action === 'follow-up') return payment(s, action, raw);
    if (action === 'payment-report') {
      const body = parse(report, raw);
      const context = await paymentContext(s, body);
      if (context.stamp !== body.stamp) conflict();
      return postAdvice(s, context.v, body, body.batchId);
    }
    if (action === 'deposits' || action === 'deposit' || action === 'reverse-deposit')
      return deposits(s, action, raw);
    if (action === 'worksheet' || action === 'reconcile') {
      const response = await worksheet(s, action, raw);
      if (response.entries) {
        for (const entry of response.entries) await postAdvice(s, entry.v, entry.body, entry.file);
        return { posted: response.entries.length };
      }
      return response;
    }
    if (action === 'fee-impact' || action === 'impact-evidence') return feeImpact(s,action,raw);
    if (action === 'fee-probe') return feeProbe(s, raw);
    if (action === 'book' || action === 'books') return feeBooks(s, action, raw);
    if (action === 'export') {
      const body = parse(batchRequest, raw);
      if (validateBatch({ ...body.provider, batchDate: today.replaceAll('-', ''), batchSequence: 1 }).length)
        throw new WorkflowError(422, 'Check provider details.');
      return generate(s, body);
    }
    if (action === 'submitted' || action === 'cancelled') {
      const body = parse(
        z.object({ id, confirmed: z.literal(true), reference: z.string().trim().min(1).max(100) }).strict(),
        raw,
      );
      return handleBatch(s, body.id, { kind: action, reference: body.reference });
    }
    if (action === 'download') {
      const body = parse(z.object({ id, confirmed: z.literal(true) }).strict(), raw);
      return handleBatch(s, body.id);
    }
    if (action === 'service-evidence' || action === 'review-service') return serviceReview(s, action, raw);
    if (action === 'suggestions') {
      const { matches, fingerprint } = await visitSuggestions(s, raw, 'suggestions');
      return { matches, fingerprint };
    }
    if (action === 'open') {
      const v = await getVisit(s, parse(note, raw).noteId);
      await audit(s, 'open', v.src.record.note_id, v.src.p.id);
      return displayVisit(s, v);
    }
    const target = parse(current.passthrough(), raw);
    const v = await getVisit(s, target.noteId);
    if (v.stamp !== target.stamp) conflict();
    if (action === 'eligibility') {
      if (v.row && !['draft', 'ready', 'rejected'].includes(v.row.status)) conflict();
      const body = parse(current.extend(externalCheck.shape), raw);
      await recordEligibility(s, v.src, body);
      if (v.row?.status === 'ready') {
        await tx.query("UPDATE public.ohip_claims SET status='draft' WHERE physician_id=$1 AND id=$2", [
          actor.userId,
          v.row.id,
        ]);
        await tx.query(
          "UPDATE private.ohip_reviews SET revision=gen_random_uuid(),review=jsonb_set(review,'{approved}','false') WHERE physician_id=$1 AND claim_id=$2",
          [actor.userId, v.row.id],
        );
      }
      await audit(s, 'eligibility', body.noteId, v.src.p.id);
      return displayVisit(s, await getVisit(s, body.noteId));
    }
    if (action === 'advice') return postAdvice(s, v, parse(advice, raw));
    if (action === 'discard') {
      parse(current.extend({ confirmed: z.literal(true) }), raw);
      if (v.row?.status !== 'draft' || v.history.length) conflict();
      const erased = await tx.query(
        "DELETE FROM public.ohip_claims WHERE id=$1 AND physician_id=$2 AND status='draft'",
        [v.row.id, actor.userId],
      );
      if (!erased.rowCount) conflict();
      await audit(s, 'discard', v.row.id, v.src.p.id);
      return { discarded: true };
    }
    if (action === 'preview') return (await assess(s, v, parse(edit, raw).fields)).preview;
    if (action === 'save') {
      const body = parse(edit.extend({ approval: hash.optional() }), raw);
      return saveVisit(s, v, body.fields, body.approval);
    }
    throw new WorkflowError(400, 'Unknown billing action.');
  });
}
