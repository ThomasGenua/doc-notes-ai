import { denialHistory } from './denial-history.js';
import type { Actor, Executor } from '../db.js';
import { digest, WorkflowError } from '../clinical/connected/shared.js';
import { eligibility } from './ohip-eligibility.js';
import { billingSource } from './visit-review.js';
import {
  checkFees,
  readBook,
  scheduleFor,
  type ClaimFields,
  type Book,
  type OutcomeLine,
} from './ohip-schedule.js';
import { healthNumberValid, totalFeeCents, type OhipClaimInput } from './ohip.js';

export type Scope = {
  tx: Executor;
  actor: Actor;
  clinic: string;
  today: string;
  book: Book;
  denials?: Awaited<ReturnType<typeof denialHistory>>;
};
export type Review = {
  source: string | null;
  checklist: string[];
  approved: boolean;
  version: string | null;
  eligibility?: string;
};
type Row = {
  id: string;
  revision: string;
  health_number: string;
  status: string;
  batch_id: string | null;
  disposition: string | null;
  referring_provider_number: string;
  service_location: string;
  facility_number: string;
  admission_date: string | null;
  payee: 'P' | 'S';
  items: OhipClaimInput['items'];
  source_hash: string;
  review: Review;
  carried_paid: number;
  carried_fee: number;
  total_cents: number;
  paid_cents: number;
};
type Attempt = {
  id: string;
  name: string;
  generated: string;
  decision: string | null;
  reference: string | null;
  submitted: string | null;
  review: Review;
  items: OhipClaimInput['items'];
  advice: Array<{ reference: string; day: string; lines: OutcomeLine[] }>;
};
export function conflict(): never {
  throw new WorkflowError(409, 'Billing or chart details changed. Refresh the visit and review it again.');
}
export async function audit(s: Scope, event: string, record: string | null, patient: string | null = null) {
  await s.tx.query(
    `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
 VALUES($1,$1,$2,'ohip_reviews',$3,$4,$5::jsonb)`,
    [
      s.actor.userId,
      ['export', 'download'].includes(event)
        ? 'export'
        : [
              'open',
              'corrections',
              'period',
              'recovery',
              'remittance-lines',
              'plan-preview',
              'payments',
              'payment',
              'suggestions',
              'ai-review',
            ].includes(event)
          ? 'view'
          : 'update',
      record,
      patient,
      JSON.stringify({ event }),
    ],
  );
}

