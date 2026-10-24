import { withActor, type Actor } from '../db.js';
import { uuid } from '../instructions/shared.js';
import { DocumentTextError } from './extract.js';
import { sourceIdentity } from './object.js';

export const QUEUE_FILTERS = ['all', 'not_started', 'draft', 'extracting', 'failed', 'approved'] as const;
interface QueueRow {
  id: string; patient_id: string; first_name: string; last_name: string; file_name: string;
  file_path: string; uploaded_at: Date; cursor_uploaded_at: string; archived_at: Date | null;
  review_id: string | null; version: number | null; state: string | null;
  source_path: string | null; source_etag: string | null; updated_at: Date | null;
}
function cursorTime(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    || !Number.isFinite(Date.parse(value)) || Number(value.slice(0, 4)) < 1) return false;
  const day = value.slice(0, 10);
  return new Date(`${day}T00:00:00.000Z`).toISOString().slice(0, 10) === day;
}
export function queueInput(body: Record<string, unknown>) {
  const filter = body.filter ?? 'all';
  if (!QUEUE_FILTERS.includes(filter as typeof QUEUE_FILTERS[number])) throw new DocumentTextError(400, 'Invalid document queue filter.');
  const cursor = body.cursor;
  if (cursor !== undefined && (!cursor || typeof cursor !== 'object'
    || !uuid((cursor as Record<string, unknown>).id)
    || !cursorTime((cursor as Record<string, unknown>).uploadedAt))) {
    throw new DocumentTextError(400, 'Invalid document queue cursor.');
  }
  if (body.verifySources !== undefined && typeof body.verifySources !== 'boolean') throw new DocumentTextError(400, 'Invalid source verification option.');
  return { filter, cursor: cursor as { id: string; uploadedAt: string } | undefined, verify: body.verifySources === true };
}

/** Metadata only. Opening a queue row never approves text or starts extraction. */
export async function documentReviewQueue(actor: Actor, body: Record<string, unknown>) {
  const { filter, cursor, verify } = queueInput(body);
  const rows = await withActor(actor, async tx => (await tx.query<QueueRow>(`
    SELECT d.id,d.patient_id,p.first_name,p.last_name,d.file_name,d.file_path,d.uploaded_at,p.archived_at,
      to_char(d.uploaded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_uploaded_at,
      r.id AS review_id,r.version,r.state,r.source_path,r.source_etag,r.updated_at
    FROM public.patient_documents d JOIN public.patients p ON p.id=d.patient_id
    LEFT JOIN public.document_text_reviews r ON r.document_id=d.id AND r.patient_id=p.id AND r.physician_id=$1
    WHERE d.physician_id=$1 AND p.physician_id=$1
      AND (d.file_type IN ('application/pdf','image/png','image/jpeg') OR d.file_name ~* '\\.(pdf|png|jpe?g)$')
      AND ($2::text='all' OR coalesce(r.state,'not_started')=$2)
      AND ($3::timestamptz IS NULL OR (d.uploaded_at,d.id)<($3::timestamptz,$4::uuid))
    ORDER BY d.uploaded_at DESC,d.id DESC LIMIT 21`,
  [actor.userId, filter, cursor?.uploadedAt ?? null, cursor?.id ?? null])).rows);
  let page = rows.slice(0, 20);
  const last = page.at(-1);
  // At most three concurrent HEADs and twenty bounded storage requests. Never
  // claim a stored approval is current when an original was not checked.
  const checked = new Map<string, 'current' | 'changed' | 'unavailable'>();
  if (verify) {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(3, page.length) }, async () => {
      while (next < page.length) {
        const row = page[next++]!;
        if (!row.review_id) continue;
        try {
          checked.set(row.id, row.source_path === row.file_path && row.source_etag === await sourceIdentity(row.file_path, actor.userId) ? 'current' : 'changed');
        } catch { checked.set(row.id, 'unavailable'); }
      }
    }));
    // Source checking involved network waits. Do not return a row whose
    // chart ownership or review identity changed while those waits ran.
    const current = await withActor(actor, async tx => (await tx.query<{ id: string; patient_id: string; file_path: string; review_id: string | null; version: number | null }>(`
      SELECT d.id,d.patient_id,d.file_path,r.id AS review_id,r.version FROM public.patient_documents d
      JOIN public.patients p ON p.id=d.patient_id
      LEFT JOIN public.document_text_reviews r ON r.document_id=d.id AND r.patient_id=p.id AND r.physician_id=$1
      WHERE d.id=ANY($2::uuid[]) AND d.physician_id=$1 AND p.physician_id=$1 FOR SHARE OF d,p`, [actor.userId, page.map(row => row.id)])).rows);
    page = page.filter(row => current.some(now => now.id === row.id && now.patient_id === row.patient_id && now.file_path === row.file_path && now.review_id === row.review_id && now.version === row.version));
  }
  return {
    items: page.map(row => ({
      id: row.id, patientId: row.patient_id, patientName: `${row.first_name} ${row.last_name}`,
      fileName: row.file_name, uploadedAt: row.uploaded_at, archived: Boolean(row.archived_at),
      reviewId: row.review_id, version: row.version, state: row.state ?? 'not_started',
      sourceStatus: checked.get(row.id) ?? 'unchecked',
      abandoned: row.state === 'extracting' && Boolean(row.updated_at && Date.now() - row.updated_at.getTime() >= 6 * 60_000),
    })),
    // A JS Date loses PostgreSQL microseconds and could skip uploads within
    // the cursor's millisecond. Keep the exact ordering key for pagination.
    nextCursor: rows.length > 20 && last ? { id: last.id, uploadedAt: last.cursor_uploaded_at } : null,
    verifiedAt: verify ? new Date().toISOString() : null,
    scope: 'physician-owned documents; approvals and source checks are revalidated when opened',
  };
}
