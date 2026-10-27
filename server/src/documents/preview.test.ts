import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer, type Server } from 'node:http';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { documentPagePreview, renderOriginalPage } from './preview.js';
import { DocumentTextError, MAX_DOCUMENT_BYTES, runTool, type ToolRunner } from './extract.js';

const png = (width = 1200, height = 1800) => {
  const bytes = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20);
  return bytes;
};
const original = Buffer.from('%PDF-1.7\nSynthetic original - not a patient');
const sha256 = createHash('sha256').update(original).digest('hex');
const image = { bytes: png(), contentType: 'image/png' as const };

describe('bounded original page raster rendering', () => {
  it('renders only the selected original page with fixed scale and removes private scratch files', async () => {
    const calls: Array<{ tool: string; args: string[] }> = [];
    let input = '';
    const runner: ToolRunner = async (tool, args, signal) => {
      assert.ok(signal instanceof AbortSignal); calls.push({ tool, args });
      if (tool === 'pdfinfo') { input = args[0]!; return 'Pages: 2\nEncrypted: no'; }
      assert.equal(tool, 'pdftoppm'); await writeFile(`${args.at(-1)}.png`, png()); return '';
    };
    const result = await renderOriginalPage(original, 2, runner);
    assert.equal(result.contentType, 'image/png'); assert.deepEqual(result.bytes, png());
    assert.deepEqual(calls[1]!.args.slice(0, -2), ['-f', '2', '-l', '2', '-singlefile', '-scale-to', '1800', '-png']);
    assert.match(input, /gptdoc-preview-/); await assert.rejects(access(input), { code: 'ENOENT' });
  });
  it('sniffs PNG/JPEG passthrough instead of trusting file names or stored MIME metadata', async () => {
    let called = false;
    const runner: ToolRunner = async () => { called = true; return ''; };
    assert.equal((await renderOriginalPage(png(), 1, runner)).contentType, 'image/png');
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 7, 8, 0, 32, 0, 32, 0]);
    assert.equal((await renderOriginalPage(jpeg, 1, runner)).contentType, 'image/jpeg');
    assert.equal(called, false);
    await assert.rejects(renderOriginalPage(png(), 2, runner), { status: 400 });
    await assert.rejects(renderOriginalPage(Buffer.from('<svg>not an image original</svg>'), 1, runner), { status: 415 });
  });
  it('permits bounded high-resolution chart copies without changing the preview default',async()=>{
    const runner:ToolRunner=async(tool,args)=>{if(tool==='pdfinfo')return 'Pages: 1\nEncrypted: no';assert.equal(args[6],'3300');await writeFile(`${args.at(-1)}.png`,png(2550,3300));return '';};
    assert.equal((await renderOriginalPage(original,1,runner,AbortSignal.timeout(5000),3300)).bytes.readUInt32BE(20),3300);
    await assert.rejects(renderOriginalPage(original,1,runner,undefined,3601),{status:400});
  });
  it('refuses invalid pages, encrypted PDFs, extra pages and absent selected pages', async () => {
    for (const page of [0, 21, 1.5, NaN]) await assert.rejects(renderOriginalPage(original, page), { status: 400 });
    for (const [info, status] of [['Pages: 21\nEncrypted: no', 413], ['Pages: 2\nEncrypted: yes', 422], ['Pages: 1\nEncrypted: no', 400]] as const) {
      let input = '';
      await assert.rejects(renderOriginalPage(original, 2, async (_tool, args) => { input = args[0]!; return info; }), { status });
      await assert.rejects(access(input), { code: 'ENOENT' });
    }
  });
  it('rejects forged duplicate page counts before rendering an original page and cleans its scratch files', async () => {
    for (const info of ['Title: SYNTHETIC PRIVATE METADATA\nPages: 1\nPages: 21', 'Pages: 21\nPages: 1', 'Pages: 1\nPages: 1']) {
      const tools: string[] = []; let input = '';
      await assert.rejects(renderOriginalPage(original, 1, async (tool, args) => {
        tools.push(tool); input = args[0]!; return info;
      }), error => error instanceof DocumentTextError && error.status === 422 && !error.message.includes('PRIVATE'));
      assert.deepEqual(tools, ['pdfinfo']);
      await assert.rejects(access(input), { code: 'ENOENT' });
    }
  });
  it('bounds rendered bytes and dimensions before allocating/returning output', async () => {
    for (const bytes of [Buffer.alloc(MAX_DOCUMENT_BYTES + 1), png(1801, 1200), Buffer.from('not a PNG')]) {
      await assert.rejects(renderOriginalPage(original, 1, async (tool, args) => {
        if (tool === 'pdfinfo') return 'Pages: 1\nEncrypted: no';
        await writeFile(`${args.at(-1)}.png`, bytes); return '';
      }), DocumentTextError);
    }
  });
  it('does not expose native errors/document text and cleans scratch after parser failure or abort', async () => {
    let input = '';
    await assert.rejects(renderOriginalPage(original, 1, async (_tool, args) => {
      input = args[0]!; throw new Error('SYNTHETIC PRIVATE TEXT / original filename');
    }), error => error instanceof DocumentTextError && !error.message.includes('PRIVATE') && error.status === 422);
    await assert.rejects(access(input), { code: 'ENOENT' });
    const controller = new AbortController();
    await assert.rejects(renderOriginalPage(original, 1, async (_tool, args) => {
      input = args[0]!; controller.abort(); return 'Pages: 1\nEncrypted: no';
    }, controller.signal), { status: 422 });
    await assert.rejects(access(input), { code: 'ENOENT' });
  });
});