export async function getVisit(s: Scope, noteId: string) {
  const { tx, actor, book, clinic } = s;
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['account:' + noteId]);
  const src = await billingSource(tx, actor, { id: noteId, kind: 'claim' });
  if (src.clinic.id !== clinic || src.previous || src.localClaims.length > 1) conflict();
  const row = (
    await tx.query<Row>(
      `SELECT c.*,r.revision,r.source_hash,r.review,r.carried_paid,r.carried_fee,r.total_cents,r.paid_cents
    FROM private.ohip_reviews r JOIN public.ohip_claims c ON c.id=r.claim_id AND c.physician_id=r.physician_id AND c.note_id=r.note_id
    WHERE r.note_id=$1 AND r.physician_id=$2 AND r.practice_id=$3 AND c.patient_id=$4 FOR UPDATE OF c,r`,
      [noteId, actor.userId, clinic, src.p.id],
    )
  ).rows[0];
  if (src.localClaims.length !== Number(!!row)) conflict();
  const history = row
    ? (
        await tx.query<Attempt>(
          `SELECT b.id,b.file_name AS name,k.kind AS decision,k.reference,b.created_at AS generated,b.submitted_at AS submitted,a.review,a.payload->'items' AS items,
    coalesce((SELECT jsonb_agg(jsonb_build_object('reference',d.reference,'day',d.reported_on,'lines',d.lines) ORDER BY d.id DESC)
       FROM private.ohip_advice d WHERE d.claim_id=a.claim_id AND d.batch_id=a.batch_id AND d.physician_id=$2),'[]'::jsonb) AS advice
    FROM private.ohip_attempts a JOIN public.ohip_claim_batches b ON b.id=a.batch_id AND b.physician_id=a.physician_id
    LEFT JOIN private.ohip_acknowledgements k ON k.batch_id=a.batch_id AND k.physician_id=a.physician_id
    WHERE a.claim_id=$1 AND a.physician_id=$2 ORDER BY b.created_at DESC,b.id`,
          [row.id, actor.userId],
        )
      ).rows
    : [];
  const settled = history.flatMap(
    (a) => a.advice[0]?.lines.filter((l) => l.status !== 'rejected').map((l) => l.feeCode) ?? [],
  );
  const check = await eligibility(s, src);
  const source = digest({
    eligibility: check?.token,
    record: src.recordHash,
    clinic,
    restricted: src.restricted,
    version: book.version,
    day: src.day,
  });
  const stamp = digest({
    source,
    id: row?.id,
    revision: row?.revision,
    status: row?.status,
    batch: row?.batch_id,
  });
  const posted =
    row && ['submitted', 'paid'].includes(row.status)
      ? history.find((a) => a.id === row.batch_id)
      : undefined;
  const version = posted ? posted.review.version : book.version;
  const effective =
    version && version !== book.version ? await readBook(tx, actor.userId, clinic, version) : book;
  const schedule = version ? scheduleFor(effective, posted?.items[0]?.serviceDate ?? src.day) : undefined;
  return { src, row, history, stamp, source, settled, schedule, check };
}
export type Visit = Awaited<ReturnType<typeof getVisit>>;
export function editFields(v: Visit): ClaimFields {
  const { row, history } = v;
  const latest = history.find((a) => a.id === row?.batch_id)?.advice[0];
  return {
    payee: row?.payee ?? 'P',
    referringProviderNumber: row?.referring_provider_number ?? '',
    facilityNumber: row?.facility_number ?? '',
    admissionDate: row?.admission_date ?? null,
    serviceLocation: row?.service_location ?? '',
    items: row
      ? row.items
          .filter((_, i) => row.status !== 'rejected' || latest?.lines[i]?.status === 'rejected')
          .map((i) => ({
            feeCode: i.feeCode,
            diagnosticCode: i.diagnosticCode ?? '',
            services: i.services,
            feeCents: i.feeCents,
          }))
      : [{ feeCode: '', diagnosticCode: '', feeCents: 0, services: 1 }],
  };
}
export function displayVisit(s: Scope, v: Visit) {
  const { row, src, stamp, history, schedule } = v;
  const { p, patient } = src;
  return {
    stamp,
    day: src.day,
    patient: p.first_name + ' ' + p.last_name,
    dob: patient.dob,
    lastFour: patient.healthNumber.slice(-4),
    eligibility: v.check && {
      result: v.check.result,
      method: v.check.method,
      recorded: v.check.recorded,
      reference: v.check.reference,
    },
    versionCode: patient.versionCode,
    chartReady: !!patient.dob && healthNumberValid(patient.healthNumber),
    restricted: src.restricted,
    note: [src.record.notes, src.record.additions].filter(Boolean).join('\n\n'),
    fields: editFields(v),
    status: row?.status ?? null,
    history,
    schedule: schedule ?? null,
    hasBook: !!s.book.version,
    changed: !!row && v.source !== row.source_hash,
    today: s.today,
    settled: v.settled,
    correction: history.some((a) => a.submitted) && (!row?.batch_id || row.status === 'rejected'),
  };
}
export async function assess(s: Scope, v: Visit, fields: ClaimFields) {
  const { row, src, stamp, schedule, settled } = v;
  const claim: OhipClaimInput = {
    ...fields,
    healthNumber: src.patient.healthNumber,
    versionCode: src.patient.versionCode,
    patientDob: src.patient.dob ?? '',
    paymentProgram: 'HCP',
    items: fields.items.map((i) => ({ ...i, serviceDate: src.day })),
  };
  const { issues, checklist } = checkFees(claim, schedule, !!s.book.version, s.today, settled);
  // Only use reviewed guidance from the applicable book. A count alone
  // cannot justify a code change. Bind these reminders to the approval.
  if (schedule && Object.keys(schedule.rejections).length) {
    s.denials ??= await denialHistory(s.tx, s.actor.userId, s.clinic);
    const selected = new Set(fields.items.map((item) => item.feeCode));
    for (const fee of s.denials)
      if (selected.has(fee.code)) {
        for (const reason of fee.reasons) {
          const advice = schedule.rejections[reason.code];
          if (reason.count >= 2 && typeof advice === 'string')
            checklist.push(fee.code + ' · ' + reason.code + ' · ' + advice);
        }
      }
  }
  if (v.check && v.check.result !== 'eligible')
    issues.push('Resolve the eligibility check for this service date before billing.');
  if (src.restricted) issues.push('Resolve chart consent restrictions before preparing a file.');
  if (fields.items.some((i) => settled.includes(i.feeCode)))
    issues.push('A previous payment already accounts for this code.');
  // After a partial rejection the current row contains only the correction.
  // Look through prior advice too, or another note can rebill a settled line.
  const duplicate = (
    await s.tx.query(
      `SELECT 1 FROM public.ohip_claims c
   WHERE c.physician_id=$1 AND c.id IS DISTINCT FROM $2::uuid AND (c.patient_id=$3 OR c.health_number=$4)
   AND (EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.items)='array' THEN c.items ELSE '[]'::jsonb END) i
          WHERE i->>'serviceDate'=$5 AND i->>'feeCode'=ANY($6::text[]))
     OR EXISTS(SELECT 1 FROM private.ohip_attempts a
       JOIN private.ohip_advice d ON d.batch_id=a.batch_id AND d.claim_id=a.claim_id AND d.physician_id=a.physician_id
       CROSS JOIN LATERAL jsonb_array_elements(d.lines) l
       WHERE a.claim_id=c.id AND a.physician_id=$1 AND a.payload->'items'->0->>'serviceDate'=$5
       AND l->>'status'<>'rejected' AND l->>'feeCode'=ANY($6::text[]))) LIMIT 1`,
      [
        s.actor.userId,
        row?.id ?? null,
        src.p.id,
        claim.healthNumber,
        src.day,
        fields.items.map((i) => i.feeCode),
      ],
    )
  ).rowCount;
  if (duplicate)
    issues.push('Another local claim has the same patient, day and fee. Review it before billing.');
  const review: Review = {
    source: schedule?.source ?? null,
    version: s.book.version,
    ...(v.check ? { eligibility: v.check.token } : {}),
    checklist,
    approved: true,
  };
  return {
    claim,
    review,
    preview: { issues, checklist, total: totalFeeCents([claim]), hash: digest({ stamp, claim, review }) },
  };
}

