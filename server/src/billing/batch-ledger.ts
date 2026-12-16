import { createHash } from 'node:crypto';
import type { Actor, Executor } from '../db.js';
import {
  batchFileName,
  buildBatchFile,
  totalFeeCents,
  type OhipBatchInput,
  type OhipClaimInput,
} from './ohip.js';

// Both entry points hold the same physician lock, have validated every row,
// and pass ids and inputs in file order. The caller owns the transaction.
export async function persistBatch(
  tx: Executor,
  actor: Actor,
  provider: Omit<OhipBatchInput, 'batchDate' | 'batchSequence'>,
  claimIds: string[],
  inputs: OhipClaimInput[],
) {
  // Date and sequence from the same clock in the same statement.
  const { rows: seqRows } = await tx.query<{ next: number; batch_date: string }>(
    `SELECT COALESCE(MAX(batch_sequence), 0) + 1 AS next,
                  to_char((now() AT TIME ZONE 'America/Toronto')::date, 'YYYYMMDD') AS batch_date
             FROM public.ohip_claim_batches
            WHERE physician_id = $1 AND batch_date = (now() AT TIME ZONE 'America/Toronto')::date`,
    [actor.userId],
  );
  const batchSequence = Number(seqRows[0]?.next ?? 1);
  const batchDate = seqRows[0]!.batch_date;
  const batch: OhipBatchInput = { ...provider, batchDate, batchSequence };

  if (batchSequence > 9999 || inputs.reduce((n, c) => n + c.items.length, 0) > 9999)
    return { status: 400 as const, error: 'Batch sequence or service count exceeds the file limit.' };
  const content = buildBatchFile(batch, inputs);
  const sha256 = createHash('sha256').update(content, 'utf8').digest('hex');
  const fileName = batchFileName(batch);

  const { rows: batchRows } = await tx.query<{ id: string }>(
    `INSERT INTO public.ohip_claim_batches
             (physician_id, batch_date, batch_sequence, group_number, provider_number,
              specialty_code, moh_office_code, file_name, file_sha256, claim_count,
              total_fee_cents)
           VALUES ($1, (now() AT TIME ZONE 'America/Toronto')::date, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id`,
    [
      actor.userId,
      batchSequence,
      batch.groupNumber,
      batch.providerNumber,
      batch.specialtyCode,
      batch.mohOfficeCode,
      fileName,
      sha256,
      inputs.length,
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
    [batchId, claimIds, actor.userId],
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
      claimCount: inputs.length,
      totalFeeCents: totalFeeCents(inputs),
    },
  };
}
