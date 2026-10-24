import { Router, type Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { withActor, type Actor } from '../db.js';
import {
  PacketError,
  PACKET_URL_TTL_SECONDS,
  INLINE_ATTACHMENT_LIMIT,
  INLINE_BYTES_LIMIT,
  buildPacket,
  deletePacketObject,
  previewPacketSources,
  signPacketDownload,
  storePacketObject,
  type BuiltPacket,
  type PacketSelection,
} from './visit-packet.js';

/**
 * The HTTP layer for visit packets: preview, build, poll, retry, download,
 * discard. `./visit-packet.ts` owns what goes in a packet and how it is
 * assembled; this file owns the visit_packets row's lifecycle and the
 * inline-vs-background delivery decision.
 *
 * INLINE VS BACKGROUND. Decided once, before any work starts, from a cheap
 * count/sum over the selected attachment ids -- never from the built zip's
 * actual size, which would mean doing the work before knowing whether to do
 * it synchronously. A small selection (at most INLINE_ATTACHMENT_LIMIT
 * attachments, at most INLINE_BYTES_LIMIT bytes of them) is built in the
 * request and returned as base64 in the response; nothing is written to
 * storage, so there is no download URL and nothing to expire. A larger
 * selection is queued, built by an in-process job, and the row moves
 * queued -> building -> ready|failed.
 *
 * ONE PROCESS RUNS A BUILD, same documented limitation as the audio index
 * (server/src/ai/audio-index.ts): the `inflight` guard below is this
 * process's memory, so a build started on one instance is invisible to
 * another beyond the row itself. A DELETE while a build is in progress is
 * refused rather than left to race the job's own final UPDATE.
 *
 * EVERY PACKET IS A ROW, immediately, whichever path it takes, so a
 * clinician's export history is complete even for packets fast enough to
 * never touch storage.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ATTEMPTS = 5;
const STORED_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_SELECTION_IDS = 200;

/** One build per packet id per process. */
const inflight = new Set<string>();

interface PacketRow {
  id: string;
  physician_id: string;
  note_id: string;
  patient_id: string | null;
  status: 'queued' | 'building' | 'ready' | 'failed' | 'expired';
  delivery: 'inline' | 'stored';
  attempts: number;
  failure: string | null;
  object_key: string | null;
  bytes: string | number | null;
  content_type: string | null;
  expires_at: string | null;
  manifest: BuiltPacket['manifest'] | null;
  selection: PacketSelection;
  created_at: string;
  updated_at: string;
  ready_at: string | null;
  download_count: number;
  last_downloaded_at: string | null;
}

function present(row: PacketRow) {
  return {
    id: row.id,
    noteId: row.note_id,
    status: row.status,
    delivery: row.delivery,
    attempts: row.attempts,
    failure: row.failure,
    bytes: row.bytes !== null ? Number(row.bytes) : null,
    expiresAt: row.expires_at,
    manifest: row.manifest,
    createdAt: row.created_at,
    readyAt: row.ready_at,
    downloadCount: row.download_count,
    canRetry: row.status === 'failed' && row.delivery === 'stored' && row.attempts < MAX_ATTEMPTS,
  };
}

async function physicianDisplayName(actor: Actor): Promise<string> {
  const { rows } = await withActor(actor, (tx) =>
    tx.query<{ full_name: string | null }>('SELECT full_name FROM public.profiles WHERE user_id = $1', [actor.userId]),
  );
  return rows[0]?.full_name?.trim() || actor.email;
}

function parseSelection(body: unknown): PacketSelection | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.includeNote !== 'boolean') return null;
  const ids = (value: unknown): string[] | null => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > MAX_SELECTION_IDS) return null;
    return value.every((x) => typeof x === 'string' && UUID.test(x)) ? (value as string[]) : null;
  };
  const addendumIds = ids(b.addendumIds);
  const instructionIds = ids(b.instructionIds);
  const attachmentIds = ids(b.attachmentIds);
  const letterIds = ids(b.letterIds);
  const completedFormIds = ids(b.completedFormIds);
  if (!addendumIds || !instructionIds || !attachmentIds || !letterIds || !completedFormIds) return null;
  return { includeNote: b.includeNote, addendumIds, instructionIds, attachmentIds, letterIds, completedFormIds };
}

/**
 * A download -- inline or a minted URL -- is the physician taking their own
 * chart data out of the system, recorded the same way patient record export
 * is (server/src/clinical/patient-export-data.ts): counts only, one row per
 * download, never clinical text.
 */
async function recordExport(actor: Actor, packetId: string, patientId: string | null, manifest: BuiltPacket['manifest']): Promise<void> {
  await withActor(actor, (tx) =>
    tx.query(
      `INSERT INTO public.audit_logs (physician_id, actor_id, action, table_name, record_id, patient_id, new_values)
       VALUES ($1, $1, 'export', 'visit_packets', $2, $3, $4::jsonb)`,
      [
        actor.userId,
        packetId,
        patientId,
        JSON.stringify({
          export_type: 'visit_packet_downloaded',
          included: manifest.included,
          excluded_count: manifest.excluded.length,
          draft_included: manifest.draftIncluded,
        }),
      ],
    ),
  );
}

