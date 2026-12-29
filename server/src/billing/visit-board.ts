import {correctionOutcomes} from './correction-outcomes.js';
import { filingChecks } from '../clinical/connected/fhir-filing.js';
import { claimScreen } from './claim-screen.js';
import {depositMatches} from './ohip-deposit-matches.js';
import { firstReports } from './first-reports.js';
import { denialHistory } from './denial-history.js';
import { z } from 'zod';
import type { Actor, Executor } from '../db.js';
import { parse, digest, id, WorkflowError } from '../clinical/connected/shared.js';
import { practiceTransaction } from '../clinical/connected/practice-work.js';
import { staffMemberships } from '../frontdesk/access.js';
import { adminPool } from '../db.js';
import { paymentReminders } from './ohip-payments.js';
import { evidenceIndex } from './ohip-evidence.js';
import { feesElsewhere } from './ohip-suggestions.js';
import { readBook, bookSummary, scheduleFor, type Book, type FeeWindow } from './ohip-schedule.js';
import { practiceBilling, deadline, rulesFor } from './visit-review.js';

export function classifyBilling(row: {
  stage: string | null;
  local: string | null;
  claims: number;
  noteId: string | null;
  signed: boolean;
  amount: number;
  paid: number;
  age: number;
}) {
  if (!row.noteId || !row.signed) return 'documentation';
  if (row.claims > 1 || (row.claims > 0 && row.stage)) return 'conflict';
  const stage = row.stage ?? row.local;
  if (!stage) return 'missing';
  if (stage === 'rejected') return 'rejected';
  if (stage === 'adjusted' || (stage === 'paid' && row.amount !== row.paid)) return 'difference';
  if (['paid', 'excluded'].includes(stage)) return 'closed';
  if (row.age >= 7) return 'stalled';
  return 'pending';
}

// Only active, configured office staff are selectable. Reading or
// acknowledging an assignment also requires the full desk gate on every request.
export async function roster(physician: string, practice: string, staff: string[]) {
  if (!staff.length) return [];
  const candidates = (
    await adminPool.query<{ id: string; name: string }>(
      `SELECT m.user_id AS id,coalesce(nullif(p.full_name,''),u.email) AS name
 FROM public.practice_members m JOIN public.users u ON u.id=m.user_id AND u.is_active LEFT JOIN public.profiles p ON p.user_id=m.user_id
 JOIN public.practice_front_desk_access a ON a.practice_id=m.practice_id AND a.physician_id=$1
 WHERE m.practice_id=$2 AND m.role='staff' AND m.is_active AND m.user_id=ANY($3::uuid[]) ORDER BY name,m.user_id`,
      [physician, practice, staff],
    )
  ).rows;
  const active = [];
  for (const person of candidates) {
    const membership = (await staffMemberships(person.id)).find((s) => s.practiceId === practice);
    if (membership?.covered && !membership.twoFactorMissing) active.push(person);
  }
  return active;
}

