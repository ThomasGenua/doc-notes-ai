import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { access, copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { documentFormat, extractDocument, checkedText, DocumentTextError, pdfPageCount, runTool, nativeEnvironment, type ToolRunner } from './extract.js';

const pngHeader = (width: number, height: number) => {
  const bytes = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20);
  return bytes;
};
describe('bounded local document extraction', () => {
  it('accepts one canonical page count only, with bounded numbers and no newline-spanning records', () => {
    assert.equal(pdfPageCount('Title: Pages: 99 inline text\nPages:           20\nEncrypted: no'), 20);
    assert.equal(pdfPageCount('Pages:\t1 \r\nEncrypted: no\r\n'), 1);
    for (const info of [
      '', 'Page count: 1', 'Pages:\n1', 'Pages: 01', 'Pages: +1', 'Pages: 1.0', 'Pages: 1 extra',
      ' Pages: 1', 'pages: 1', 'Pages : 1', 'Pages: 1\nPages: 21', 'Pages: 21\nPages: 1',
      'Pages: 1\nPages: 1', 'Pages: 1\npages: 21', 'Pages: 1\n Pages: 21',
    ]) {
      assert.throws(() => pdfPageCount(info), { status: 422,
        message: 'PDF page count could not be verified. Ambiguous metadata was not processed.' });
    }
    for (const count of ['0', '21', '9007199254740992']) assert.throws(() => pdfPageCount(`Pages: ${count}`), { status: 413 });
  });
  it('does not pass database, object storage or model secrets to native parsers', () => {
    const env = nativeEnvironment({ PATH: '/usr/bin', DATABASE_URL: 'synthetic-db-secret', AWS_SECRET_ACCESS_KEY: 'synthetic-storage-secret', AI_GATEWAY_API_KEY: 'synthetic-model-secret' });
    assert.equal(env.PATH, '/usr/bin'); assert.equal(env.OMP_THREAD_LIMIT, '1');
    assert.equal(env.DATABASE_URL, undefined); assert.equal(env.AWS_SECRET_ACCESS_KEY, undefined); assert.equal(env.AI_GATEWAY_API_KEY, undefined);
  });
  it('sniffs the original bytes and rejects unsupported, oversized and decompression-bomb images', () => {
    assert.equal(documentFormat(Buffer.from('%PDF-1.7\n')), 'pdf');
    assert.equal(documentFormat(pngHeader(800, 600)), 'png');
    assert.throws(() => documentFormat(pngHeader(10000, 10000)), DocumentTextError);
    assert.throws(() => documentFormat(Buffer.alloc(10 * 1024 * 1024 + 1)), DocumentTextError);
    assert.throws(() => documentFormat(Buffer.from('not a PDF despite its file extension')), DocumentTextError);
    assert.throws(() => documentFormat(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 0])), DocumentTextError);
  });
  it('preserves dose/negation and Unicode without silently truncating text', () => {
    assert.equal(checkedText('  No fever.\r\n5 mg — 日本語\u0000 '), 'No fever.\n5 mg — 日本語');
    assert.throws(() => checkedText('a'.repeat(12001)), DocumentTextError);
  });
  it('uses embedded text page by page and OCR only for blank/scanned pages, with fixed language arguments', async () => {
    const calls: Array<{ tool: string; args: string[] }> = [];
    let source = '';
    const runner: ToolRunner = async (tool, args, signal) => {
      assert.ok(signal instanceof AbortSignal);
      calls.push({ tool, args });
      if (tool === 'pdfinfo') { source = args[0]!; return 'Pages: 2\nEncrypted: no\n'; }
      if (tool === 'pdftotext') return args[1] === '1' ? 'No fever. Test tablet 5 mg.' : '';
      if (tool === 'pdftoppm') { await writeFile(`${args.at(-1)}.png`, pngHeader(1200, 1800)); return ''; }
      if (tool === 'tesseract') return 'Synthetic deuxième page. No cough.';
      throw new Error('Unexpected tool');
    };
    const pages = await extractDocument(Buffer.from('%PDF-1.7\nfixture'), 'fr', runner);
    assert.deepEqual(pages, [
      { page: 1, method: 'embedded', text: 'No fever. Test tablet 5 mg.' },
      { page: 2, method: 'ocr', text: 'Synthetic deuxième page. No cough.' },
    ]);
    assert.equal(calls.filter(call => call.tool === 'tesseract').length, 1);
    assert.deepEqual(calls.at(-1)?.args.slice(1), ['stdout', '-l', 'fra']);
    await assert.rejects(access(source), { code: 'ENOENT' });
  });
  it('refuses encrypted/too-many-page files and always removes scratch originals after failure', async () => {
    for (const info of ['Pages: 21\nEncrypted: no', 'Pages: 1\nEncrypted: yes']) {
      let source = '';
      await assert.rejects(extractDocument(Buffer.from('%PDF-1.7'), 'en', async (_tool, args) => { source = args[0]!; return info; }), DocumentTextError);
      await assert.rejects(access(source), { code: 'ENOENT' });
    }
  });
  it('rejects forged duplicate page records before extracting any page and cleans scratch originals', async () => {
    for (const info of ['Title: SYNTHETIC PRIVATE METADATA\nPages: 1\nPages: 21', 'Pages: 21\nPages: 1', 'Pages: 1\nPages: 1']) {
      const tools: string[] = []; let source = '';
      await assert.rejects(extractDocument(Buffer.from('%PDF-1.7'), 'en', async (tool, args) => {
        tools.push(tool); source = args[0]!; return info;
      }), error => error instanceof DocumentTextError && error.status === 422 && !error.message.includes('PRIVATE'));
      assert.deepEqual(tools, ['pdfinfo']);
      await assert.rejects(access(source), { code: 'ENOENT' });
    }
  });
  it('full-page OCR mode never treats an embedded footer as the scanned clinical contents', async () => {
    const calls: string[] = [];
    const pages = await extractDocument(Buffer.from('%PDF-1.7'), 'en', async (tool, args) => {
      calls.push(tool);
      if (tool === 'pdfinfo') return 'Pages: 1\nEncrypted: no';
      if (tool === 'pdftotext') return 'Footer only';
      if (tool === 'pdftoppm') { await writeFile(`${args.at(-1)}.png`, pngHeader(1200, 1800)); return ''; }
      return 'Synthetic scanned clinical contents. No cough.';
    }, true);
    assert.equal(pages[0]!.method, 'ocr'); assert.match(pages[0]!.text, /clinical contents/);
    assert.equal(calls.includes('pdftotext'), false);
  });
});