async function readRow(actor: Actor, id: string): Promise<PacketRow | null> {
  const { rows } = await withActor(actor, (tx) =>
    tx.query<PacketRow>(`SELECT * FROM public.visit_packets WHERE id = $1 AND physician_id = $2`, [id, actor.userId]),
  );
  return rows[0] ?? null;
}

/**
 * Claims a queued row (atomically, so a retry cannot double-start a build
 * this process already has in flight) and runs it to ready or failed. Always
 * reads the selection back from the row rather than a caller-supplied copy,
 * so a retry and a first build share one code path.
 */
async function runBackgroundBuild(actor: Actor, physicianName: string, packetId: string): Promise<void> {
  if (inflight.has(packetId)) return;
  inflight.add(packetId);
  try {
    const claimed = await withActor(actor, async (tx) => {
      const { rows } = await tx.query<PacketRow>(
        `UPDATE public.visit_packets SET status = 'building', attempts = attempts + 1
           WHERE id = $1 AND physician_id = $2 AND status = 'queued' RETURNING *`,
        [packetId, actor.userId],
      );
      return rows[0] ?? null;
    });
    if (!claimed) return;

    let built: BuiltPacket;
    try {
      built = await buildPacket(actor, physicianName, claimed.note_id, claimed.selection);
    } catch (err) {
      const message = err instanceof PacketError ? err.message : 'The packet could not be built.';
      await withActor(actor, (tx) =>
        tx.query(`UPDATE public.visit_packets SET status = 'failed', failure = $2 WHERE id = $1`, [packetId, message]),
      );
      return;
    }

    const stored = await storePacketObject(actor.userId, packetId, built.zip);
    await withActor(actor, (tx) =>
      tx.query(
        `UPDATE public.visit_packets
            SET status = 'ready', manifest = $2::jsonb, object_key = $3, bytes = $4, content_type = 'application/zip',
                expires_at = now() + ($5 || ' milliseconds')::interval, ready_at = now()
          WHERE id = $1`,
        [packetId, JSON.stringify(built.manifest), stored.key, stored.bytes, String(STORED_TTL_MS)],
      ),
    );
  } catch {
    // buildPacket's own failures are already caught and recorded above; this
    // catches storePacketObject (S3) or the final UPDATE failing instead.
    await withActor(actor, (tx) =>
      tx.query(`UPDATE public.visit_packets SET status = 'failed', failure = $2 WHERE id = $1 AND status = 'building'`, [
        packetId,
        'The packet was built but could not be stored. Retry to try again.',
      ]),
    ).catch(() => undefined);
  } finally {
    inflight.delete(packetId);
  }
}