// Only scan editable local claims for clinic-defined cues. The visit list
// never returns a note or quotation. Opening a suggestion rechecks the chart.
async function missedServices(
  tx: Executor,
  physician: string,
  book: Book,
  visits: { note: string; patient: string; day: string; selected: string[] }[],
) {
  const matches = new Map<string, { code: string; unitCents: number | null }[]>();
  const indexes = new Map<FeeWindow, ReturnType<typeof evidenceIndex>>();
  const periods = new Set(visits.map((v) => scheduleFor(book, v.day)));
  for (const period of periods)
    if (period?.codes.some((f) => f.review)) indexes.set(period, evidenceIndex(period, true));
  const targets = visits.filter((v) => {
    const period = scheduleFor(book, v.day);
    return period && indexes.has(period);
  });
  if (!targets.length) return matches;
  const elsewhere = await feesElsewhere(tx, physician, targets);
  const notes = await tx.query<{ id: string; content: string }>(
    `SELECT n.id,concat_ws(E'\n',n.notes,
      (SELECT string_agg(x.body,E'\n' ORDER BY x.created_at,x.id) FROM public.note_addenda x
        WHERE x.note_id=n.id AND x.physician_id=$1)) AS content
     FROM public.patient_notes n WHERE n.physician_id=$1 AND n.id=ANY($2::uuid[]) AND n.signed_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.consent_directives d WHERE d.patient_id=n.patient_id AND d.physician_id=$1
         AND effective_on<=public.clinic_today() AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today()))`,
    [physician, targets.map((v) => v.note)],
  );
  const byNote = new Map(targets.map((t) => [t.note, t]));
  for (const { id, content } of notes.rows) {
    const visit = byNote.get(id)!;
    const match = indexes.get(scheduleFor(book, visit.day)!)!;
    matches.set(
      id,
      match(content, visit.selected, elsewhere.get(id)).map(({ code, unitCents }) => ({ code, unitCents })),
    );
  }
  return matches;
}