describe('real Poppler/Tesseract synthetic qualification', { skip: process.env.RUN_NATIVE_OCR_TESTS !== 'true' }, () => {
  it('refuses an actual 21-page PDF whose title forges a lower page count, without partial extraction', async () => {
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
    pdf.setTitle('SYNTHETIC PRIVATE METADATA\nPages: 1');
    for (let page = 1; page <= 21; page++) pdf.addPage([612, 792]).drawText(`SYNTHETIC PAGE ${page} - NOT A PATIENT`, { x: 40, y: 700, size: 14, font });
    const tools: string[] = []; let source = '', info = '';
    let refusal: DocumentTextError | undefined;
    try {
      await extractDocument(Buffer.from(await pdf.save()), 'en', async (tool, args, signal) => {
        tools.push(tool); source = args[0]!;
        const output = await runTool(tool, args, signal);
        if (tool === 'pdfinfo') info = output;
        return output;
      });
    } catch (error) {
      if (!(error instanceof DocumentTextError)) throw error;
      refusal = error;
    }
    assert.ok(refusal, 'a 21-page document must be refused');
    assert.equal(refusal.message.includes('PRIVATE'), false);
    // Poppler 24.02 (the server image) prints the newline embedded in the Title verbatim, so the forged
    // `Pages: 1` record appears before the real one and pdfPageCount refuses ambiguous metadata (422).
    // Poppler 26.09 on Windows replaces that newline with ? (Title: SYNTHETIC PRIVATE METADATA?Pages: 1),
    // so the forgery cannot be expressed: pdfinfo prints one canonical Pages record and the same file is
    // refused by the page limit instead (413). Either way nothing is extracted and only pdfinfo runs.
    const forged = /^Pages: 1$/m.test(info);
    assert.equal(info.replace(/\r\n?/g, '\n').split('\n').filter(line => /^[ \t]*Pages[ \t]*:/i.test(line)).length, forged ? 2 : 1);
    assert.equal(refusal.status, forged ? 422 : 413);
    assert.deepEqual(tools, ['pdfinfo']);
    await assert.rejects(access(source), { code: 'ENOENT' });
  });
  it('extracts embedded and raster-only pages with page provenance; retains QA originals when requested', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'gptdoc-ocr-fixture-'));
    try {
      const embedded = await PDFDocument.create();
      const font = await embedded.embedFont(StandardFonts.Helvetica);
      const page = embedded.addPage([612, 792]);
      ['SYNTHETIC - NOT A PATIENT', 'No chest pain.', 'Medication: Test tablet 5 mg daily.', 'Reported date: 2026-10-02.'].forEach((line, i) => page.drawText(line, { x: 48, y: 720 - 40 * i, size: 20, font }));
      const original = join(folder, 'embedded.pdf');
      await writeFile(original, await embedded.save());
      await runTool('pdftoppm', ['-singlefile', '-scale-to', '1800', '-png', original, join(folder, 'scanned-page')], AbortSignal.timeout(30000));
      const mixed = await PDFDocument.create();
      const copied = await mixed.copyPages(embedded, [0]); mixed.addPage(copied[0]!);
      const image = await mixed.embedPng(await readFile(join(folder, 'scanned-page.png')));
      mixed.addPage([612, 792]).drawImage(image, { x: 0, y: 0, width: 612, height: 792 });
      const mixedPath = join(folder, 'mixed.pdf'); await writeFile(mixedPath, await mixed.save());
      const pages = await extractDocument(await readFile(mixedPath), 'en');
      assert.equal(pages.length, 2);
      assert.equal(pages[0]!.method, 'embedded'); assert.equal(pages[1]!.method, 'ocr');
      for (const extracted of pages) {
        assert.match(extracted.text, /No chest pain\./);
        assert.match(extracted.text, /5 mg daily\./);
        assert.match(extracted.text, /2026-10-02/);
      }
      // A hybrid scanned page with a real text footer requires the explicit
      // raster path; verify actual OCR, not just a fake tool response.
      mixed.getPage(1).drawText('Embedded footer only', { x: 48, y: 30, size: 10 });
      const hybrid = await extractDocument(Buffer.from(await mixed.save()), 'en', undefined, true);
      assert.equal(hybrid[1]!.method, 'ocr'); assert.match(hybrid[1]!.text, /No chest pain/); assert.match(hybrid[1]!.text, /5 mg daily/);
      if (process.env.DOCUMENT_QA_DIR) {
        await mkdir(process.env.DOCUMENT_QA_DIR, { recursive: true });
        for (const name of ['embedded.pdf', 'mixed.pdf', 'scanned-page.png']) await copyFile(join(folder, name), join(process.env.DOCUMENT_QA_DIR, name));
        await runTool('pdftoppm', ['-f', '2', '-l', '2', '-singlefile', '-scale-to', '1200', '-png', mixedPath, join(process.env.DOCUMENT_QA_DIR, 'mixed-page-2')], AbortSignal.timeout(30000));
      }
    } finally { await rm(folder, { recursive: true, force: true }); }
  });
});
