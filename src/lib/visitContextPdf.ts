/**
 * Selectable text out of a PDF that is already on this machine, in the browser
 * only.
 *
 * What it deliberately does NOT do: no OCR (a scanned page has no text and is
 * reported as such, never as an empty "source"), no upload or fetch (the
 * document is opened from bytes, with no URL, so it cannot pull anything over
 * the network), and no form filling, scripts or attachments.
 *
 * Dynamic import on purpose: pdf.js is a large library and belongs in its own
 * chunk, exactly as PdfPagePreview.tsx loads it. The legacy build carries the
 * polyfills older Chromium needs, in the worker too.
 */
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

/** Same bound the pane already applies to lab imports and manual excerpts. */
export const MAX_EXCERPT_CHARS = 4_000;
const DEFAULT_MAX_PAGES = 40;
/** Fewer non-whitespace characters than this means nothing selectable was found. */
const MIN_TEXT_CHARS = 20;

export interface PdfExcerpt {
  /** Collapsed text, at most `maxChars`, pages separated by a blank line. */
  text: string;
  /** How many pages were read (not necessarily the document's page count). */
  pages: number;
  /** True if pages were skipped or characters were cut. */
  truncated: boolean;
  /** True when the PDF had no selectable text — likely a scan. */
  scanned: boolean;
}

type PdfModule = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
type PdfTask = ReturnType<PdfModule['getDocument']>;
type PdfDocument = Awaited<PdfTask['promise']>;

export async function extractPdfExcerpt(
  data: ArrayBuffer | Uint8Array,
  options?: { maxChars?: number; maxPages?: number },
): Promise<PdfExcerpt> {
  const maxChars = Math.max(0, options?.maxChars ?? MAX_EXCERPT_CHARS);
  const maxPages = Math.max(1, options?.maxPages ?? DEFAULT_MAX_PAGES);

  const pdfjs: PdfModule = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  // No `url`/`base64` option: the document can only read the bytes handed to it.
  const task: PdfTask = pdfjs.getDocument({ data: bytes, stopAtErrors: true });
  let doc: PdfDocument | undefined;
  try {
    doc = await task.promise;
    const pageCount = Math.min(doc.numPages, maxPages);
    const pageTexts: string[] = [];
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (text) pageTexts.push(text);
    }

    let text = pageTexts.join('\n\n');
    let truncated = doc.numPages > pageCount;
    if (text.length > maxChars) {
      text = text.slice(0, maxChars);
      truncated = true;
    }
    const scanned = text.replace(/\s+/g, '').length < MIN_TEXT_CHARS;

    return { text, pages: pageCount, truncated, scanned };
  } finally {
    // Both handles hold worker or document resources; release them even when a
    // page fails, and never let a cleanup error mask the original one.
    //
    // pdf.js 6 moved teardown to the loading task and dropped
    // PDFDocumentProxy.destroy(), so the document call is optional and this
    // stays correct on versions that still expose it.
    const documentHandle = doc as PdfDocument & { destroy?: () => Promise<void> };
    if (documentHandle?.destroy) {
      try {
        await documentHandle.destroy();
      } catch {
        // Already failing; nothing useful to add.
      }
    }
    try {
      await task.destroy();
    } catch {
      // Already failing; nothing useful to add.
    }
  }
}