async function visits(
  tx: Executor,
  actor: Actor,
  from: string,
  through: string,
  check?: { practiceId: string; offset: number },
) {
  // Pull by service date, including completed appointments for which a chart note was never started.
  const access = await practiceBilling(tx, actor);
  if (!access) return null;
  const { clinic, contract } = access;
  if (check && check.practiceId !== clinic.id) throw new WorkflowError(409, 'Refresh clinic billing.');
  const book = await readBook(tx, actor.userId, clinic.id);
  const batches = (
    await tx.query(
      `WITH ledger AS (
    SELECT b.id,b.file_name AS name,b.file_sha256 AS sha,b.claim_count AS count,b.total_fee_cents::float8 AS total,
      b.provider_number AS "providerNumber",b.specialty_code AS "specialtyCode",b.moh_office_code AS "mohOfficeCode",b.group_number AS "groupNumber",
      b.status,b.batch_date AS day,row_number() OVER(ORDER BY b.created_at DESC,b.id) AS recent,
      count(*) FILTER(WHERE c.batch_id=b.id AND c.status='submitted')::int AS remaining
    FROM public.ohip_claim_batches b
    JOIN private.ohip_attempts a ON a.batch_id=b.id AND a.physician_id=b.physician_id
    JOIN public.ohip_claims c ON c.id=a.claim_id AND c.physician_id=b.physician_id
    JOIN private.ohip_reviews r ON r.claim_id=a.claim_id AND r.physician_id=b.physician_id
    WHERE b.physician_id=$1 AND r.practice_id=$2
      AND NOT EXISTS(SELECT 1 FROM private.ohip_acknowledgements ack WHERE ack.batch_id=b.id AND ack.kind='cancelled')
    GROUP BY b.id
  ) SELECT * FROM ledger WHERE recent=1 OR status='generated' OR remaining>0 ORDER BY recent`,
      [actor.userId, clinic.id],
    )
  ).rows;
  const rows = (
    await tx.query(
      `WITH visits AS (
 SELECT n.id AS note_id,n.patient_id,n.signed_at,coalesce(a.scheduled_at,n.created_at) AS service,n.appointment_id
 FROM public.patient_notes n LEFT JOIN public.appointments a ON a.id=n.appointment_id AND a.patient_id=n.patient_id AND a.physician_id=n.physician_id
 WHERE n.physician_id=$1
 UNION ALL
 SELECT NULL,a.patient_id,NULL,a.scheduled_at,a.id FROM public.appointments a WHERE a.physician_id=$1 AND a.status='completed'
 AND NOT EXISTS(SELECT 1 FROM public.patient_notes n WHERE n.physician_id=$1 AND n.patient_id=a.patient_id AND (n.appointment_id=a.id OR n.id=a.documenting_note_id)))
 SELECT v.note_id AS "noteId",v.patient_id AS "patientId",v.appointment_id AS "appointmentId",
 concat_ws(' ',p.first_name,p.last_name) AS patient,(v.service AT TIME ZONE 'America/Toronto')::date AS day,v.signed_at IS NOT NULL AS signed,
 c.version AS "caseVersion",c.assignee_id AS "assignedTo",c.acknowledged_at AS "seenAt",c.closed_at AS "closedAt",
 c.reason AS "caseReason",c.opened_at AS "openedAt",
 CASE WHEN c.note_id IS NOT NULL AND x.kind='claim' AND x.packet->>'model'<>'shadow' AND x.stage IN ('paid','adjusted')
 THEN greatest(0,least(x.paid_cents,(x.packet->>'amount')::int)-c.baseline) WHEN c.note_id IS NOT NULL AND o.claim_id IS NOT NULL THEN greatest(0,least(o.total_cents,o.paid_cents)-c.baseline) ELSE 0 END AS "recovered",
 x.id AS "accountId",x.correction_due AS "correctionDue",x.stage,x.revision,x.reason,x.reference,x.packet->>'model' AS model,x.packet->>'kind' AS kind,
 coalesce((x.packet->>'amount')::int,o.total_cents,0) AS amount,coalesce(x.paid_cents,o.paid_cents,0) AS paid,
 CASE WHEN o.claim_id IS NOT NULL THEN (
   SELECT coalesce(sum(greatest((item->>'feeCents')::int-(line->>'paidCents')::int,0)),0)::int
   FROM private.ohip_attempts a
   JOIN LATERAL (SELECT lines FROM private.ohip_advice d WHERE d.claim_id=a.claim_id AND d.batch_id=a.batch_id
     AND d.physician_id=$1 ORDER BY d.id DESC LIMIT 1) latest ON true
   CROSS JOIN LATERAL jsonb_array_elements(a.payload->'items') WITH ORDINALITY fees(item,ord)
   CROSS JOIN LATERAL (SELECT latest.lines->(ord::int-1) AS line) outcome
   WHERE a.claim_id=o.claim_id AND a.physician_id=$1 AND line->>'status'<>'rejected')
 WHEN x.kind='claim' AND x.packet->>'model'='fee' AND x.stage IN ('paid','adjusted') THEN
   CASE WHEN e.service_lines IS NULL THEN greatest((x.packet->>'amount')::int-x.paid_cents,0)
   ELSE (SELECT coalesce(sum(greatest((x.packet->'services'->(ord::int-1)->>'amount')::int-(line->>'paidCents')::int,0)),0)::int
     FROM jsonb_array_elements(e.service_lines) WITH ORDINALITY outcomes(line,ord) WHERE line->>'status'<>'rejected') END
 ELSE 0 END AS "shortCents",
 (SELECT count(*)::int FROM jsonb_array_elements(e.service_lines) line WHERE line->>'status'='rejected') AS "rejectedServices",
 o.revision AS "localRevision",o.correction_due AS "localDue",o.review->>'version' AS "bookVersion",
 EXISTS(SELECT 1 FROM private.ohip_advice d WHERE d.claim_id=o.claim_id AND d.physician_id=$1) AS "hasAdvice",
 CASE WHEN o.claim_id IS NOT NULL THEN l.items END AS "localItems",o.carried_fee AS "carriedFee",o.carried_paid AS "carriedPaid",
 CASE WHEN l.status='rejected' AND o.claim_id IS NOT NULL THEN
   (SELECT coalesce(sum((l.items->(x.ord::int-1)->>'feeCents')::int),0)::int FROM
    jsonb_array_elements((SELECT d.lines FROM private.ohip_advice d WHERE d.claim_id=l.id AND d.batch_id=l.batch_id AND d.physician_id=$1 ORDER BY d.id DESC LIMIT 1))
    WITH ORDINALITY AS x(line,ord) WHERE x.line->>'status'='rejected') END AS "rejectedFee",
 l.status AS local,coalesce(l.count,0) AS claims,l.disposition,report.id AS "reportId",report.rejected AS "reportRejected",
 report.submitted AS "reportSubmitted",report.paid AS "reportPaid",report.received_at AS "reportAt",
 ((now() AT TIME ZONE 'America/Toronto')::date-(coalesce(x.updated_at,l.updated_at,v.signed_at,v.service) AT TIME ZONE 'America/Toronto')::date) AS age,
 (SELECT r.duration_ms FROM public.pilot_metric_events r
  WHERE r.physician_id=$1 AND r.note_id=v.note_id AND r.event='note_approved'
  ORDER BY r.created_at,r.id LIMIT 1) AS "reviewMs",
 EXISTS(SELECT 1 FROM public.note_addenda d WHERE d.physician_id=$1 AND d.note_id=v.note_id AND d.created_at>coalesce(x.created_at,l.updated_at)) AS amended
 FROM visits v JOIN public.patients p ON p.id=v.patient_id AND p.physician_id=$1 AND p.archived_at IS NULL
 LEFT JOIN private.recovery_cases c ON c.note_id=v.note_id AND c.physician_id=$1 AND c.practice_id=$4
 LEFT JOIN LATERAL (SELECT * FROM private.visit_accounts a WHERE a.physician_id=$1 AND a.practice_id=$4 AND a.note_id=v.note_id ORDER BY created_at DESC,id LIMIT 1) x ON true
 LEFT JOIN private.visit_account_events e ON e.account_id=x.id AND e.revision=x.revision
 LEFT JOIN LATERAL (SELECT c.id,c.batch_id,c.status,c.updated_at,c.disposition,c.items,count(*) OVER()::int FROM public.ohip_claims c WHERE c.physician_id=$1 AND c.note_id=v.note_id ORDER BY c.created_at DESC LIMIT 1) l ON true
 LEFT JOIN private.ohip_reviews o ON o.claim_id=l.id AND o.physician_id=$1 AND o.practice_id=$4
 LEFT JOIN LATERAL (SELECT f.id,f.received_at,bool_or(nullif(btrim(d.rejection_code),'') IS NOT NULL) AS rejected,
     sum(d.submitted_cents)::text AS submitted,sum(d.paid_cents)::text AS paid
   FROM public.ohip_remittance_lines d JOIN public.ohip_remittances f ON f.id=d.remittance_id AND f.physician_id=d.physician_id
   WHERE d.claim_id=l.id AND d.physician_id=$1 AND d.match_status='matched'
     AND (f.kind='ra' OR nullif(btrim(d.rejection_code),'') IS NOT NULL)
   GROUP BY f.id,f.received_at ORDER BY f.received_at DESC,f.id LIMIT 1) report ON true
 WHERE (v.service AT TIME ZONE 'America/Toronto')::date BETWEEN $2::date AND $3::date ORDER BY v.service,v.note_id LIMIT 501`,
      [actor.userId, from, through, clinic.id],
    )
  ).rows;
  const scheduled = (
    await tx.query(
      `SELECT a.id AS "appointmentId",a.patient_id AS "patientId",concat_ws(' ',p.first_name,p.last_name) AS patient,
 (a.scheduled_at AT TIME ZONE 'America/Toronto')::date AS day,x.stage,x.id AS "accountId",x.reference,x.reason,
 (x.packet->'patient'->>'dob' IS DISTINCT FROM p.date_of_birth::text OR p.health_card_province IS DISTINCT FROM 'ON'
 OR concat(x.packet->'patient'->>'healthNumber',x.packet->'patient'->>'versionCode') IS DISTINCT FROM upper(regexp_replace(p.health_card_number,'[ -]','','g'))
 OR x.packet->>'day' IS DISTINCT FROM (a.scheduled_at AT TIME ZONE 'America/Toronto')::date::text) AS changed
 FROM public.appointments a JOIN public.patients p ON p.physician_id=a.physician_id AND p.id=a.patient_id AND p.archived_at IS NULL
 LEFT JOIN LATERAL(SELECT * FROM private.visit_accounts x WHERE x.appointment_id=a.id AND x.kind='eligibility' AND x.practice_id=$2 AND x.physician_id=$1 ORDER BY created_at DESC LIMIT 1)x ON true
 WHERE a.physician_id=$1 AND a.status IN ('scheduled','confirmed','checked-in','in-room','with-provider')
 AND (a.scheduled_at AT TIME ZONE 'America/Toronto')::date BETWEEN $3::date AND $4::date ORDER BY a.scheduled_at LIMIT 501`,
      [actor.userId, clinic.id, from, through],
    )
  ).rows;
  const today = (await tx.query("SELECT (now() AT TIME ZONE 'America/Toronto')::date AS day")).rows[0]!.day;
  const page = rows.slice(0, 500);
  const cues = await missedServices(
    tx,
    actor.userId,
    book,
    page
      .filter(
        (r) =>
          r.noteId &&
          r.signed &&
          r.day <= today &&
          r.claims === 1 &&
          !r.stage &&
          r.localRevision &&
          !r.hasAdvice &&
          !r.reportId &&
          ['draft', 'ready'].includes(r.local),
      )
      .map((r) => ({
        note: r.noteId,
        patient: r.patientId,
        day: r.day,
        selected: r.localItems.map((i: { feeCode: string }) => i.feeCode),
      })),
  );
  const reports = await firstReports(
    tx,
    actor.userId,
    clinic.id,
    page
      .filter(
        (r) =>
          r.signed &&
          r.noteId &&
          ((r.localRevision && r.claims === 1 && !r.stage) ||
            (r.kind === 'claim' && r.model === 'fee' && !r.claims)),
      )
      .map((r) => r.noteId),
  );
  const matches=await depositMatches(tx,actor.userId,clinic.id,page.filter(r=>r.signed&&r.noteId&&r.localRevision&&r.claims===1&&!r.stage).map(r=>r.noteId));
  const screens = await claimScreen(
    tx,
    actor.userId,
    clinic.id,
    contract,
    page
      .filter(
        (r) =>
          r.signed &&
          r.noteId &&
          !r.reportId &&
          !r.hasAdvice &&
          ((r.localRevision && r.claims === 1 && !r.stage && ['draft', 'ready'].includes(r.local)) ||
            (!r.claims && r.stage === 'prepared' && r.kind === 'claim' && r.model === 'fee')),
      )
      .map((r) => r.noteId),
  );
  const outcomes=await correctionOutcomes(tx,actor.userId,clinic.id,page.filter(r=>r.signed && r.local==='rejected'&&r.claims===1&&!r.stage&&r.localRevision).map(r=>r.noteId));
  const items = page.map((r) => {
    const rules =
      r.localRevision || (!r.stage && book.version) ? scheduleFor(book, r.day) : rulesFor(r.day, contract);
    const localReport = r.claims === 1 && !r.stage && r.signed && r.reportId;
    const flag =
      localReport && r.reportRejected
        ? 'rejected'
        : (localReport && Number(r.reportSubmitted) > Number(r.reportPaid)) ||
            (r.shortCents > 0 && (r.stage ?? r.local) === 'paid')
          ? 'difference'
          : (r.amended && (r.kind === 'claim' || r.localRevision)) ||
              (r.local === 'ready' && r.localRevision && book.version !== r.bookVersion)
            ? 'amended'
            : classifyBilling(r as Parameters<typeof classifyBilling>[0]);
    const due =
      rules?.initial &&
      !['submitted', 'paid', 'adjusted', 'rejected', 'excluded', 'invoiced'].includes(r.stage ?? r.local)
        ? deadline(r.day, rules.initial)
        : null;
    const deadlineDay =
      r.stage === 'rejected'
        ? r.correctionDue
        : r.localRevision && !['submitted', 'paid'].includes(r.local) && r.hasAdvice
          ? r.localDue
          : due;
    const daysLeft = deadlineDay ? (Date.parse(deadlineDay) - Date.parse(today)) / 86400000 : null;
    const firstReport = reports.get(r.noteId);
    const match = matches.get(r.noteId);
    const gain =
      firstReport?.channel === 'ohip' &&
      firstReport.paidCents !== null &&
      ['rejected', 'adjusted'].includes(firstReport.status)
        ? Math.max(0, Math.min(r.amount, r.paid) - firstReport.paidCents)
        : 0;
    return {
      ...r,
      firstReport,
      correction: outcomes.get(r.noteId),
      feeAlert:
        r.localRevision &&
        book.version &&
        ['ready', 'draft', 'rejected'].includes(r.local) &&
        book.version !== r.bookVersion
          ? (r.localItems ?? []).map((i: { feeCode: string; feeCents: number; services: number }) => {
              const window = scheduleFor(book, r.day);
              const rate = window?.codes.find((c) => c.code === i.feeCode)?.unitCents;
              return {
                code: i.feeCode,
                from: window?.from ?? null,
                before: i.feeCents,
                after: rate == null ? null : rate * i.services,
              };
            })
          : undefined,
      depositMatch: match && gain > 0 ? { ...match, gain } : undefined,
      screen: screens.get(r.noteId),
      missingServices: cues.get(r.noteId) ?? [],
      unbilled: flag === 'missing' && r.day <= today,
      flag,
      due: deadlineDay,
      daysLeft,
      ruleSource: rules?.source,
      stamp: digest({
        clinic: clinic.id,
        note: r.noteId,
        account: r.accountId,
        revision: r.revision,
        local: r.local,
        localRevision: r.localRevision,
        report: r.reportId,
        flag,
        version: r.caseVersion,
        deadlineDay,
      }),
    };
  });
  const signed = page.filter((r) => r.signed && r.noteId);
  const reconcile = async (offset: number) => {
    const selection = signed.slice(offset, offset + 12);
    const { name, results } = await filingChecks(
      tx,
      actor,
      clinic,
      selection.map((r) => r.noteId),
    );
    const accounts = await tx.query(
      `SELECT id FROM private.visit_accounts WHERE physician_id=$1 AND practice_id=$2
     AND id=ANY($3::uuid[]) AND kind='claim' AND packet->>'partner'=$4 AND packet->>'account'=$5
     AND (packet->>'protocol' IS NULL OR packet->>'protocol'=$6)`,
      [
        actor.userId,
        clinic.id,
        selection.map((r) => r.accountId).filter(Boolean),
        contract?.partner ?? null,
        contract?.account ?? null,
        contract?.claimProtocol ?? null,
      ],
    );
    const current = new Set(accounts.rows.map((r) => r.id));
    return {
      name,
      offset,
      total: signed.length,
      rows: selection.map((r) => ({
        note: r.noteId,
        filing: results.get(r.noteId) ?? 'disabled',
        destination:
          r.kind === 'claim'
            ? current.has(r.accountId)
              ? 'partner'
              : 'changed'
            : r.localRevision
              ? 'ohip'
              : 'other',
      })),
    };
  };
  return {
    reconciliation: check ? await reconcile(check.offset) : undefined,
    denials: await denialHistory(tx, actor.userId, clinic.id),
    feeBook: bookSummary(book),
    paymentReminders: await paymentReminders({ tx, actor, clinic: clinic.id, today }),
    provider: batches[0] ?? null,
    submitted: batches.filter((b) => b.remaining > 0),
    generated: batches.filter((b) => b.status === 'generated'),
    practice: clinic.name,
    practiceId: clinic.id,
    staff: await roster(actor.userId, clinic.id, contract?.billingStaff ?? []),
    partner: contract?.name,
    claimProtocol: contract?.claimProtocol,
    statusUpdates: !!contract?.statusEndpoint && !!contract.tokenEnv && !!process.env[contract.tokenEnv],
    direct: !!contract?.endpoint && !!contract.tokenEnv && !!process.env[contract.tokenEnv],
    items,
    scheduled: scheduled
      .slice(0, 500)
      .map((a) => (a.changed ? { ...a, stage: null, accountId: null, reference: null, reason: null } : a)),
    more: rows.length > 500 || scheduled.length > 500,
  };
}
export function billingBoard(actor: Actor, raw: unknown) {
  const range = parse(
    z
      .object({
        from: z.iso.date(),
        through: z.iso.date(),
        reconcile: z
          .object({ practiceId: id, offset: z.int().min(0).max(499) })
          .strict()
          .optional(),
      })
      .strict()
      .refine((b) => b.from <= b.through && Date.parse(b.through) - Date.parse(b.from) <= 366 * 86400000),
    raw,
  );
  return practiceTransaction(
    actor,
    async (tx) => {
      const billing = await visits(tx, actor, range.from, range.through, range.reconcile);
      if (billing)
        await tx.query(
          `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,new_values) VALUES($1,$1,'view','visit_accounts',$2::jsonb)`,
          [actor.userId, JSON.stringify(range)],
        );
      return { billing };
    },
    { repeatableRead: true },
  );
}