export function visitPacketRoutes(app: Express): void {
  const router = Router();

  /** What could go in the packet, for the selection dialog. */
  router.get('/visit-packets/sources', authenticate, async (request, response) => {
    const noteId = String((request.query as { noteId?: string }).noteId ?? '');
    if (!UUID.test(noteId)) return void response.status(400).json({ error: 'noteId is required' });
    try {
      const sources = await previewPacketSources(request.actor, noteId);
      return void response.json(sources);
    } catch (err) {
      if (err instanceof PacketError) return void response.status(err.status).json({ error: err.message });
      throw err;
    }
  });

  router.post('/visit-packets', authenticate, limiter(20, 60_000), async (request, response) => {
    const body = (request.body ?? {}) as { noteId?: string; selection?: unknown };
    if (!UUID.test(String(body.noteId))) return void response.status(400).json({ error: 'noteId is required' });
    const selection = parseSelection(body.selection);
    if (!selection) return void response.status(400).json({ error: 'Invalid selection' });
    const noteId = String(body.noteId);

    const note = await withActor(request.actor, async (tx) => {
      const { rows } = await tx.query<{ id: string; patient_id: string | null }>(
        `SELECT id, patient_id FROM public.patient_notes WHERE id = $1 AND physician_id = $2`,
        [noteId, request.actor.userId],
      );
      return rows[0] ?? null;
    });
    if (!note) return void response.status(404).json({ error: 'Note not found' });

    const estimate =
      selection.attachmentIds.length === 0
        ? { count: 0, bytes: 0 }
        : await withActor(request.actor, async (tx) => {
            const { rows } = await tx.query<{ count: string; bytes: string | null }>(
              `SELECT count(*)::text AS count, COALESCE(sum(file_size), 0)::text AS bytes
                 FROM public.patient_documents WHERE physician_id = $1 AND id = ANY($2::uuid[])`,
              [request.actor.userId, selection.attachmentIds],
            );
            return { count: Number(rows[0]?.count ?? 0), bytes: Number(rows[0]?.bytes ?? 0) };
          });
    const inline = estimate.count <= INLINE_ATTACHMENT_LIMIT && estimate.bytes <= INLINE_BYTES_LIMIT;
    const physicianName = await physicianDisplayName(request.actor);

    const row = await withActor(request.actor, async (tx) => {
      const { rows } = await tx.query<PacketRow>(
        `INSERT INTO public.visit_packets (physician_id, note_id, patient_id, selection, status, delivery)
         VALUES ($1, $2, $3, $4::jsonb, 'queued', $5) RETURNING *`,
        [request.actor.userId, noteId, note.patient_id, JSON.stringify(selection), inline ? 'inline' : 'stored'],
      );
      return rows[0]!;
    });

    if (!inline) {
      void runBackgroundBuild(request.actor, physicianName, row.id);
      return void response.status(202).json(present(row));
    }

    let built: BuiltPacket;
    try {
      built = await buildPacket(request.actor, physicianName, noteId, selection);
    } catch (err) {
      const isPacketError = err instanceof PacketError;
      const message = isPacketError ? (err as PacketError).message : 'The packet could not be built. Nothing partial was returned.';
      const status = isPacketError ? (err as PacketError).status : 500;
      if (!isPacketError) request.log.error({ err }, 'visit packet build failed');
      await withActor(request.actor, (tx) =>
        tx.query(`UPDATE public.visit_packets SET status = 'failed', failure = $2, attempts = attempts + 1 WHERE id = $1`, [row.id, message]),
      );
      return void response.status(status).json({ error: message });
    }

    const ready = await withActor(request.actor, async (tx) => {
      const { rows } = await tx.query<PacketRow>(
        `UPDATE public.visit_packets
            SET status = 'ready', manifest = $2::jsonb, bytes = $3, content_type = 'application/zip',
                ready_at = now(), attempts = attempts + 1, download_count = 1, last_downloaded_at = now()
          WHERE id = $1 RETURNING *`,
        [row.id, JSON.stringify(built.manifest), built.zip.length],
      );
      return rows[0]!;
    });
    await recordExport(request.actor, row.id, built.patientId, built.manifest);
    return void response.status(201).json({ ...present(ready), zipBase64: built.zip.toString('base64') });
  });

  router.get('/visit-packets/:id', authenticate, async (request, response) => {
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return void response.status(404).json({ error: 'Not found' });
    const row = await readRow(request.actor, id);
    if (!row) return void response.status(404).json({ error: 'Not found' });
    return void response.json(present(row));
  });

  router.post('/visit-packets/:id/retry', authenticate, limiter(10, 60_000), async (request, response) => {
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return void response.status(404).json({ error: 'Not found' });
    const row = await readRow(request.actor, id);
    if (!row) return void response.status(404).json({ error: 'Not found' });
    if (row.delivery !== 'stored') return void response.status(409).json({ error: 'Only a background packet can be retried' });
    if (row.status !== 'failed') return void response.status(409).json({ error: 'Only a failed packet can be retried' });
    if (row.attempts >= MAX_ATTEMPTS) return void response.status(409).json({ error: 'Retry limit reached. Start a new packet.' });

    const requeued = await withActor(request.actor, (tx) =>
      tx.query(`UPDATE public.visit_packets SET status = 'queued', failure = NULL WHERE id = $1 AND status = 'failed'`, [id]),
    );
    if (!requeued.rowCount) return void response.status(409).json({ error: 'Packet is no longer failed' });

    const physicianName = await physicianDisplayName(request.actor);
    void runBackgroundBuild(request.actor, physicianName, id);
    const fresh = await readRow(request.actor, id);
    return void response.status(202).json(present(fresh!));
  });

  router.get('/visit-packets/:id/download', authenticate, async (request, response) => {
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return void response.status(404).json({ error: 'Not found' });
    const row = await readRow(request.actor, id);
    if (!row) return void response.status(404).json({ error: 'Not found' });
    if (row.delivery !== 'stored') return void response.status(409).json({ error: 'This packet was returned inline and was not kept' });
    if (row.status !== 'ready' || !row.object_key) return void response.status(409).json({ error: 'Packet is not ready' });
    if (!row.expires_at || new Date(row.expires_at).getTime() <= Date.now()) {
      return void response.status(410).json({ error: 'This packet has expired. Build a new one.' });
    }

    const url = await signPacketDownload(row.object_key);
    await withActor(request.actor, (tx) =>
      tx.query(`UPDATE public.visit_packets SET download_count = download_count + 1, last_downloaded_at = now() WHERE id = $1`, [id]),
    );
    if (row.manifest) await recordExport(request.actor, id, row.patient_id, row.manifest);
    return void response.json({ url, expiresIn: PACKET_URL_TTL_SECONDS });
  });

  router.delete('/visit-packets/:id', authenticate, async (request, response) => {
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return void response.status(404).json({ error: 'Not found' });
    const row = await readRow(request.actor, id);
    if (!row) return void response.status(404).json({ error: 'Not found' });
    if (row.status === 'building') return void response.status(409).json({ error: 'A build is in progress and cannot be discarded yet' });
    if (row.object_key) {
      try {
        await deletePacketObject(row.object_key);
      } catch (err) {
        request.log.warn({ err }, 'visit-packet: could not delete stored object');
      }
    }
    await withActor(request.actor, (tx) => tx.query(`DELETE FROM public.visit_packets WHERE id = $1`, [id]));
    return void response.status(204).end();
  });

  app.use(router);
}
