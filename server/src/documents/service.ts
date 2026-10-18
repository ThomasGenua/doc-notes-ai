import { createHash } from 'node:crypto';
import { withActor, type Actor, type Executor } from '../db.js';
import { uuid } from '../instructions/shared.js';
import { extractDocument, DocumentTextError, OCR_LANGUAGES, MAX_PAGE_CHARACTERS, MAX_DOCUMENT_CHARACTERS, type ExtractedPage, type OcrLanguage } from './extract.js';
import { readOriginal, sourceIdentity } from './object.js';

export interface ReviewPage extends ExtractedPage { reviewedText?: string; included?: boolean; reviewed?: boolean }
export interface ReviewRow {
  id: string; document_id: string; patient_id: string; physician_id: string;
  source_path: string; source_etag: string; source_sha256: string | null;
  language: OcrLanguage; state: 'extracting' | 'draft' | 'approved' | 'failed';
  extraction_mode: 'auto' | 'ocr';
  version: number; pages: ReviewPage[]; failure: string | null; reviewed_at: Date | null; updated_at: Date;
}
interface DocumentRow { id: string; file_path: string; file_name: string; file_type: string | null; archived_at: Date | null }
const active = new Set<string>();
const STALE_MS = 6 * 60_000;

export function presentReview(row: ReviewRow | undefined) {
  return row ? {
    id: row.id, documentId: row.document_id, patientId: row.patient_id, version: row.version,
    state: row.state, pages: row.pages, language: row.language, extractionMode: row.extraction_mode, failure: row.failure,
    sourceHash: row.source_sha256, reviewedAt: row.reviewed_at, updatedAt: row.updated_at,
  } : null;
}

export function reviewedPages(raw: unknown, originals: readonly ReviewPage[], approving = true): ReviewPage[] {
  if (!Array.isArray(raw) || raw.length !== originals.length || !originals.length) {
    throw new DocumentTextError(400, 'Review every extracted page before approving.');
  }
  let characters = 0;
  const pages = originals.map((source, index) => {
    const page = raw[index] as Record<string, unknown> | null;
    if (!page || page.page !== source.page || typeof page.reviewed !== 'boolean' || (approving && page.reviewed !== true) || typeof page.included !== 'boolean'
        || typeof page.text !== 'string' || page.text.includes('\u0000') || page.text.length > MAX_PAGE_CHARACTERS) {
      throw new DocumentTextError(400, 'Review every page, its text and whether to include it.');
    }
    const text = page.text.trim();
    characters += text.length;
    return { ...source, reviewedText: text, included: page.included, reviewed: page.reviewed };
  });
  if (characters > MAX_DOCUMENT_CHARACTERS) throw new DocumentTextError(413, 'Reviewed text exceeds the document limit.');
  if (approving && !pages.some(page => page.included && page.reviewedText)) throw new DocumentTextError(400, 'Include at least one reviewed page with text.');
  return pages;
}

async function documentOnChart(tx: Executor, actor: Actor, patientId: string, documentId: string): Promise<DocumentRow> {
  const doc = (await tx.query<DocumentRow>(
    `SELECT d.id,d.file_path,d.file_name,d.file_type,p.archived_at FROM public.patient_documents d
      JOIN public.patients p ON p.id=d.patient_id
      WHERE d.id=$1 AND d.patient_id=$2 AND d.physician_id=$3 AND p.physician_id=$3 AND d.withdrawn_at IS NULL FOR SHARE OF d,p`,
    [documentId, patientId, actor.userId])).rows[0];
  if (!doc) throw new DocumentTextError(404, 'Document not found on this chart.');
  return doc;
}
const reviewFor = async (tx: Executor, actor: Actor, patientId: string, documentId: string) =>
  (await tx.query<ReviewRow>('SELECT * FROM public.document_text_reviews WHERE document_id=$1 AND patient_id=$2 AND physician_id=$3 FOR UPDATE',
    [documentId, patientId, actor.userId])).rows[0];