export async function recoveryAction(actor: Actor, raw: unknown) {
  const b = parse(
    z
      .object({
        noteId: id,
        day: z.iso.date(),
        stamp: z.string().length(64),
        assignee: id.nullable(),
        close: z.boolean(),
      })
      .strict(),
    raw,
  );
  return practiceTransaction(actor, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['account:' + b.noteId]);
    await tx.query('SELECT id FROM private.visit_accounts WHERE physician_id=$1 AND note_id=$2 FOR UPDATE', [
      actor.userId,
      b.noteId,
    ]);
    await tx.query(
      'SELECT version FROM private.recovery_cases WHERE physician_id=$1 AND note_id=$2 FOR UPDATE',
      [actor.userId, b.noteId],
    );
    const board = await visits(tx, actor, b.day, b.day);
    const row = board?.items.find((item) => item.noteId === b.noteId);
    if (
      !board ||
      !row ||
      row.stamp !== b.stamp ||
      (!row.caseVersion &&
        (b.close ||
          !row.signed ||
          row.kind === 'invoice' ||
          row.model === 'shadow' ||
          !['missing', 'rejected', 'difference', 'stalled', 'amended'].includes(row.flag)))
    )
      throw new WorkflowError(409, 'Refresh this billing review before tracking a claim.');
    if (!b.close && b.assignee && !board.staff.some((s) => s.id === b.assignee))
      throw new WorkflowError(403, 'Select a current billing team member.');
    await tx.query(
      `INSERT INTO private.recovery_cases AS c(practice_id,physician_id,note_id,assignee_id,baseline,reason)
    VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT (physician_id,note_id,practice_id) DO UPDATE SET
      assignee_id=CASE WHEN $7 THEN c.assignee_id ELSE excluded.assignee_id END,
      acknowledged_at=CASE WHEN $7 THEN c.acknowledged_at ELSE NULL END,
      closed_at=CASE WHEN $7 THEN now() ELSE NULL END,version=c.version+1`,
      [board.practiceId, actor.userId, b.noteId, b.assignee, row.paid, row.flag, b.close],
    );
    await tx.query(
      `INSERT INTO public.audit_logs(physician_id,actor_id,patient_id,record_id,action,table_name,new_values)
     VALUES($1,$1,$2,$3,'update','recovery_cases',$4::jsonb)`,
      [
        actor.userId,
        row.patientId,
        b.noteId,
        JSON.stringify({ close: b.close, assignee: b.close ? row.assignedTo : b.assignee, flag: row.flag }),
      ],
    );
    return { saved: true };
  });
}
