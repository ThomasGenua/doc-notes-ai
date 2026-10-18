import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Actor, Executor } from '../db.js';
import { uuid } from '../instructions/shared.js';
import { documentFormat, DocumentTextError, MAX_DOCUMENT_BYTES, MAX_DOCUMENT_PAGES, pdfPageCount, runTool, type ToolRunner } from './extract.js';

export interface DocumentPageImage { bytes: Buffer; contentType: 'image/png' | 'image/jpeg' }
interface PreviewScope {
  id: string; version: number; state: string; source_path: string; source_etag: string;
  source_sha256: string | null; document_path: string; pages: Array<{ page: number }>;
}
interface PreviewDependencies {
  identity: (path: string, physicianId: string) => Promise<string>;
  read: (path: string, physicianId: string, etag: string) => Promise<Buffer>;
  render: (bytes: Buffer, page: number, signal: AbortSignal) => Promise<DocumentPageImage>;
}
let activePreviews = 0;
const MAX_ACTIVE_PREVIEWS = 2;
const MAX_PREVIEW_EDGE = 1800;

function checkDeadline(signal: AbortSignal): void {
  if (signal.aborted) throw new DocumentTextError(422, 'Original page preview took too long. Try again or open the original document.');
}

/** Render only one original page. No PDF scripts or browser PDF plugin are needed. */
export async function renderOriginalPage(bytes: Buffer, page: number, runner: ToolRunner = runTool,
  signal: AbortSignal = AbortSignal.timeout(45_000), maxEdge = MAX_PREVIEW_EDGE): Promise<DocumentPageImage> {
  // Internal callers may request a sharper static chart copy (3300 pixels is
  // 300 dpi on letter paper). Never accept an unbounded client-supplied size.
  if (!Number.isSafeInteger(maxEdge) || maxEdge < 1 || maxEdge > 3600) throw new DocumentTextError(400, 'Unsupported rendering size.');
  if (!Number.isSafeInteger(page) || page < 1 || page > MAX_DOCUMENT_PAGES) throw new DocumentTextError(400, 'Choose a valid original page.');
  checkDeadline(signal);
  const format = documentFormat(bytes);
  if (format !== 'pdf') {
    if (page !== 1) throw new DocumentTextError(400, 'An image original has one page.');
    return { bytes, contentType: format === 'png' ? 'image/png' : 'image/jpeg' };
  }
  const folder = await mkdtemp(join(tmpdir(), 'gptdoc-preview-'));
  try {
    const input = join(folder, 'original.pdf'), prefix = join(folder, 'page');
    await writeFile(input, bytes, { mode: 0o600 });
    const info = await runner('pdfinfo', [input], signal);
    checkDeadline(signal);
    const count = pdfPageCount(info);
    if (/^Encrypted:\s+yes/m.test(info)) throw new DocumentTextError(422, 'Unlock the PDF before previewing its pages.');
    if (page > count) throw new DocumentTextError(400, 'This original does not contain that page.');
    await runner('pdftoppm', ['-f', String(page), '-l', String(page), '-singlefile', '-scale-to', String(maxEdge), '-png', input, prefix], signal);
    checkDeadline(signal);
    const output = `${prefix}.png`;
    const size = (await stat(output)).size;
    if (!size || size > MAX_DOCUMENT_BYTES) throw new DocumentTextError(413, 'Original page preview exceeds the image limit.');
    const image = await readFile(output);
    if (image.length !== size || documentFormat(image) !== 'png'
      || image.readUInt32BE(16) > maxEdge || image.readUInt32BE(20) > maxEdge) {
      throw new DocumentTextError(413, 'Original page preview exceeds the image limit.');
    }
    return { bytes: image, contentType: 'image/png' };
  } catch (error) {
    if (error instanceof DocumentTextError) throw error;
    // Never return native stderr, file paths, document content or parser errors.
    throw new DocumentTextError(422, 'Original page preview could not be rendered. Open the original document or try a smaller, unencrypted file.');
  } finally {
    // Exact freshly-created private scratch path; never a user source path.
    // Keep the concurrency slot until all subprocesses and this cleanup settle.
    await rm(folder, { recursive: true, force: true });
  }
}

