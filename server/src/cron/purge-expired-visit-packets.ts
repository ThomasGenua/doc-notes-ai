import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { withoutActor } from '../db.js';
import { clinicalEndpoint, clinicalObject } from '../storage/config.js';
import { ownsKey } from '../storage/ownsKey.js';

/**
 * Deletes the stored object behind an expired visit packet.
 *
 * A stored packet's `expires_at` (server/migrations/0015_visit_packets.sql)
 * is set when the build finishes and is what GET /visit-packets/:id/download
 * checks before minting a URL -- but nothing removes the object itself once
 * that time passes, so it would otherwise sit in the bucket indefinitely.
 * This is that removal, same shape as purge-encounter-audio.ts: object
 * first, then the row, so a failure between the two leaves a row that no
 * longer resolves rather than an object nothing points at.
 *
 * The row survives as `status = 'expired'` rather than being deleted, so a
 * clinician's packet history stays a real history -- what was built, when,
 * and what it contained (the manifest, which carries no clinical text) --
 * even after the bytes are gone.
 */

const REGION = process.env.AWS_REGION ?? 'ca-central-1';
const endpoint = clinicalEndpoint();
const s3 = new S3Client(endpoint ? { region: REGION, endpoint, forcePathStyle: true } : { region: REGION });

const MAX_PER_RUN = 500;

interface ExpiredPacket {
  id: string;
  physician_id: string;
  object_key: string;
}

export interface PacketPurgeResult {
  purged: number;
  failed: number;
  dryRun: boolean;
  errors: string[];
}

export async function runVisitPacketPurge(options: { dryRun?: boolean } = {}): Promise<PacketPurgeResult> {
  const dryRun = options.dryRun ?? false;
  let purged = 0;
  let failed = 0;
  const errors: string[] = [];

  const expired = await withoutActor(async (tx) => {
    const { rows } = await tx.query<ExpiredPacket>(
      `SELECT id, physician_id, object_key
         FROM public.visit_packets
        WHERE status = 'ready' AND delivery = 'stored' AND object_key IS NOT NULL
          AND expires_at IS NOT NULL AND expires_at < now()
        LIMIT ${MAX_PER_RUN}`,
    );
    return rows;
  });

  if (dryRun) return { purged: expired.length, failed: 0, dryRun, errors: [] };

  for (const packet of expired) {
    // object_key is text set by this same code, never client input, but it is
    // still read back and acted on with bucket-wide credentials -- same
    // defence as every other job that does that (purge-encounter-audio.ts,
    // the visit-packet build and download routes).
    if (!ownsKey(packet.object_key, packet.physician_id)) {
      failed += 1;
      errors.push(`packet ${packet.id}: object_key is outside its physician's storage prefix; skipped`);
      continue;
    }
    try {
      await s3.send(new DeleteObjectCommand(clinicalObject(packet.object_key)));
      await withoutActor((tx) =>
        tx.query(`UPDATE public.visit_packets SET status = 'expired', object_key = NULL WHERE id = $1`, [packet.id]),
      );
      purged += 1;
    } catch (err) {
      failed += 1;
      errors.push(`packet ${packet.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { purged, failed, dryRun, errors: errors.slice(0, 20) };
}
