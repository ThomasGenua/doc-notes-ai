import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * The downloadable visit packet, end to end: real Postgres, real routes, a
 * tiny stand-in object store (path-style GET/PUT/DELETE, no signature
 * checking -- the claims here are about ownership, selection honesty and the
 * inline/background split, not about AWS SigV4). Two physicians and a shared
 * note fixture exercise ownership; a small selection and a large one exercise
 * the inline-vs-background decision; a forced storage outage and a manual
 * expiry exercise retry and download expiry; the purge job runs directly
 * against the same fixtures.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

interface PacketSourcesResponse {
  note: { id: string; patientId: string | null; patientName: string; signed: boolean; signedAt: string | null; visitDate: string };
  addenda: Array<{ id: string; reason: string; createdAt: string; preview: string }>;
  instructions: Array<{ id: string; title: string; reviewed: boolean; language: string; createdAt: string }>;
  attachments: Array<{ id: string; fileName: string; fileType: string; fileSize: number; category: string | null }>;
}

interface ManifestExclusion {
  item: string;
  reason: string;
}

interface PacketManifest {
  patientName: string;
  visitDate: string;
  builtAt: string;
  builtBy: string;
  draftIncluded: boolean;
  included: string[];
  excluded: ManifestExclusion[];
  attachmentBytes: number;
}

interface PacketResponse {
  id: string;
  noteId: string;
  status: 'queued' | 'building' | 'ready' | 'failed' | 'expired';
  delivery: 'inline' | 'stored';
  attempts: number;
  failure: string | null;
  bytes: number | null;
  expiresAt: string | null;
  manifest: PacketManifest | null;
  createdAt: string;
  readyAt: string | null;
  downloadCount: number;
  canRetry: boolean;
  zipBase64?: string;
}