async function scope(tx: Executor, actor: Actor, patientId: string, documentId: string): Promise<PreviewScope> {
  await tx.query("SET LOCAL lock_timeout='3s'");
  await tx.query("SET LOCAL statement_timeout='5s'");
  const row = (await tx.query<PreviewScope>(`SELECT r.id,r.version,r.state,r.source_path,r.source_etag,r.source_sha256,r.pages,d.file_path AS document_path
    FROM public.patient_documents d JOIN public.patients p ON p.id=d.patient_id
    JOIN public.document_text_reviews r ON r.document_id=d.id AND r.patient_id=p.id
    WHERE d.id=$1 AND d.patient_id=$2 AND d.physician_id=$3 AND p.physician_id=$3 AND r.physician_id=$3
    FOR SHARE OF d,p,r`, [documentId, patientId, actor.userId])).rows[0];
  if (!row) throw new DocumentTextError(404, 'Document review not found on this chart.');
  return row;
}
function checkScope(row: PreviewScope, reviewId: string, version: number, page: number): void {
  if (row.id !== reviewId || row.version !== version || !['draft', 'approved'].includes(row.state)
    || row.document_path !== row.source_path || !row.source_etag || !row.source_sha256 || !/^[a-f0-9]{64}$/.test(row.source_sha256)) {
    throw new DocumentTextError(409, 'The original or document review changed. Reload before previewing a page.');
  }
  if (!Array.isArray(row.pages) || !row.pages.some(part => part?.page === page)) throw new DocumentTextError(400, 'Choose a page from this document review.');
}

/**
 * Storage calls have their existing 10/15s caps. A shared 60s processing budget
 * cancels native work and is checked after every storage stage; any in-flight
 * bounded call is awaited, not raced and abandoned. No paid provider is used.
 * `deliver` is invoked while final chart/document/review share locks are held,
 * so a concurrent reparent/discard cannot slip between the final check and send.
 */
export async function documentPagePreview(actor: Actor, body: Record<string, unknown>,
  deliver: (image: DocumentPageImage) => void = () => {}, overrides: Partial<PreviewDependencies> = {}): Promise<DocumentPageImage> {
  if (!uuid(body.patientId) || !uuid(body.documentId) || !uuid(body.reviewId)
    || !Number.isSafeInteger(body.version) || Number(body.version) < 1
    || !Number.isSafeInteger(body.page) || Number(body.page) < 1 || Number(body.page) > MAX_DOCUMENT_PAGES) {
    throw new DocumentTextError(400, 'Choose a valid chart, document review and original page.');
  }
  if (activePreviews >= MAX_ACTIVE_PREVIEWS) throw new DocumentTextError(503, 'Original page preview is busy. Try again shortly.');
  activePreviews++;
  const signal = AbortSignal.timeout(60_000);
  try {
    const { withActor } = await import('../db.js');
    const objects = await import('./object.js');
    const dependencies: PreviewDependencies = { identity: objects.sourceIdentity, read: objects.readOriginal,
      render: (bytes, page, budget) => renderOriginalPage(bytes, page, runTool, AbortSignal.any([budget, AbortSignal.timeout(45_000)])), ...overrides };
    const patientId = body.patientId, documentId = body.documentId, reviewId = body.reviewId;
    const version = Number(body.version), page = Number(body.page);
    const captured = await withActor(actor, async tx => {
      const row = await scope(tx, actor, patientId, documentId);
      checkScope(row, reviewId, version, page);
      return row;
    });
    checkDeadline(signal);
    if (await dependencies.identity(captured.source_path, actor.userId) !== captured.source_etag) throw new DocumentTextError(409, 'The original changed. Reload before previewing a page.');
    checkDeadline(signal);
    const bytes = await dependencies.read(captured.source_path, actor.userId, captured.source_etag);
    checkDeadline(signal);
    if (createHash('sha256').update(bytes).digest('hex') !== captured.source_sha256) throw new DocumentTextError(409, 'The original changed. Reload before previewing a page.');
    const image = await dependencies.render(bytes, page, signal);
    checkDeadline(signal);
    return await withActor(actor, async tx => {
      const current = await scope(tx, actor, patientId, documentId);
      checkScope(current, reviewId, version, page);
      if (current.source_path !== captured.source_path || current.source_etag !== captured.source_etag || current.source_sha256 !== captured.source_sha256
        || await dependencies.identity(current.source_path, actor.userId) !== current.source_etag) {
        throw new DocumentTextError(409, 'The original changed. Reload before previewing a page.');
      }
      checkDeadline(signal);
      deliver(image);
      return image;
    });
  } finally { activePreviews--; }
}
