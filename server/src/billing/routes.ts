import { createHash } from 'node:crypto';
import express, { type Express } from 'express';
import { authenticate, requireRecordAccess } from '../middleware.js';
import { withActor } from '../db.js';
import {
  batchFileName,
  buildBatchFile,
  totalFeeCents,
  validateBatch,
  validateClaim,
  type OhipBatchInput,
  type OhipClaimInput,
  type OhipServiceItem,
} from './ohip.js';
import {
  matchRemittanceLines,
  parseBatchEdit,
  parseRemittance,
  remittanceKind,
  type MatchableClaim,
  type RemittanceLine,
} from './remittance.js';

/**
 * The wire for OHIP claims. Everything here runs inside withActor so the
 * row-level policies stay underneath the registry checks, and the file never
 * contains a claim the actor could not read.
 *
 * Generating a file is not submitting it. MC EDT has no API this deployment
 * can call; the clinician downloads the file, uploads it through GO Secure,
 * and attests that upload on the batch — the same two-step honesty as the
 * EMR handoff ledger.
 */

interface ClaimRow {
  id: string;
  health_number: string;
  version_code: string;
  patient_dob: string;
  payment_program: 'HCP' | 'RMB';
  payee: 'P' | 'S';
  referring_provider_number: string;
  facility_number: string;
  admission_date: string | null;
  service_location: string;
  items: OhipServiceItem[];
  status: string;
}

function toClaimInput(row: ClaimRow): OhipClaimInput {
  return {
    healthNumber: row.health_number,
    versionCode: row.version_code,
    patientDob: row.patient_dob,
    paymentProgram: row.payment_program,
    payee: row.payee,
    referringProviderNumber: row.referring_provider_number || undefined,
    facilityNumber: row.facility_number || undefined,
    admissionDate: row.admission_date,
    serviceLocation: row.service_location || undefined,
    items: Array.isArray(row.items) ? row.items : [],
  };
}