const allowWrite = (tx: Executor) => tx.query("SELECT set_config('app.document_text_write','on',true)");
async function audit(tx: Executor, actor: Actor, patientId: string, documentId: string, event: string, pages = 0) {
  await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
    VALUES($1,$1,'update','patient_documents',$2,$3,$4::jsonb)`,
  [actor.userId, documentId, patientId, JSON.stringify({ event, page_count: pages })]);
}

export async function documentTextAction(actor: Actor, action: string, body: Record<string, unknown>) {
  if (!['get', 'extract', 'save', 'approve', 'discard'].includes(action)) throw new DocumentTextError(400, 'Unknown document review action.');
  if (!uuid(body.patientId) || !uuid(body.documentId)) throw new DocumentTextError(400, 'Invalid document or chart reference.');
  const patientId = body.patientId, documentId = body.documentId;
  const doc = await withActor(actor, tx => documentOnChart(tx, actor, patientId, documentId));
  if (action !== 'get' && doc.archived_at) throw new DocumentTextError(409, 'Reactivate this chart before changing document review.');
  if (action === 'get') {
    return withActor(actor, async tx => {
      // The first authorization transaction has committed. Revalidate here
      // and hold the chart/document locks while resolving the returned path;
      // a concurrent reparent/delete must not expose a stale chart original.
      const currentDoc = await documentOnChart(tx, actor, patientId, documentId);
      const row = await reviewFor(tx, actor, patientId, documentId);
      const sourceChanged = Boolean(row && (row.source_path !== currentDoc.file_path || row.source_etag !== await sourceIdentity(currentDoc.file_path, actor.userId)));
      return { review: presentReview(row), sourceChanged, originalPath: currentDoc.file_path, originalType: currentDoc.file_type };
    });
  }
  if (action === 'extract') {
    if (typeof body.language !== 'string' || !Object.hasOwn(OCR_LANGUAGES, body.language)) throw new DocumentTextError(400, 'Choose a supported OCR language.');
    const mode = body.extractionMode ?? 'auto';
    if (mode !== 'auto' && mode !== 'ocr') throw new DocumentTextError(400, 'Invalid extraction mode.');
    if (active.has(documentId)) return withActor(actor, async tx => ({ review: presentReview(await reviewFor(tx, actor, patientId, documentId)), sourceChanged: false }));
    if (active.size >= 2) throw new DocumentTextError(503, 'Document extraction is busy. Try again shortly.');
    active.add(documentId);
    try {
      const etag = await sourceIdentity(doc.file_path, actor.userId);
      const claim = await withActor(actor, async tx => {
        const currentDoc = await documentOnChart(tx, actor, patientId, documentId);
        if (currentDoc.file_path !== doc.file_path || currentDoc.archived_at) throw new DocumentTextError(409, 'The source changed. Reload this chart.');
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`document-text:${documentId}`]);
        const prior = await reviewFor(tx, actor, patientId, documentId);
        const same = prior?.source_path === doc.file_path && prior.source_etag === etag && prior.language === body.language && prior.extraction_mode === mode;
        if (prior && same && (prior.state === 'draft' || prior.state === 'approved'
          || (prior.state === 'extracting' && Date.now() - prior.updated_at.getTime() < STALE_MS))) return { row: prior, run: false };
        await allowWrite(tx);
        const row = (await tx.query<ReviewRow>(`INSERT INTO public.document_text_reviews
          (document_id,physician_id,patient_id,source_path,source_etag,language,extraction_mode,state)
          VALUES($1,$2,$3,$4,$5,$6,$7,'extracting')
          ON CONFLICT(document_id) DO UPDATE SET source_path=EXCLUDED.source_path,source_etag=EXCLUDED.source_etag,
            language=EXCLUDED.language,extraction_mode=EXCLUDED.extraction_mode,state='extracting',version=document_text_reviews.version+1,
            pages='[]'::jsonb,source_sha256=NULL,reviewed_at=NULL,failure=NULL,updated_at=now() RETURNING *`,
        [documentId, actor.userId, patientId, doc.file_path, etag, body.language, mode])).rows[0]!;
        await audit(tx, actor, patientId, documentId, 'document_extraction_started');
        return { row, run: true };
      });
      if (claim.run) {
        // Commit the lease first. A process restart can retry an abandoned
        // job; no background job can approve its own text.
        void build(actor, claim.row).finally(() => active.delete(documentId));
      } else active.delete(documentId);
      return { review: presentReview(claim.row), sourceChanged: false };
    } catch (error) { active.delete(documentId); throw error; }
  }
  // Version counters restart after discard/re-extraction. Bind mutations to
  // the immutable review too, so a stale tab cannot approve another original
  // merely because its new extraction happens to reach the same version.
  if (!uuid(body.reviewId)) throw new DocumentTextError(400, 'A review identity is required.');
  if (!Number.isSafeInteger(body.version) || Number(body.version) < 1) throw new DocumentTextError(400, 'A review version is required.');
  const etag = action !== 'discard' ? await sourceIdentity(doc.file_path, actor.userId) : null;
  return withActor(actor, async tx => {
    const currentDoc = await documentOnChart(tx, actor, patientId, documentId);
    if (currentDoc.archived_at) throw new DocumentTextError(409, 'This chart is archived.');
    const row = await reviewFor(tx, actor, patientId, documentId);
    if (!row || row.id !== body.reviewId || row.version !== body.version) throw new DocumentTextError(409, 'Document review changed in another tab. Reload before continuing.');
    if (action === 'discard') {
      await tx.query('DELETE FROM public.document_text_reviews WHERE id=$1 AND physician_id=$2', [row.id, actor.userId]);
      await audit(tx, actor, patientId, documentId, 'document_extraction_discarded');
      return { review: null, sourceChanged: false };
    }
    if (row.state !== 'draft' || row.source_path !== currentDoc.file_path || row.source_etag !== etag) {
      throw new DocumentTextError(409, 'The source or review state changed. Extract and review the current original.');
    }
    const pages = reviewedPages(body.pages, row.pages, action === 'approve');
    await allowWrite(tx);
    const approved = (await tx.query<ReviewRow>(`UPDATE public.document_text_reviews SET pages=$3::jsonb,state=$4,
      reviewed_at=CASE WHEN $4='approved' THEN now() ELSE NULL END,version=version+1,updated_at=now() WHERE id=$1 AND physician_id=$2 RETURNING *`,
    [row.id, actor.userId, JSON.stringify(pages), action === 'approve' ? 'approved' : 'draft'])).rows[0]!;
    await audit(tx, actor, patientId, documentId, action === 'approve' ? 'document_text_approved' : 'document_text_draft_saved', pages.length);
    return { review: presentReview(approved), sourceChanged: false };
  });
}

async function build(actor: Actor, row: ReviewRow): Promise<void> {
  try {
    const bytes = await readOriginal(row.source_path, actor.userId, row.source_etag);
    const pages = await extractDocument(bytes, row.language, undefined, row.extraction_mode === 'ocr');
    if (await sourceIdentity(row.source_path, actor.userId) !== row.source_etag) throw new DocumentTextError(409, 'The document changed during extraction. Try again.');
    await withActor(actor, async tx => {
      await allowWrite(tx);
      const saved = await tx.query(`UPDATE public.document_text_reviews SET pages=$4::jsonb,source_sha256=$5,state='draft',
        version=version+1,updated_at=now() WHERE id=$1 AND physician_id=$2 AND version=$3 AND state='extracting' RETURNING id`,
      [row.id, actor.userId, row.version, JSON.stringify(pages), createHash('sha256').update(bytes).digest('hex')]);
      if (saved.rowCount) await audit(tx, actor, row.patient_id, row.document_id, 'document_extraction_ready', pages.length);
    });
  } catch (error) {
    const message = error instanceof DocumentTextError ? error.message : 'Document extraction could not be completed. Try again or review the original manually.';
    await withActor(actor, async tx => {
      await allowWrite(tx);
      await tx.query(`UPDATE public.document_text_reviews SET state='failed',failure=$4,version=version+1,updated_at=now()
        WHERE id=$1 AND physician_id=$2 AND version=$3 AND state='extracting'`, [row.id, actor.userId, row.version, message]);
    }).catch(() => { /* Deleted/reparented originals or an outage leave a safely retryable lease. */ });
  }
}