describe('original page preview chart/review boundaries', { skip: !process.env.DATABASE_URL }, () => {
  let db: typeof import('../db.js');
  let server: Server, base: string, token: string, foreignToken: string;
  const alice = { userId: randomUUID(), email: `preview-${randomUUID()}@test.local` };
  const bob = { userId: randomUUID(), email: `preview-${randomUUID()}@test.local` };
  // A clinician with an account and no access to the document: authenticate reads the account on every request.
  const limited = { userId: randomUUID(), email: `preview-${randomUUID()}@test.local` };
  const patient = randomUUID(), otherPatient = randomUUID(), documentId = randomUUID();
  const path = `${alice.userId}/${randomUUID()}.pdf`, etag = 'synthetic-original-etag';
  const dependencies = { identity: async () => etag, read: async () => original, render: async () => image };
  before(async () => {
    db = await import('../db.js');
    await db.withoutActor(async tx => {
      for (const actor of [alice, bob, limited]) await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [actor.userId, actor.email]);
      for (const id of [patient, otherPatient]) await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Preview')", [id, alice.userId]);
      await tx.query(`INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size)
        VALUES($1,$2,$3,'Synthetic Preview','synthetic.pdf',$4,'application/pdf',$5)`, [documentId, alice.userId, patient, path, original.length]);
    });
    const { issueAccessToken } = await import('../auth/tokens.js'); const { buildApp } = await import('../app.js');
    token = await issueAccessToken(alice); foreignToken = await issueAccessToken(bob);
    server = createServer(buildApp()); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  after(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (!db) return;
    await db.withoutActor(async tx => {
      await tx.query("SET LOCAL app.allow_destructive_purge='on'");
      await tx.query('DELETE FROM public.patients WHERE physician_id=ANY($1::uuid[])', [[alice.userId, bob.userId]]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[alice.userId, bob.userId, limited.userId]]);
    });
    await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  const seed = async () => db.withActor(alice, async tx => {
    await tx.query("SELECT set_config('app.document_text_write','on',true)");
    return (await tx.query<{ id: string; version: number }>(`INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,source_sha256,language,state,pages)
      VALUES($1,$2,$3,$4,$5,$6,'en','draft',$7::jsonb) ON CONFLICT(document_id) DO UPDATE SET state='draft',reviewed_at=NULL,
      version=document_text_reviews.version+1,source_path=EXCLUDED.source_path,source_etag=EXCLUDED.source_etag,source_sha256=EXCLUDED.source_sha256,pages=EXCLUDED.pages RETURNING id,version`,
    [documentId, alice.userId, patient, path, etag, sha256, JSON.stringify([{ page: 1, method: 'embedded', text: 'Synthetic raw page 1' }, { page: 2, method: 'embedded', text: 'Synthetic raw page 2' }])])).rows[0]!;
  });
  const bodyFor = (row: { id: string; version: number }) => ({ patientId: patient, documentId, reviewId: row.id, version: row.version, page: 2 });
  it('delivers the verified snapshot only after final source identity check', async () => {
    const body = bodyFor(await seed()); let identities = 0, delivered = false;
    const result = await documentPagePreview(alice, body, value => { delivered = true; assert.deepEqual(value, image); }, {
      ...dependencies, identity: async () => { identities++; return etag; },
    });
    assert.deepEqual(result, image); assert.equal(identities, 2); assert.equal(delivered, true);
  });
  it('refuses foreign clinicians and wrong charts without reading or rendering originals', async () => {
    const body = bodyFor(await seed()); let read = false;
    const deps = { ...dependencies, read: async () => { read = true; return original; } };
    await assert.rejects(documentPagePreview(bob, body, undefined, deps), { status: 404 });
    await assert.rejects(documentPagePreview(alice, { ...body, patientId: otherPatient }, undefined, deps), { status: 404 });
    assert.equal(read, false);
    assert.equal((await db.withActor(bob, tx => tx.query('SELECT id FROM public.document_text_reviews WHERE id=$1', [body.reviewId]))).rowCount, 0);
  });
  it('requires exact immutable review identity/version and actual reviewed-page membership', async () => {
    const body = bodyFor(await seed());
    for (const change of [{ reviewId: randomUUID() }, { version: body.version + 1 }]) {
      await assert.rejects(documentPagePreview(alice, { ...body, ...change }, undefined, dependencies), { status: 409 });
    }
    await assert.rejects(documentPagePreview(alice, { ...body, page: 3 }, undefined, dependencies), { status: 400 });
    await assert.rejects(documentPagePreview(alice, { ...body, page: 1.5 }, undefined, dependencies), { status: 400 });
    await assert.rejects(documentPagePreview(alice, { ...body, reviewId: undefined }, undefined, dependencies), { status: 400 });
  });
  it('refuses failed/incomplete extraction and a missing exact-source hash', async () => {
    for (const state of ['extracting', 'failed']) {
      const body = bodyFor(await seed());
      await db.withActor(alice, async tx => {
        await tx.query("SELECT set_config('app.document_text_write','on',true)");
        await tx.query('UPDATE public.document_text_reviews SET state=$2,source_sha256=NULL WHERE id=$1', [body.reviewId, state]);
      });
      await assert.rejects(documentPagePreview(alice, body, undefined, dependencies), { status: 409 });
    }
    const body = bodyFor(await seed());
    await db.withActor(alice, async tx => {
      await tx.query("SELECT set_config('app.document_text_write','on',true)");
      await tx.query('UPDATE public.document_text_reviews SET source_sha256=NULL WHERE id=$1', [body.reviewId]);
    });
    await assert.rejects(documentPagePreview(alice, body, undefined, dependencies), { status: 409 });
  });
  it('refuses changed ETags and mismatched source SHA256 before rendering', async () => {
    const body = bodyFor(await seed()); let rendered = false;
    const deps = { ...dependencies, render: async () => { rendered = true; return image; } };
    await assert.rejects(documentPagePreview(alice, body, undefined, { ...deps, identity: async () => 'changed' }), { status: 409 });
    await assert.rejects(documentPagePreview(alice, body, undefined, { ...deps, read: async () => Buffer.from('Different exact snapshot') }), { status: 409 });
    assert.equal(rendered, false);
  });
  it('does not return an image when review version or storage identity changes during rendering', async () => {
    let body = bodyFor(await seed()), delivered = false;
    await assert.rejects(documentPagePreview(alice, body, () => { delivered = true; }, { ...dependencies, render: async () => {
      await db.withActor(alice, async tx => { await tx.query("SELECT set_config('app.document_text_write','on',true)"); await tx.query('UPDATE public.document_text_reviews SET version=version+1 WHERE id=$1', [body.reviewId]); });
      return image;
    } }), { status: 409 });
    body = bodyFor(await seed()); let calls = 0;
    await assert.rejects(documentPagePreview(alice, body, () => { delivered = true; }, { ...dependencies, identity: async () => ++calls === 1 ? etag : 'replaced-after-render' }), { status: 409 });
    assert.equal(delivered, false);
  });
  it('does not return an image after discard or document reparenting while native work is in flight', async () => {
    let body = bodyFor(await seed()), delivered = false;
    await assert.rejects(documentPagePreview(alice, body, () => { delivered = true; }, { ...dependencies, render: async () => {
      await db.withActor(alice, tx => tx.query('DELETE FROM public.document_text_reviews WHERE id=$1', [body.reviewId])); return image;
    } }), { status: 404 });
    body = bodyFor(await seed());
    try {
      await assert.rejects(documentPagePreview(alice, body, () => { delivered = true; }, { ...dependencies, render: async () => {
        await db.withActor(alice, tx => tx.query('UPDATE public.patient_documents SET patient_id=$2 WHERE id=$1', [documentId, otherPatient])); return image;
      } }), { status: 404 });
      assert.equal(delivered, false);
    } finally { await db.withActor(alice, tx => tx.query('UPDATE public.patient_documents SET patient_id=$2 WHERE id=$1', [documentId, patient])); }
  });
  it('keeps a maximum of two concurrent preview jobs until each render and final verification settle', async () => {
    const body = bodyFor(await seed()); let release!: () => void, entered!: () => void, count = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const bothEntered = new Promise<void>(resolve => { entered = resolve; });
    const deps = { ...dependencies, render: async () => { if (++count === 2) entered(); await gate; return image; } };
    const jobs = [documentPagePreview(alice, body, undefined, deps), documentPagePreview(alice, body, undefined, deps)];
    await bothEntered;
    try { await assert.rejects(documentPagePreview(alice, body, undefined, deps), { status: 503 }); }
    finally { release(); await Promise.all(jobs); }
    assert.deepEqual(await documentPagePreview(alice, body, undefined, dependencies), image);
  });
  it('authenticates the dedicated preview route before the generic action route and sets privacy headers on refusals', async () => {
    const body = bodyFor(await seed());
    const call = (auth?: string) => fetch(`${base}/clinical/document-text/preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify(body),
    });
    assert.equal((await call()).status, 401);
    const response = await call(foreignToken); assert.equal(response.status, 404);
    assert.equal(response.headers.get('cache-control'), 'no-store'); assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.match(response.headers.get('content-security-policy')!, /default-src 'none'/);
    assert.equal(typeof token, 'string');
  });
  it('rate limits expensive preview requests to twelve per clinician per minute', async () => {
    const { issueAccessToken } = await import('../auth/tokens.js');
    const rateToken = await issueAccessToken(limited);
    const body = bodyFor(await seed());
    for (let i = 0; i < 12; i++) {
      assert.equal((await fetch(`${base}/clinical/document-text/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rateToken}` }, body: JSON.stringify(body) })).status, 404);
    }
    const response = await fetch(`${base}/clinical/document-text/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rateToken}` }, body: JSON.stringify(body) });
    assert.equal(response.status, 429); assert.ok(Number(response.headers.get('retry-after')) > 0);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });
});

describe('real native original page preview', { skip: process.env.RUN_NATIVE_OCR_TESTS !== 'true' }, () => {
  it('refuses an actual 21-page original whose title forges one page, without returning a partial preview', async () => {
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
    pdf.setTitle('SYNTHETIC PRIVATE METADATA\nPages: 1');
    for (let page = 1; page <= 21; page++) pdf.addPage([612, 792]).drawText(`SYNTHETIC PAGE ${page} - NOT A PATIENT`, { x: 40, y: 700, size: 14, font });
    const tools: string[] = []; let input = '';
    await assert.rejects(renderOriginalPage(Buffer.from(await pdf.save()), 1, async (tool, args, signal) => {
      tools.push(tool); input = args[0]!;
      const info = await runTool(tool, args, signal);
      if (tool === 'pdfinfo') {
        assert.match(info, /^Pages: 1$/m); assert.match(info, /^Pages: +21$/m);
      }
      return info;
    }), error => error instanceof DocumentTextError && error.status === 422 && !error.message.includes('PRIVATE'));
    assert.deepEqual(tools, ['pdfinfo']);
    await assert.rejects(access(input), { code: 'ENOENT' });
  });
  it('renders distinct actual pages as bounded PNGs without a browser PDF plugin', async () => {
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 2; i++) {
      const page = pdf.addPage([612, 792]);
      page.drawText(`SYNTHETIC ORIGINAL PAGE ${i} - NOT A PATIENT`, { x: 40, y: 700, size: 16, font });
      page.drawText(i === 1 ? 'Dose 50 mg daily.' : 'No chest pain. Reported date: 2026-10-02.', { x: 40, y: 650, size: 16, font });
    }
    const bytes = Buffer.from(await pdf.save());
    const first = await renderOriginalPage(bytes, 1), second = await renderOriginalPage(bytes, 2);
    assert.equal(second.contentType, 'image/png'); assert.ok(second.bytes.length > 1000);
    assert.ok(second.bytes.readUInt32BE(16) <= 1800); assert.ok(second.bytes.readUInt32BE(20) <= 1800);
    assert.notDeepEqual(first.bytes, second.bytes);
    if (process.env.DOCUMENT_QA_DIR) {
      await mkdir(process.env.DOCUMENT_QA_DIR, { recursive: true });
      await writeFile(join(process.env.DOCUMENT_QA_DIR, 'original-preview-page-2.png'), second.bytes);
    }
  });
});