export function billingRoutes(app: Express): void {
  // Pre-flight a claim the screen is editing. Validation only — nothing is
  // written, so a draft can be checked as it is typed.
  app.post('/billing/ohip/validate', authenticate, (req, res) => {
    const body = (req.body ?? {}) as { claim?: OhipClaimInput };
    if (!body.claim || typeof body.claim !== 'object') {
      return void res.status(400).json({ error: 'claim is required' });
    }
    res.json({ issues: validateClaim(body.claim) });
  });

  // Build the MC EDT file for a set of ready claims and open a batch ledger
  // row. The claims move ready → batched atomically with the ledger insert.
  app.post('/billing/ohip/batch', authenticate, async (req, res, next) => {
    try {
      const body = (req.body ?? {}) as {
        claimIds?: string[];
        provider?: Omit<OhipBatchInput, 'batchDate' | 'batchSequence'>;
      };
      const claimIds = Array.isArray(body.claimIds) ? body.claimIds : [];
      if (claimIds.length === 0) {
        return void res.status(400).json({ error: 'claimIds is required' });
      }
      if (claimIds.length > 500) {
        // The ministry caps batches; long before that, a 500-claim solo batch
        // is a symptom of something wrong, not a workload.
        return void res.status(400).json({ error: 'Too many claims for one batch (max 500)' });
      }
      const provider = body.provider;
      if (!provider) {
        return void res.status(400).json({ error: 'provider is required' });
      }

      // Provider fields are checked up front with a placeholder date; the real
      // batch date is the DATABASE's, read inside the transaction, so the file
      // header, the filename and the ledger row can never disagree across a
      // timezone boundary the way Node-local and Postgres CURRENT_DATE can.
      const providerIssues = validateBatch({ ...provider, batchDate: '20000101', batchSequence: 1 });
      if (providerIssues.length) {
        return void res.status(400).json({ error: providerIssues.join('; ') });
      }

      const result = await withActor(req.actor, async (tx) => {
        // One batch generation at a time per physician. Two overlapping calls
        // otherwise both read the same claims as ready and both file them —
        // a double bill — and both allocate the same batch sequence. The lock
        // is transaction-scoped and physician-scoped, so a busy multi-user
        // deployment serializes only within one clinician's own billing.
        await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1 || ':ohip-batch'))`, [
          req.actor.userId,
        ]);

        const { rows } = await tx.query<ClaimRow>(
          `SELECT id, health_number, version_code, patient_dob::text AS patient_dob,
                  payment_program, payee, referring_provider_number, facility_number,
                  admission_date::text AS admission_date, service_location, items, status
             FROM public.ohip_claims
            WHERE id = ANY($1) AND physician_id = $2
            ORDER BY created_at
              FOR UPDATE`,
          [claimIds, req.actor.userId],
        );
        if (rows.length !== claimIds.length) {
          return { status: 400 as const, error: 'One or more claims were not found' };
        }
        const notReady = rows.filter((r) => r.status !== 'ready');
        if (notReady.length) {
          return {
            status: 400 as const,
            error: `Only ready claims can be batched; ${notReady.length} are not`,
          };
        }

        const inputs = rows.map(toClaimInput);
        const claimIssues = inputs.flatMap((claim, i) =>
          validateClaim(claim).map((issue) => `Claim ${i + 1}: ${issue}`),
        );
        if (claimIssues.length) {
          return { status: 400 as const, error: claimIssues.join('; ') };
        }

        // Date and sequence from the same clock in the same statement.
        const { rows: seqRows } = await tx.query<{ next: number; batch_date: string }>(
          `SELECT COALESCE(MAX(batch_sequence), 0) + 1 AS next,
                  to_char(CURRENT_DATE, 'YYYYMMDD') AS batch_date
             FROM public.ohip_claim_batches
            WHERE physician_id = $1 AND batch_date = CURRENT_DATE`,
          [req.actor.userId],
        );
        const batchSequence = Number(seqRows[0]?.next ?? 1);
        const batchDate = seqRows[0]!.batch_date;
        const batch: OhipBatchInput = { ...provider, batchDate, batchSequence };

        const content = buildBatchFile(batch, inputs);
        const sha256 = createHash('sha256').update(content, 'utf8').digest('hex');
        const fileName = batchFileName(batch);

        const { rows: batchRows } = await tx.query<{ id: string }>(
          `INSERT INTO public.ohip_claim_batches
             (physician_id, batch_date, batch_sequence, group_number, provider_number,
              specialty_code, moh_office_code, file_name, file_sha256, claim_count,
              total_fee_cents)
           VALUES ($1, CURRENT_DATE, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id`,
          [
            req.actor.userId,
            batchSequence,
            batch.groupNumber,
            batch.providerNumber,
            batch.specialtyCode,
            batch.mohOfficeCode,
            fileName,
            sha256,
            rows.length,
            totalFeeCents(inputs),
          ],
        );
        const batchId = batchRows[0]!.id;

        // status = 'ready' repeated here even though every row was just read
        // as ready under FOR UPDATE: if this ever moves fewer rows than the
        // file names, the whole transaction — ledger row included — aborts
        // rather than leave a file on record that disagrees with the claims.
        const { rowCount } = await tx.query(
          `UPDATE public.ohip_claims
              SET status = 'batched', batch_id = $1
            WHERE id = ANY($2) AND physician_id = $3 AND status = 'ready'`,
          [batchId, claimIds, req.actor.userId],
        );
        if (rowCount !== claimIds.length) {
          throw new Error(
            `ohip batch ${batchId}: expected to move ${claimIds.length} claims, moved ${rowCount ?? 0}`,
          );
        }

        return {
          status: 200 as const,
          payload: {
            batchId,
            fileName,
            fileSha256: sha256,
            content,
            claimCount: rows.length,
            totalFeeCents: totalFeeCents(inputs),
          },
        };
      });

      if (result.status !== 200) {
        return void res.status(result.status).json({ error: result.error });
      }
      res.json(result.payload);
    } catch (err) {
      next(err);
    }
  });

  // The clinician's attestation that the file was uploaded through GO Secure.
  app.post('/billing/ohip/batch/:id/submitted', authenticate, async (req, res, next) => {
    try {
      const batchId = req.params.id;
      const done = await withActor(req.actor, async (tx) => {
        const { rowCount } = await tx.query(
          `UPDATE public.ohip_claim_batches
              SET status = 'submitted', submitted_at = now()
            WHERE id = $1 AND physician_id = $2 AND status = 'generated'`,
          [batchId, req.actor.userId],
        );
        if (!rowCount) return false;
        await tx.query(
          `UPDATE public.ohip_claims
              SET status = 'submitted'
            WHERE batch_id = $1 AND physician_id = $2 AND status = 'batched'`,
          [batchId, req.actor.userId],
        );
        return true;
      });
      if (!done) {
        return void res
          .status(404)
          .json({ error: 'Batch not found, not yours, or already submitted' });
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Import the ministry's answer: a batch edit report or a remittance advice.
  // The body is raw text because the real format is a file, not JSON-shaped
  // application state. The parser is the synthetic reader today; an unknown
  // header is refused outright rather than guessed at.
  app.post(
    '/billing/ohip/remittances',
    authenticate,
    requireRecordAccess,
    express.text({ type: ['text/plain', 'application/octet-stream'], limit: REMITTANCE_BODY_LIMIT }),
    async (req, res, next) => {
      try {
        const text = typeof req.body === 'string' ? req.body : '';
        if (!text.trim()) {
          return void res.status(400).json({ error: 'Remittance file is empty' });
        }

        let parsedDoc: {
          kind: 'ra' | 'batch_edit';
          period: string;
          lines: RemittanceLine[];
          warnings: string[];
        };
        try {
          const kind = remittanceKind(text);
          if (kind === 'ra') {
            const parsed = parseRemittance(text);
            parsedDoc = {
              kind,
              period: parsed.period,
              lines: parsed.lines,
              warnings: parsed.warnings,
            };
          } else {
            const parsed = parseBatchEdit(text);
            parsedDoc = {
              kind,
              period: parsed.period,
              lines: parsed.lines,
              warnings: parsed.warnings,
            };
          }
        } catch (err) {
          if (err instanceof Error && err.name === 'RemittanceFormatError') {
            return void res.status(400).json({ error: err.message });
          }
          throw err;
        }
        const { kind, period, lines, warnings } = parsedDoc;

        const sha256 = createHash('sha256').update(text, 'utf8').digest('hex');

        const result = await withActor(req.actor, async (tx) => {
          const healthNumbers = [...new Set(lines.map((line) => line.healthNumber))];
          let candidates: MatchableClaim[] = [];
          if (healthNumbers.length) {
            // Only a claim a file has named can appear on a remittance. Ready
            // or draft claims are not eligible to be matched by the ministry's
            // answer, even if their identity happens to line up.
            const { rows } = await tx.query<{
              id: string;
              health_number: string;
              items: OhipServiceItem[];
            }>(
              `SELECT id, health_number, items
                 FROM public.ohip_claims
                WHERE physician_id = $1
                  AND status IN ('batched', 'submitted', 'paid', 'rejected')
                  AND health_number = ANY($2)`,
              [req.actor.userId, healthNumbers],
            );
            candidates = rows.map((row) => ({
              id: row.id,
              healthNumber: row.health_number,
              items: Array.isArray(row.items) ? row.items : [],
            }));
          }

          const reconciled = matchRemittanceLines(lines, candidates);
          const lineCount = reconciled.length;
          const matchedCount = reconciled.filter((line) => line.matchStatus === 'matched').length;
          const unmatchedCount = reconciled.filter((line) => line.matchStatus === 'unmatched').length;
          const ambiguousCount = reconciled.filter((line) => line.matchStatus === 'ambiguous').length;

          const { rows: inserted } = await tx.query<{ id: string }>(
            `INSERT INTO public.ohip_remittances
               (physician_id, kind, file_sha256, period, line_count,
                matched_count, unmatched_count, ambiguous_count, imported_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $1)
             ON CONFLICT (physician_id, file_sha256) DO NOTHING
             RETURNING id`,
            [
              req.actor.userId,
              kind,
              sha256,
              period,
              lineCount,
              matchedCount,
              unmatchedCount,
              ambiguousCount,
            ],
          );

          if (inserted.length === 0) {
            // The same bytes for the same physician: return the original
            // counts, not a recomputation that could imply new lines arrived.
            const { rows: existing } = await tx.query<{
              id: string;
              line_count: number;
              matched_count: number;
              unmatched_count: number;
              ambiguous_count: number;
            }>(
              `SELECT id, line_count, matched_count, unmatched_count, ambiguous_count
                 FROM public.ohip_remittances
                WHERE physician_id = $1 AND file_sha256 = $2`,
              [req.actor.userId, sha256],
            );
            const row = existing[0];
            return {
              imported: false,
              remittanceId: row?.id ?? null,
              kind,
              period,
              lineCount: row?.line_count ?? lineCount,
              matchedCount: row?.matched_count ?? matchedCount,
              unmatchedCount: row?.unmatched_count ?? unmatchedCount,
              ambiguousCount: row?.ambiguous_count ?? ambiguousCount,
              warnings,
            };
          }

          const remittanceId = inserted[0]!.id;
          if (reconciled.length) {
            // One statement regardless of file size. jsonb_to_recordset keeps
            // the parameter count fixed; a values list would hit Postgres's
            // parameter ceiling on a large month.
            const records = reconciled.map((line) => ({
              claim_id: line.claimId,
              health_number: line.healthNumber,
              service_date: line.serviceDate,
              fee_code: line.feeCode,
              submitted_cents: line.submittedCents,
              paid_cents: line.paidCents,
              adjustment_cents: line.adjustmentCents,
              rejection_code: line.rejectionCode ?? null,
              rejection_text: line.rejectionText ?? null,
              match_status: line.matchStatus,
            }));
            await tx.query(
              `INSERT INTO public.ohip_remittance_lines
                 (remittance_id, physician_id, claim_id, health_number, service_date,
                  fee_code, submitted_cents, paid_cents, adjustment_cents,
                  rejection_code, rejection_text, match_status)
               SELECT $1, $2, l.claim_id, l.health_number, l.service_date,
                      l.fee_code, l.submitted_cents, l.paid_cents, l.adjustment_cents,
                      l.rejection_code, l.rejection_text, l.match_status
                 FROM jsonb_to_recordset($3::jsonb) AS l(
                   claim_id uuid, health_number text, service_date date, fee_code text,
                   submitted_cents bigint, paid_cents bigint, adjustment_cents bigint,
                   rejection_code text, rejection_text text, match_status text)`,
              [
                remittanceId,
                req.actor.userId,
                JSON.stringify(records),
              ],
            );
          }

          return {
            imported: true,
            remittanceId,
            kind,
            period,
            lineCount,
            matchedCount,
            unmatchedCount,
            ambiguousCount,
            warnings,
          };
        });

        res.json(result);
      } catch (err) {
        if (err instanceof Error && err.name === 'RemittanceFormatError') {
          return void res.status(400).json({ error: err.message });
        }
        next(err);
      }
    },
  );

  // The read side: period totals, unmatched/ambiguous lines, rejection codes,
  // and signed visits in the period that never became a claim. Additive only;
  // ohip_claims amounts and statuses are not touched.
  app.get('/billing/ohip/reconciliation', authenticate, requireRecordAccess, async (req, res, next) => {
    try {
      const period = typeof req.query.period === 'string' ? req.query.period : '';
      if (!/^\d{4}(0[1-9]|1[0-2])$/.test(period)) {
        return void res.status(400).json({ error: 'period is required as YYYYMM' });
      }

      const payload = await withActor(req.actor, async (tx) => {
        const { rows: totalsRows } = await tx.query<{
          submitted_cents: string | null;
          paid_cents: string | null;
          rejected_cents: string | null;
          adjustment_cents: string | null;
          line_count: number;
          matched_count: number;
          unmatched_count: number;
          ambiguous_count: number;
        }>(
          `SELECT COALESCE(sum(l.submitted_cents), 0)::bigint AS submitted_cents,
                  COALESCE(sum(l.paid_cents), 0)::bigint AS paid_cents,
                  COALESCE(sum(l.submitted_cents) FILTER (WHERE l.rejection_code IS NOT NULL), 0)::bigint AS rejected_cents,
                  COALESCE(sum(l.adjustment_cents), 0)::bigint AS adjustment_cents,
                  count(*)::int AS line_count,
                  count(*) FILTER (WHERE l.match_status = 'matched')::int AS matched_count,
                  count(*) FILTER (WHERE l.match_status = 'unmatched')::int AS unmatched_count,
                  count(*) FILTER (WHERE l.match_status = 'ambiguous')::int AS ambiguous_count
             FROM public.ohip_remittance_lines l
             JOIN public.ohip_remittances r ON r.id = l.remittance_id
            WHERE l.physician_id = $1 AND r.physician_id = $1 AND r.period = $2`,
          [req.actor.userId, period],
        );
        const totals = totalsRows[0]!;

        const { rows: lineRows } = await tx.query<ReconciliationLineRow>(
          `SELECT l.id, l.claim_id, l.health_number, l.service_date::text AS service_date,
                  l.fee_code, l.submitted_cents, l.paid_cents, l.adjustment_cents,
                  l.rejection_code, l.rejection_text, l.match_status, l.created_at
             FROM public.ohip_remittance_lines l
             JOIN public.ohip_remittances r ON r.id = l.remittance_id
            WHERE l.physician_id = $1 AND r.physician_id = $1 AND r.period = $2
            ORDER BY l.created_at, l.id`,
          [req.actor.userId, period],
        );
        const lineView = lineRows.map(toReconciliationLine);

        const { rows: codeRows } = await tx.query<{
          code: string;
          count: number;
          submitted_cents: string | null;
        }>(
          `SELECT l.rejection_code AS code, count(*)::int AS count,
                  COALESCE(sum(l.submitted_cents), 0)::bigint AS submitted_cents
             FROM public.ohip_remittance_lines l
             JOIN public.ohip_remittances r ON r.id = l.remittance_id
            WHERE l.physician_id = $1 AND r.physician_id = $1 AND r.period = $2
              AND l.rejection_code IS NOT NULL
            GROUP BY l.rejection_code
            ORDER BY count DESC, l.rejection_code`,
          [req.actor.userId, period],
        );

        // Signed notes in the month with no claim at all. The period is the
        // billing month, not a rolling window: a reconciliation answers for
        // the remittance it imported.
        const { rows: unbilledRows } = await tx.query<{
          note_id: string;
          patient_id: string;
          signed_at: Date;
        }>(
          `SELECT n.id AS note_id, n.patient_id, n.signed_at
             FROM public.patient_notes n
            WHERE n.physician_id = $1
              AND n.patient_id IS NOT NULL
              AND n.signed_at >= make_date(substr($2, 1, 4)::int, substr($2, 5, 2)::int, 1)
              AND n.signed_at < make_date(substr($2, 1, 4)::int, substr($2, 5, 2)::int, 1) + interval '1 month'
              AND NOT EXISTS (
                SELECT 1 FROM public.ohip_claims c
                 WHERE c.note_id = n.id AND c.physician_id = $1)
            ORDER BY n.signed_at`,
          [req.actor.userId, period],
        );

        const notMatched = lineView.filter((line) => line.matchStatus !== 'matched');
        return {
          period,
          totals: {
            submittedCents: Number(totals.submitted_cents ?? 0),
            paidCents: Number(totals.paid_cents ?? 0),
            rejectedCents: Number(totals.rejected_cents ?? 0),
            adjustedCents: Number(totals.adjustment_cents ?? 0),
          },
          counts: {
            lines: totals.line_count,
            matched: totals.matched_count,
            unmatched: totals.unmatched_count,
            ambiguous: totals.ambiguous_count,
          },
          lines: lineView,
          unmatchedLines: notMatched.filter((line) => line.matchStatus === 'unmatched'),
          ambiguousLines: notMatched.filter((line) => line.matchStatus === 'ambiguous'),
          topRejectionCodes: codeRows.map((row) => ({
            code: row.code,
            count: row.count,
            submittedCents: Number(row.submitted_cents ?? 0),
          })),
          signedUnbilled: {
            count: unbilledRows.length,
            notes: unbilledRows.map((row) => ({
              noteId: row.note_id,
              patientId: row.patient_id,
              signedAt: row.signed_at instanceof Date ? row.signed_at.toISOString() : String(row.signed_at),
            })),
          },
        };
      });

      res.json(payload);
    } catch (err) {
      next(err);
    }
  });
}

/** A raw file, not a scan. 2 MB is many months of one practice's lines. */
const REMITTANCE_BODY_LIMIT = '2mb';

interface ReconciliationLineRow {
  id: string;
  claim_id: string | null;
  health_number: string;
  service_date: string;
  fee_code: string;
  submitted_cents: string | number;
  paid_cents: string | number;
  adjustment_cents: string | number;
  rejection_code: string | null;
  rejection_text: string | null;
  match_status: 'matched' | 'unmatched' | 'ambiguous';
  created_at: Date;
}

function toReconciliationLine(row: ReconciliationLineRow) {
  return {
    id: row.id,
    claimId: row.claim_id,
    healthNumber: row.health_number,
    serviceDate: row.service_date,
    feeCode: row.fee_code,
    submittedCents: Number(row.submitted_cents),
    paidCents: Number(row.paid_cents),
    adjustmentCents: Number(row.adjustment_cents),
    rejectionCode: row.rejection_code,
    rejectionText: row.rejection_text,
    matchStatus: row.match_status,
  };
}