describe('visit packets', { skip: !HAS_DB }, () => {
  const objects = new Map<string, Buffer>();
  const deletedKeys: string[] = [];
  let storeUp = true;
  let store: Server;

  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let issueAccessToken: typeof import('../auth/tokens.js').issueAccessToken;
  let runVisitPacketPurge: typeof import('../cron/purge-expired-visit-packets.js').runVisitPacketPurge;
  let buildPacket: typeof import('./visit-packet.js').buildPacket;

  const physicianId = randomUUID();
  const otherPhysicianId = randomUUID();
  const patientId = randomUUID();
  const otherPatientId = randomUUID();
  let token = '';
  let otherToken = '';

  const addr = (s: Server) => `http://127.0.0.1:${(s.address() as { port: number }).port}`;

  function serveStore(req: IncomingMessage, res: ServerResponse) {
    if (!storeUp) {
      req.destroy();
      return;
    }
    const key = decodeURIComponent((req.url ?? '').replace(/^\/patient-documents\//, '').split('?')[0]!);
    if (req.method === 'DELETE') {
      deletedKeys.push(key);
      objects.delete(key);
      res.writeHead(204);
      return void res.end();
    }
    if (req.method === 'PUT') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        objects.set(key, Buffer.concat(chunks));
        res.writeHead(200, { ETag: '"x"' });
        res.end();
      });
      return;
    }
    const body = objects.get(key);
    if (!body) {
      res.writeHead(404, { 'Content-Type': 'application/xml' });
      return void res.end('<Error><Code>NoSuchKey</Code></Error>');
    }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(body.length), ETag: '"x"' });
    if (req.method === 'HEAD') return void res.end();
    res.end(body);
  }

  before(async () => {
    store = createServer(serveStore);
    await new Promise<void>((r) => store.listen(0, '127.0.0.1', r));

    process.env.S3_ENDPOINT = addr(store);
    process.env.S3_BUCKET = 'patient-documents';
    process.env.AWS_ACCESS_KEY_ID ??= 'test-access-key';
    process.env.AWS_SECRET_ACCESS_KEY ??= 'test-secret-key';
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    ({ issueAccessToken } = await import('../auth/tokens.js'));
    ({ runVisitPacketPurge } = await import('../cron/purge-expired-visit-packets.js'));
    ({ buildPacket } = await import('./visit-packet.js'));

    await db.withoutActor(async (tx) => {
      for (const [id, tag] of [[physicianId, 'pkt'], [otherPhysicianId, 'pkt-other']] as const) {
        await tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [id, `${tag}-${id}@test.local`]);
      }
      await tx.query(`INSERT INTO public.profiles (user_id, full_name) VALUES ($1, 'Dr. Test Physician')`, [physicianId]);
      await tx.query(`INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'Visit', 'Packet')`, [patientId, physicianId]);
      await tx.query(`INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'Other', 'Patient')`, [otherPatientId, otherPhysicianId]);
    });
    token = await issueAccessToken({ userId: physicianId, email: `pkt-${physicianId}@test.local` });
    otherToken = await issueAccessToken({ userId: otherPhysicianId, email: `pkt-other-${otherPhysicianId}@test.local` });

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = addr(api);
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    if (store) await new Promise<void>((r) => store.close(() => r()));
    await db?.withoutActor(async (tx) => {
      const ids = [[physicianId, otherPhysicianId]];
      // Fixtures include signed notes; enforce_patient_note_integrity() (record-integrity.sql)
      // refuses to delete one without this, the same escape hatch the purge job itself uses.
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.visit_packets WHERE physician_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.patient_instruction_reviews WHERE physician_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.patient_instructions WHERE physician_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.patient_documents WHERE physician_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.note_addenda WHERE physician_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.note_revisions WHERE physician_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = ANY($1::uuid[])`, ids);
      // audit_logs rows stay: audit_logs_block_mutations() refuses DELETE from
      // the admin role CI connects as, and the table has no foreign keys to hold.
      await tx.query(`DELETE FROM public.profiles WHERE user_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, ids);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  // --- helpers ----------------------------------------------------------------
  const call = (path: string, init: RequestInit = {}, bearer = token) =>
    fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    });

  async function newNote(opts: { signed?: boolean; patient?: string | null; createdAt?: string } = {}) {
    const signed = opts.signed ?? true;
    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.patient_notes
           (physician_id, patient_id, patient_name, chief_complaint, diagnosis, treatment_plan, notes,
            status, signed_at, signed_by, created_at)
         VALUES ($1, $2, 'Visit Packet Patient', 'Cough', 'Bronchitis', 'Rest and fluids',
                 $3, 'soap_pending', $4, $5, COALESCE($6::timestamptz, now()))
         RETURNING id`,
        [
          physicianId,
          opts.patient === undefined ? patientId : opts.patient,
          'Subjective:\nThree days of cough.\n\nObjective:\nLungs clear.\n\nAssessment:\nBronchitis.\n\nPlan:\nRest and fluids.',
          signed ? new Date().toISOString() : null,
          signed ? physicianId : null,
          opts.createdAt ?? null,
        ],
      ),
    );
    return rows[0]!.id;
  }

  async function addAddendum(noteId: string) {
    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.note_addenda (note_id, physician_id, body, reason) VALUES ($1, $2, 'Corrected dosage.', 'Transcription error') RETURNING id`,
        [noteId, physicianId],
      ),
    );
    return rows[0]!.id;
  }

  // Straight through buildPacket: POST /visit-packets is limited to 20 a minute
  // per clinician and the route tests above already spend most of that.
  const buildDirect = (noteId: string, selection: { includeNote: boolean; addendumIds?: string[]; instructionIds?: string[]; attachmentIds?: string[]; letterIds?: string[]; completedFormIds?: string[] }) =>
    buildPacket({ userId: physicianId, email: `pkt-${physicianId}@test.local` }, 'Dr. Test Physician', noteId, {
      addendumIds: [], instructionIds: [], attachmentIds: [], ...selection,
    });

  async function previewAddendumIds(noteId: string) {
    const { rows } = await db.withoutActor((tx) => tx.query<{ id: string }>(`SELECT id FROM public.note_addenda WHERE note_id = $1`, [noteId]));
    return rows.map((r) => r.id);
  }

  async function addInstruction(reviewed: boolean, noteId: string | null = null, language = 'en') {
    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.patient_instructions (patient_id, note_id, physician_id, title, source_text, language, translated_text, status)
         VALUES ($1, $2, $3, 'Patient instructions', 'Drink plenty of water and rest.', $4, 'Drink plenty of water and rest.', 'translated')
         RETURNING id`,
        [patientId, noteId, physicianId, language],
      ),
    );
    const id = rows[0]!.id;
    if (reviewed) {
      const { rows: hashRows } = await db.withoutActor((tx) =>
        tx.query<{ hash: string }>(`SELECT public.instruction_content_hash(i) AS hash FROM public.patient_instructions i WHERE id = $1`, [id]),
      );
      await db.withoutActor((tx) =>
        tx.query(
          `INSERT INTO public.patient_instruction_reviews (instruction_id, patient_id, physician_id, content_hash, action) VALUES ($1, $2, $3, $4, 'reviewed')`,
          [id, patientId, physicianId, hashRows[0]!.hash],
        ),
      );
    }
    return id;
  }

  async function addAttachment(bytes = 100) {
    const key = `${physicianId}/documents/${randomUUID()}.pdf`;
    objects.set(key, Buffer.alloc(bytes, 1));
    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.patient_documents (physician_id, patient_id, patient_name, file_name, file_path, file_type, file_size)
         VALUES ($1, $2, 'Visit Packet Patient', 'lab-result.pdf', $3, 'application/pdf', $4)
         RETURNING id`,
        [physicianId, patientId, key, bytes],
      ),
    );
    return rows[0]!.id;
  }

  async function pollReady(id: string, bearer = token, timeoutMs = 10_000): Promise<PacketResponse> {
    const start = Date.now();
    for (;;) {
      const res = await call(`/visit-packets/${id}`, {}, bearer);
      assert.equal(res.status, 200);
      const body = (await res.json()) as PacketResponse;
      if (body.status !== 'queued' && body.status !== 'building') return body;
      if (Date.now() - start > timeoutMs) throw new Error(`packet ${id} still ${body.status} after ${timeoutMs}ms`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  async function exportAuditCount(who = physicianId) {
    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ n: string }>(
        `SELECT count(*) AS n FROM public.audit_logs WHERE physician_id = $1 AND action = 'export' AND table_name = 'visit_packets'`,
        [who],
      ),
    );
    return Number(rows[0]!.n);
  }

  // --- sources ----------------------------------------------------------------
  it('previews what could go in, including exclusion-relevant flags', async () => {
    const noteId = await newNote({ signed: true });
    await addAddendum(noteId);
    await addInstruction(true, noteId);
    await addInstruction(false, noteId);
    await addAttachment();

    const res = await call(`/visit-packets/sources?noteId=${noteId}`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as PacketSourcesResponse;
    assert.equal(body.note.signed, true);
    assert.equal(body.addenda.length, 1);
    assert.equal(body.instructions.length, 2);
    assert.equal(body.instructions.filter((i) => i.reviewed).length, 1);
    assert.equal(body.attachments.length, 1);
  });

  it('dates the visit from created_at, not from the last update', async () => {
    // updated_at moves on signing and on the audio purge, so a packet built a
    // month later used to say the visit was last month's.
    const noteId = await newNote({ signed: true, createdAt: '2026-03-02T15:00:00Z' });
    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ created_at: Date; updated_at: Date }>(`SELECT created_at, updated_at FROM public.patient_notes WHERE id = $1`, [noteId]),
    );
    assert.ok(rows[0]!.updated_at.getTime() > rows[0]!.created_at.getTime(), 'the fixture must have moved updated_at away from created_at');

    const sources = (await (await call(`/visit-packets/sources?noteId=${noteId}`)).json()) as PacketSourcesResponse;
    assert.equal(new Date(sources.note.visitDate).toISOString(), '2026-03-02T15:00:00.000Z');

    const built = await buildDirect(noteId, { includeNote: true });
    assert.equal(new Date(built.manifest.visitDate).toISOString(), '2026-03-02T15:00:00.000Z');
  });

  it('names every addendum a packet with the note leaves out, and only those', async () => {
    const noteId = await newNote({ signed: true });
    const first = await addAddendum(noteId);
    await addAddendum(noteId);
    const build = async (addendumIds: string[]) => (await buildDirect(noteId, { includeNote: true, addendumIds })).manifest;
    const left = (m: PacketManifest) => m.excluded.filter((e) => /^Addendum of /.test(e.item) && /not selected/.test(e.reason));

    // A corrected note must not ship without its correction and say nothing.
    const none = await build([]);
    assert.equal(left(none).length, 2);
    assert.match(left(none)[0]!.item, /Transcription error/);

    const one = await build([first]);
    assert.equal(left(one).length, 1);
    assert.ok(one.included.some((s) => /1 addendum/.test(s)));

    // Nothing to name when they all go in.
    assert.equal(left(await build(await previewAddendumIds(noteId))).length, 0);
  });

  it('offers and packs only this note\'s own instructions, with their language and date', async () => {
    const noteA = await newNote({ signed: true });
    const noteB = await newNote({ signed: true });
    const mine = await addInstruction(true, noteA, 'fr');
    const otherVisit = await addInstruction(true, noteB);
    const chartLevel = await addInstruction(true, null);

    const sources = (await (await call(`/visit-packets/sources?noteId=${noteA}`)).json()) as PacketSourcesResponse;
    assert.deepEqual(sources.instructions.map((i) => i.id), [mine]);
    assert.equal(sources.instructions[0]!.language, 'fr');
    assert.ok(!Number.isNaN(new Date(sources.instructions[0]!.createdAt).getTime()));

    const { manifest } = await buildDirect(noteA, { includeNote: true, instructionIds: [mine, otherVisit, chartLevel] });
    assert.ok(manifest.included.some((s) => /1 reviewed instruction/.test(s)));
    for (const id of [otherVisit, chartLevel]) {
      assert.ok(manifest.excluded.some((e) => e.item.includes(id) && /not on this note/.test(e.reason)), `${id} must be refused`);
    }
  });

  it('404s a note that does not exist, rather than a validation error', async () => {
    const res = await call(`/visit-packets/sources?noteId=${randomUUID()}`);
    assert.equal(res.status, 404);
  });

  // --- ownership ----------------------------------------------------------------
  it('never reveals another physician\'s note through preview, build, poll, retry or download', async () => {
    const noteId = await newNote({ signed: true });
    const sourcesRes = await call(`/visit-packets/sources?noteId=${noteId}`, {}, otherToken);
    assert.equal(sourcesRes.status, 404);

    const buildRes = await call(
      `/visit-packets`,
      { method: 'POST', body: JSON.stringify({ noteId, selection: { includeNote: true, addendumIds: [], instructionIds: [], attachmentIds: [] } }) },
      otherToken,
    );
    assert.equal(buildRes.status, 404);

    // Build as the real owner, then confirm the other physician cannot reach the row at all.
    const ownRes = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId, selection: { includeNote: true, addendumIds: [], instructionIds: [], attachmentIds: [] } }),
    });
    assert.equal(ownRes.status, 201);
    const { id } = (await ownRes.json()) as PacketResponse;

    assert.equal((await call(`/visit-packets/${id}`, {}, otherToken)).status, 404);
    assert.equal((await call(`/visit-packets/${id}/retry`, { method: 'POST' }, otherToken)).status, 404);
    assert.equal((await call(`/visit-packets/${id}/download`, {}, otherToken)).status, 404);
    assert.equal((await call(`/visit-packets/${id}`, { method: 'DELETE' }, otherToken)).status, 404);
  });

  // --- inline build --------------------------------------------------------------
  it('builds a small selection inline, in the request, with an honest manifest', async () => {
    const noteId = await newNote({ signed: true });
    const addendumId = await addAddendum(noteId);
    const reviewedId = await addInstruction(true, noteId);
    const unreviewedId = await addInstruction(false, noteId);
    const before = await exportAuditCount();

    const res = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({
        noteId,
        selection: { includeNote: true, addendumIds: [addendumId], instructionIds: [reviewedId, unreviewedId], attachmentIds: [] },
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as PacketResponse;
    const manifest = body.manifest!;
    assert.equal(body.delivery, 'inline');
    assert.equal(body.status, 'ready');
    assert.ok(typeof body.zipBase64 === 'string' && body.zipBase64.length > 0);
    assert.ok(manifest.included.some((s) => /signed note/i.test(s)));
    assert.ok(manifest.included.some((s) => /1 addendum/.test(s)));
    assert.ok(manifest.included.some((s) => /1 reviewed instruction/.test(s)));
    assert.ok(manifest.excluded.some((e) => /not reviewed/.test(e.reason)));
    assert.equal(manifest.draftIncluded, false);

    const zip = Buffer.from(body.zipBase64!, 'base64');
    assert.ok(zip.length > 4 && zip.readUInt32LE(0) === 0x04034b50, 'must be a real zip (local file header signature)');

    assert.equal(await exportAuditCount(), before + 1, 'an inline download is recorded exactly once');

    const row = await db.withoutActor((tx) =>
      tx.query<{ status: string; delivery: string; object_key: string | null }>(
        `SELECT status, delivery, object_key FROM public.visit_packets WHERE id = $1`,
        [body.id],
      ),
    );
    assert.equal(row.rows[0]!.status, 'ready');
    assert.equal(row.rows[0]!.delivery, 'inline');
    assert.equal(row.rows[0]!.object_key, null, 'an inline packet is never written to storage');
  });

  it('marks an unsigned note as a draft in the manifest, and excludes it when not selected', async () => {
    const draftNoteId = await newNote({ signed: false });

    const included = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId: draftNoteId, selection: { includeNote: true, addendumIds: [], instructionIds: [], attachmentIds: [] } }),
    });
    const includedBody = (await included.json()) as PacketResponse;
    assert.equal(includedBody.manifest!.draftIncluded, true);
    assert.ok(includedBody.manifest!.included.some((s) => /draft/i.test(s)));

    const excluded = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId: draftNoteId, selection: { includeNote: false, addendumIds: [], instructionIds: [], attachmentIds: [] } }),
    });
    assert.equal(excluded.status, 400, 'nothing else was selected, so there is nothing to build');
  });

  it('excludes addenda when the signed note itself is not selected', async () => {
    const noteId = await newNote({ signed: true });
    const addendumId = await addAddendum(noteId);
    const reviewedId = await addInstruction(true, noteId);

    const res = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId, selection: { includeNote: false, addendumIds: [addendumId], instructionIds: [reviewedId], attachmentIds: [] } }),
    });
    const body = (await res.json()) as PacketResponse;
    assert.equal(res.status, 201);
    assert.ok(!body.manifest!.included.some((s) => /addend/i.test(s)));
    assert.ok(body.manifest!.excluded.some((e) => /addend/i.test(e.item) && /note was not selected/.test(e.reason)));
  });

  it('excludes an id that no longer resolves, and names it, rather than failing the whole packet', async () => {
    const noteId = await newNote({ signed: true });
    const reviewedId = await addInstruction(true, noteId);
    const ghostId = randomUUID();

    const res = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId, selection: { includeNote: true, addendumIds: [ghostId], instructionIds: [reviewedId], attachmentIds: [] } }),
    });
    const body = (await res.json()) as PacketResponse;
    assert.equal(res.status, 201);
    assert.ok(body.manifest!.excluded.some((e) => e.item.includes(ghostId) && /no longer on this note/.test(e.reason)));
  });

  it('rejects a selection with a malformed id before touching the database', async () => {
    const noteId = await newNote({ signed: true });
    const res = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId, selection: { includeNote: true, addendumIds: ['not-a-uuid'], instructionIds: [], attachmentIds: [] } }),
    });
    assert.equal(res.status, 400);
  });

  // --- background build ------------------------------------------------------------
  it('queues a selection over the inline attachment limit, builds it in the background, and serves it through a signed URL', async () => {
    const noteId = await newNote({ signed: true });
    const attachmentIds = await Promise.all([1, 2, 3, 4].map(() => addAttachment(50)));
    const before = await exportAuditCount();

    const res = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId, selection: { includeNote: true, addendumIds: [], instructionIds: [], attachmentIds } }),
    });
    assert.equal(res.status, 202);
    const queued = (await res.json()) as PacketResponse;
    assert.equal(queued.delivery, 'stored');
    assert.equal(queued.status, 'queued');

    const ready = await pollReady(queued.id);
    assert.equal(ready.status, 'ready');
    assert.ok(ready.manifest!.included.some((s) => /4 attachments/.test(s)));
    assert.equal(await exportAuditCount(), before, 'a stored build does not itself download anything');

    const downloadRes = await call(`/visit-packets/${queued.id}/download`);
    assert.equal(downloadRes.status, 200);
    const { url } = (await downloadRes.json()) as { url: string };
    const fetched = await fetch(url);
    assert.equal(fetched.status, 200);
    const bytes = Buffer.from(await fetched.arrayBuffer());
    assert.equal(bytes.readUInt32LE(0), 0x04034b50);
    assert.equal(await exportAuditCount(), before + 1, 'the download itself is the recorded disclosure');

    const row = await db.withoutActor((tx) => tx.query<{ download_count: number }>(`SELECT download_count FROM public.visit_packets WHERE id = $1`, [queued.id]));
    assert.equal(row.rows[0]!.download_count, 1);
  });

  it('excludes a document belonging to another physician, and names it, rather than resolving it', async () => {
    const noteId = await newNote({ signed: true });
    const foreignDocId = randomUUID();
    await db.withoutActor((tx) =>
      tx.query(
        `INSERT INTO public.patient_documents (id, physician_id, patient_id, patient_name, file_name, file_path, file_type, file_size)
         VALUES ($1, $2, $3, 'Other Patient', 'x.pdf', $4, 'application/pdf', 10)`,
        [foreignDocId, otherPhysicianId, otherPatientId, `${otherPhysicianId}/documents/x.pdf`],
      ),
    );
    const res = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId, selection: { includeNote: true, addendumIds: [], instructionIds: [], attachmentIds: [foreignDocId] } }),
    });
    const body = (await res.json()) as PacketResponse;
    assert.equal(res.status, 201);
    assert.ok(body.manifest!.excluded.some((e) => e.item.includes(foreignDocId) && /not on this chart/.test(e.reason)));
    await db.withoutActor((tx) => tx.query(`DELETE FROM public.patient_documents WHERE id = $1`, [foreignDocId]));
  });

  it('refuses a key outside the physician\'s own storage prefix rather than fetching it', async () => {
    const noteId = await newNote({ signed: true });
    const rogueId = randomUUID();
    // A row whose file_path was somehow set to point outside this physician's
    // prefix -- the data API cannot normally produce this, but the storage
    // layer must not trust the row regardless of how it got there.
    await db.withoutActor((tx) =>
      tx.query(
        `INSERT INTO public.patient_documents (id, physician_id, patient_id, patient_name, file_name, file_path, file_type, file_size)
         VALUES ($1, $2, $3, 'Visit Packet Patient', 'x.pdf', $4, 'application/pdf', 10)`,
        [rogueId, physicianId, patientId, `${otherPhysicianId}/documents/x.pdf`],
      ),
    );
    const res = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId, selection: { includeNote: true, addendumIds: [], instructionIds: [], attachmentIds: [rogueId] } }),
    });
    const body = (await res.json()) as PacketResponse;
    assert.equal(res.status, 201);
    assert.ok(body.manifest!.excluded.some((e) => /storage location could not be verified/.test(e.reason)));
    await db.withoutActor((tx) => tx.query(`DELETE FROM public.patient_documents WHERE id = $1`, [rogueId]));
  });

  // --- retry ------------------------------------------------------------------
  it('fails a background build cleanly when storage is unreachable, then succeeds on retry', async () => {
    const noteId = await newNote({ signed: false }); // not selected, so only attachments carry the build
    const attachmentIds = await Promise.all([1, 2, 3, 4].map(() => addAttachment(50)));

    storeUp = false;
    const res = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId, selection: { includeNote: false, addendumIds: [], instructionIds: [], attachmentIds } }),
    });
    const queued = (await res.json()) as PacketResponse;
    const failed = await pollReady(queued.id);
    assert.equal(failed.status, 'failed');
    assert.ok(typeof failed.failure === 'string' && failed.failure.length > 0);
    assert.equal(failed.canRetry, true);

    storeUp = true;
    const retryRes = await call(`/visit-packets/${queued.id}/retry`, { method: 'POST' });
    assert.equal(retryRes.status, 202);
    const ready = await pollReady(queued.id);
    assert.equal(ready.status, 'ready');
    assert.ok(ready.manifest!.included.some((s) => /4 attachments/.test(s)));
  });

  it('refuses to retry a packet that has not failed, and refuses past the attempt limit', async () => {
    const noteId = await newNote({ signed: true });
    const res = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId, selection: { includeNote: true, addendumIds: [], instructionIds: [], attachmentIds: [] } }),
    });
    const { id } = (await res.json()) as PacketResponse;
    // Inline packets are 'ready' immediately and delivery 'inline'.
    assert.equal((await call(`/visit-packets/${id}/retry`, { method: 'POST' })).status, 409);

    // Directly drive a stored row to a maxed-out failure state and confirm the route honours it.
    const stuckId = randomUUID();
    await db.withoutActor((tx) =>
      tx.query(
        `INSERT INTO public.visit_packets (id, physician_id, note_id, patient_id, selection, status, delivery, attempts, failure)
         VALUES ($1, $2, $3, $4, '{"includeNote":true,"addendumIds":[],"instructionIds":[],"attachmentIds":[]}'::jsonb, 'failed', 'stored', 5, 'boom')`,
        [stuckId, physicianId, noteId, patientId],
      ),
    );
    const stuckRes = await call(`/visit-packets/${stuckId}/retry`, { method: 'POST' });
    assert.equal(stuckRes.status, 409);
    await db.withoutActor((tx) => tx.query(`DELETE FROM public.visit_packets WHERE id = $1`, [stuckId]));
  });

  // --- expiry and discard -------------------------------------------------------
  it('refuses a download past expires_at, and the purge job then clears the object but keeps the row as history', async () => {
    const noteId = await newNote({ signed: true });
    const attachmentIds = await Promise.all([1, 2, 3, 4].map(() => addAttachment(20)));
    const res = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId, selection: { includeNote: false, addendumIds: [], instructionIds: [], attachmentIds } }),
    });
    const queued = (await res.json()) as PacketResponse;
    const ready = await pollReady(queued.id);
    assert.equal(ready.status, 'ready');

    await db.withoutActor((tx) => tx.query(`UPDATE public.visit_packets SET expires_at = now() - interval '1 minute' WHERE id = $1`, [queued.id]));
    const expiredRes = await call(`/visit-packets/${queued.id}/download`);
    assert.equal(expiredRes.status, 410);

    const before = deletedKeys.length;
    const purgeResult = await runVisitPacketPurge({ dryRun: false });
    assert.ok(purgeResult.purged >= 1);
    assert.ok(deletedKeys.length > before, 'the purge actually deletes the stored object');

    const row = await db.withoutActor((tx) =>
      tx.query<{ status: string; object_key: string | null; manifest: unknown }>(
        `SELECT status, object_key, manifest FROM public.visit_packets WHERE id = $1`,
        [queued.id],
      ),
    );
    assert.equal(row.rows[0]!.status, 'expired');
    assert.equal(row.rows[0]!.object_key, null);
    assert.ok(row.rows[0]!.manifest, 'the manifest -- the history -- survives expiry');
  });

  it('discards a ready inline packet outright, and a ready stored packet along with its object', async () => {
    const noteId = await newNote({ signed: true });

    const inlineRes = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId, selection: { includeNote: true, addendumIds: [], instructionIds: [], attachmentIds: [] } }),
    });
    const inline = (await inlineRes.json()) as PacketResponse;
    assert.equal((await call(`/visit-packets/${inline.id}`, { method: 'DELETE' })).status, 204);
    assert.equal((await call(`/visit-packets/${inline.id}`)).status, 404);

    const attachmentIds = await Promise.all([1, 2, 3, 4].map(() => addAttachment(20)));
    const storedRes = await call(`/visit-packets`, {
      method: 'POST',
      body: JSON.stringify({ noteId, selection: { includeNote: false, addendumIds: [], instructionIds: [], attachmentIds } }),
    });
    const queued = (await storedRes.json()) as PacketResponse;
    await pollReady(queued.id);
    const key = (
      await db.withoutActor((tx) => tx.query<{ object_key: string }>(`SELECT object_key FROM public.visit_packets WHERE id = $1`, [queued.id]))
    ).rows[0]!.object_key;
    assert.ok(objects.has(key));

    assert.equal((await call(`/visit-packets/${queued.id}`, { method: 'DELETE' })).status, 204);
    assert.ok(!objects.has(key), 'discarding a stored packet removes its object');
    assert.equal((await call(`/visit-packets/${queued.id}`)).status, 404);
  });

  it('names each letter or form it leaves out, and keeps a readable signature with the letter', async () => {
    const noteId = await newNote({ signed: true });
    const missing = randomUUID();
    const plainId = randomUUID();
    const markedId = randomUUID();
    const signedId = randomUUID();
    const brokenId = randomUUID();
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    await db.withoutActor((tx) => tx.query(
      `INSERT INTO public.chart_letters (id, physician_id, patient_id, patient_name, kind, title, text, file_name, recipient, content_hash, signature_applied, signature_image)
       VALUES
         ($1,$2,$3,'Visit Packet','referral_letter','Cardiology letter','Plain letter body.','plain.txt','Dr. Synthetic','',false,null),
         ($4,$2,$3,'Visit Packet','referral_letter','Letter with a mark',$5,'mark.txt','Dr. Synthetic','',false,null),
         ($6,$2,$3,'Visit Packet','referral_letter','Signed letter','Signed body.','signed.txt','Dr. Synthetic','',true,$7),
         ($8,$2,$3,'Visit Packet','work_note','Broken signature note','Body.','broken.txt','','',true,'not-an-image')`,
      [plainId, physicianId, patientId, markedId, 'Plain body \u{1F600}', signedId, png, brokenId],
    ));
    const built = await buildDirect(noteId, {
      includeNote: true,
      letterIds: [missing, markedId, signedId, brokenId],
      completedFormIds: [plainId],
    });
    const names = built.manifest.excluded.map((entry) => `${entry.item} — ${entry.reason}`);
    assert.ok(names.some((line) => line.startsWith(`Letter ${missing.slice(0, 8)} — not on this chart`)), names.join('\n'));
    assert.ok(names.some((line) => line.startsWith('Letter with a mark — ') && /cannot render a character/.test(line)), names.join('\n'));
    assert.ok(names.some((line) => line === 'Cardiology letter — not a completed form'), names.join('\n'));
    assert.ok(names.some((line) => line === 'Broken signature note — the saved signature image could not be placed'), names.join('\n'));
    assert.ok(built.manifest.included.includes('Signed letter'));
    assert.equal(built.manifest.excluded.some((entry) => entry.item === 'Signed letter'), false);
  });
});
