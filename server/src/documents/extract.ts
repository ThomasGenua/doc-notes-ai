import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const MAX_DOCUMENT_PAGES = 20;
export const MAX_PAGE_CHARACTERS = 12_000;
export const MAX_DOCUMENT_CHARACTERS = 160_000;
export const OCR_LANGUAGES = {
  en: 'eng', fr: 'fra', es: 'spa', pt: 'por', zh: 'chi_sim', ja: 'jpn', it: 'ita',
} as const;
export type OcrLanguage = keyof typeof OCR_LANGUAGES;
export interface ExtractedPage { page: number; method: 'embedded' | 'ocr'; text: string }

/** Fixed, PHI-free messages: native tool stderr can contain document contents. */
export class DocumentTextError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/**
 * pdfinfo prints arbitrary PDF metadata verbatim, including embedded newlines.
 * A title can therefore forge a Pages record before the real one. Never pick
 * the first/last match: accept one unambiguous canonical record only.
 */
export function pdfPageCount(info: string): number {
  const records = info.replace(/\r\n?/g, '\n').split('\n')
    .filter(line => /^[ \t]*Pages[ \t]*:/i.test(line));
  const match = records.length === 1 ? /^Pages:[ \t]+(0|[1-9][0-9]*)[ \t]*$/.exec(records[0]!) : null;
  if (!match) throw new DocumentTextError(422, 'PDF page count could not be verified. Ambiguous metadata was not processed.');
  const count = Number(match[1]);
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_DOCUMENT_PAGES) {
    throw new DocumentTextError(413, 'PDF processing accepts documents with 1–20 pages. Split a longer document first.');
  }
  return count;
}

export type ToolRunner = (tool: string, args: string[], signal: AbortSignal) => Promise<string>;
export function nativeEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  // Native parsers do not need database, storage or model credentials. This
  // limits inherited secrets; it is not a substitute for process isolation.
  return { PATH: source.PATH, SystemRoot: source.SystemRoot, TEMP: source.TEMP, TMP: source.TMP,
    TMPDIR: source.TMPDIR, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', OMP_THREAD_LIMIT: '1' };
}
export const runTool: ToolRunner = (tool, args, signal) => new Promise((resolve, reject) => {
  let closed = false, outcomeReceived = false, failed = false, unavailable = false, output = '';
  const failure = () => unavailable
    ? new DocumentTextError(503, 'Document processing is unavailable on this server. Contact support; your original has not changed.')
    : new DocumentTextError(422, 'Document extraction failed. Check the original or try a smaller, unencrypted document.');
  const settle = () => {
    if (!closed || !outcomeReceived) return;
    if (failed || signal.aborted) reject(failure());
    else resolve(output);
  };
  if (signal.aborted) { reject(failure()); return; }
  try {
    const child = execFile(tool, args, {
      encoding: 'utf8', timeout: 45_000, maxBuffer: 1024 * 1024,
      killSignal: 'SIGKILL', shell: false, windowsHide: true, env: nativeEnvironment(process.env),
    }, (error, stdout) => {
      // A spawn error can report its callback before close. Never release a
      // native job slot or remove its scratch files until both are complete.
      outcomeReceived = true;
      failed ||= Boolean(error);
      unavailable = ['ENOENT', 'EACCES', 'EPERM'].includes(String(error?.code ?? ''));
      if (!error) output = stdout;
      settle();
    });
    const abort = () => {
      if (closed) return;
      failed = true;
      try { child.kill('SIGKILL'); }
      catch { /* Retain the job until close; the bounded execFile timer also kills. */ }
    };
    // Unlike `exit`, `close` also confirms the child's stdio has closed. It
    // follows spawn failures too; wait for both it and the callback outcome.
    child.once('close', () => { signal.removeEventListener('abort', abort); closed = true; settle(); });
    // Node 22 execFile forwards signal to spawn but not its killSignal, so its
    // built-in AbortSignal path sends SIGTERM. Own cancellation explicitly.
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  } catch {
    // Invalid spawn arguments can throw before a ChildProcess exists. Do not
    // expose executable names, arguments, native stderr or document contents.
    reject(failure());
  }
});

