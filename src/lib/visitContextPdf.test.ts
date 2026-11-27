import { beforeEach, describe, expect, it, vi } from 'vitest';

// Same engine mock as PdfPagePreview.test.tsx: the real pdf.js needs a worker
// and a DOM, while the extraction contract is what this file pins.
const engine = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({ GlobalWorkerOptions: {}, getDocument: engine.getDocument }));

import { extractPdfExcerpt, MAX_EXCERPT_CHARS } from './visitContextPdf';

interface FakeDocument {
  numPages: number;
  getPage: (page: number) => Promise<{ getTextContent: () => Promise<{ items: unknown[] }> }>;
  destroy: ReturnType<typeof vi.fn>;
}

/** A document whose pages carry the given strings as separate text items. */
function fakeDocument(pages: string[][], numPages = pages.length) {
  const destroy = vi.fn().mockResolvedValue(undefined);
  const document: FakeDocument = {
    numPages,
    destroy,
    getPage: async (pageNumber: number) => ({
      getTextContent: async () => ({ items: (pages[pageNumber - 1] ?? []).map((str) => ({ str })) }),
    }),
  };
  const taskDestroy = vi.fn().mockResolvedValue(undefined);
  engine.getDocument.mockReturnValue({ promise: Promise.resolve(document), destroy: taskDestroy });
  return { document, destroy, taskDestroy };
}

beforeEach(() => engine.getDocument.mockReset());

describe('PDF text extraction', () => {
  it('joins text items in order and keeps pages apart', async () => {
    const { destroy, taskDestroy } = fakeDocument([['Chest', 'clear.'], ['Impression:', 'no', 'acute', 'finding.']]);
    const result = await extractPdfExcerpt(new Uint8Array([1, 2, 3]));

    expect(result.text).toBe('Chest clear.\n\nImpression: no acute finding.');
    expect(result.pages).toBe(2);
    expect(result.scanned).toBe(false);
    expect(result.truncated).toBe(false);
    expect(destroy).toHaveBeenCalledOnce();
    expect(taskDestroy).toHaveBeenCalledOnce();
  });

  it('cuts to exactly maxChars and flags the excerpt truncated', async () => {
    fakeDocument([['alpha '.repeat(20)]]);
    const result = await extractPdfExcerpt(new Uint8Array([1]), { maxChars: 12 });

    expect(result.text).toHaveLength(12);
    expect(result.text).toBe('alpha alpha ');
    expect(result.truncated).toBe(true);
  });

  it('flags truncation when the page cap skips pages', async () => {
    fakeDocument([['First page text here.'], ['Second page text here.'], ['Third page text here.']]);
    const result = await extractPdfExcerpt(new Uint8Array([1]), { maxPages: 2 });

    expect(result.text).toBe('First page text here.\n\nSecond page text here.');
    expect(result.pages).toBe(2);
    expect(result.truncated).toBe(true);
    expect(result.scanned).toBe(false);
  });

  it('reports a document with no text items as scanned and empty', async () => {
    fakeDocument([[], []]);
    const result = await extractPdfExcerpt(new Uint8Array([1]));

    expect(result.text).toBe('');
    expect(result.scanned).toBe(true);
    expect(result.truncated).toBe(false);
  });

  it('propagates a getDocument rejection so the pane can show plain copy', async () => {
    engine.getDocument.mockReturnValue({ destroy: vi.fn().mockResolvedValue(undefined), promise: Promise.reject(new Error('Invalid PDF structure')) });

    await expect(extractPdfExcerpt(new Uint8Array([1]))).rejects.toThrow('Invalid PDF structure');
  });

  it('destroys the document and the task even when a page fails', async () => {
    const { document, destroy, taskDestroy } = fakeDocument([['one']]);
    document.getPage = vi.fn().mockRejectedValue(new Error('Synthetic page failure'));

    await expect(extractPdfExcerpt(new Uint8Array([1]))).rejects.toThrow('Synthetic page failure');
    expect(destroy).toHaveBeenCalledOnce();
    expect(taskDestroy).toHaveBeenCalledOnce();
  });

  it('destroys the task when the document never opened', async () => {
    const taskDestroy = vi.fn().mockResolvedValue(undefined);
    engine.getDocument.mockReturnValue({ destroy: taskDestroy, promise: Promise.reject(new Error('Encrypted')) });

    await expect(extractPdfExcerpt(new Uint8Array([1]))).rejects.toThrow('Encrypted');
    expect(taskDestroy).toHaveBeenCalledOnce();
  });

  it('defaults to the pane bound of 4000 characters', () => {
    expect(MAX_EXCERPT_CHARS).toBe(4_000);
  });
});