export async function saveVisit(s: Scope, v: Visit, fields: ClaimFields, approval?: string) {
  const { tx, actor, clinic } = s;
  const { src, row, history } = v;
  if (row && !['draft', 'ready', 'rejected'].includes(row.status)) conflict();
  if (!src.patient.dob || !healthNumberValid(src.patient.healthNumber))
    throw new WorkflowError(422, 'Correct the Ontario health card and date of birth on the chart first.');
  const { claim, review, preview } = await assess(s, v, fields);
  if (approval && (preview.issues.length || approval !== preview.hash)) conflict();
  if (
    history.some((a) => a.submitted) &&
    (!fields.items.every((i) => i.feeCode && !v.settled.includes(i.feeCode)) ||
      fields.items.length !== editFields(v).items.length)
  )
    throw new WorkflowError(422, 'Correct only the rejected services.');
  const next = approval ? 'ready' : 'draft';
  const details = [
    claim.healthNumber,
    claim.versionCode,
    claim.patientDob,
    claim.payee,
    fields.referringProviderNumber,
    fields.facilityNumber,
    fields.admissionDate,
    fields.serviceLocation,
    JSON.stringify(claim.items),
    next,
  ];
  let claimId = row?.id;
  let carriedFee = row?.carried_fee ?? 0;
  if (row) {
    if (row.status === 'rejected') {
      const rejected = editFields(v).items;
      if (!rejected.length || fields.items.length !== rejected.length)
        throw new WorkflowError(422, 'Review every rejected line before resubmitting.');
      carriedFee = row.total_cents - rejected.reduce((n, i) => n + i.feeCents, 0);
    }
    if (row.status !== 'draft')
      await tx.query(
        "UPDATE public.ohip_claims SET status='draft',batch_id=NULL WHERE id=$1 AND physician_id=$2",
        [row.id, actor.userId],
      );
    await tx.query(
      `UPDATE public.ohip_claims SET health_number=$1,version_code=$2,patient_dob=$3,payee=$4,referring_provider_number=$5,
      facility_number=$6,admission_date=$7,service_location=$8,items=$9,status=$10,disposition=NULL
      WHERE id=$11 AND physician_id=$12`,
      [...details, row.id, actor.userId],
    );
  } else {
    claimId = (
      await tx.query<{ id: string }>(
        `INSERT INTO public.ohip_claims(health_number,version_code,patient_dob,payee,referring_provider_number,facility_number,admission_date,service_location,items,status,physician_id,patient_id,note_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [...details, actor.userId, src.p.id, src.record.note_id],
      )
    ).rows[0]!.id;
  }
  await tx.query(
    `INSERT INTO private.ohip_reviews(claim_id,physician_id,practice_id,note_id,service_day,source_hash,review,total_cents,carried_fee,carried_paid,paid_cents)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)
    ON CONFLICT(claim_id) DO UPDATE SET service_day=excluded.service_day,source_hash=excluded.source_hash,review=excluded.review,
      total_cents=excluded.total_cents,carried_fee=excluded.carried_fee,carried_paid=excluded.carried_paid,revision=gen_random_uuid()`,
    [
      claimId,
      actor.userId,
      clinic,
      src.record.note_id,
      src.day,
      v.source,
      JSON.stringify({ ...review, approved: !!approval }),
      carriedFee + preview.total,
      carriedFee,
      row?.paid_cents ?? 0,
    ],
  );
  await audit(s, next, claimId!, src.p.id);
  return { id: claimId, status: next };
}