export function documentFormat(bytes: Buffer): 'pdf' | 'png' | 'jpg' {
  if (!bytes.length || bytes.length > MAX_DOCUMENT_BYTES) throw new DocumentTextError(413, 'Document extraction accepts files up to 10 MB.');
  if (bytes.subarray(0, 5).toString() === '%PDF-') return 'pdf';
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    checkPixels(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
    return 'png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    // Read JPEG SOF dimensions before handing a compressed image to a decoder.
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset++] !== 0xff) break;
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++]!;
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 7) {
        checkPixels(bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3));
        return 'jpg';
      }
      offset += length;
    }
  }
  throw new DocumentTextError(415, 'Extraction supports PDF, PNG and JPEG originals only.');
}

function checkPixels(width: number, height: number): void {
  if (!width || !height || width > 10_000 || height > 10_000 || width * height > 20_000_000) {
    throw new DocumentTextError(413, 'Image dimensions exceed the extraction limit. Resize the original first.');
  }
}

export function checkedText(value: string): string {
  const text = value.replace(/\r\n?/g, '\n').split('\u0000').join('').trim();
  if (text.length > MAX_PAGE_CHARACTERS) throw new DocumentTextError(413, 'A page exceeds the text limit. No partial extraction was saved.');
  return text;
}

/** Local processing only. No AI gateway, document URL or clinician-supplied command. */
export async function extractDocument(bytes: Buffer, language: OcrLanguage, runner: ToolRunner = runTool, forceOcr = false): Promise<ExtractedPage[]> {
  const format = documentFormat(bytes);
  if (!Object.hasOwn(OCR_LANGUAGES, language)) throw new DocumentTextError(400, 'Unsupported OCR language.');
  const folder = await mkdtemp(join(tmpdir(), 'gptdoc-extract-'));
  const signal = AbortSignal.timeout(4 * 60_000);
  try {
    const input = join(folder, `original.${format}`);
    await writeFile(input, bytes, { mode: 0o600 });
    const pages: ExtractedPage[] = [];
    let total = 0;
    const append = (page: number, method: ExtractedPage['method'], output: string) => {
      const text = checkedText(output);
      total += text.length;
      if (total > MAX_DOCUMENT_CHARACTERS) throw new DocumentTextError(413, 'Document exceeds the text limit. No partial extraction was saved.');
      pages.push({ page, method, text });
    };
    if (format !== 'pdf') {
      append(1, 'ocr', await runner('tesseract', [input, 'stdout', '-l', OCR_LANGUAGES[language]], signal));
      return pages;
    }
    const info = await runner('pdfinfo', [input], signal);
    const count = pdfPageCount(info);
    if (/^Encrypted:\s+yes/m.test(info)) throw new DocumentTextError(422, 'Unlock the PDF before extraction.');
    for (let page = 1; page <= count; page++) {
      // Each subprocess is bounded, including pages with pathological media boxes.
      const embedded = forceOcr ? '' : checkedText(await runner('pdftotext', ['-f', String(page), '-l', String(page), '-layout', input, '-'], signal));
      if (embedded) { append(page, 'embedded', embedded); continue; }
      const prefix = join(folder, `page-${page}`);
      await runner('pdftoppm', ['-f', String(page), '-l', String(page), '-singlefile', '-scale-to', '1800', '-png', input, prefix], signal);
      // Verify the rendered image is bounded before OCR as well.
      documentFormat(await readFile(`${prefix}.png`));
      append(page, 'ocr', await runner('tesseract', [`${prefix}.png`, 'stdout', '-l', OCR_LANGUAGES[language]], signal));
    }
    return pages;
  } finally {
    // This is a freshly-created exact private scratch directory, never a source path.
    await rm(folder, { recursive: true, force: true });
  }
}
