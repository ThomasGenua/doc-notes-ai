import { createHash } from 'node:crypto';
import type { Express } from 'express';
import { authenticate } from '../middleware.js';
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
}
