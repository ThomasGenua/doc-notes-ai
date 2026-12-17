import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';

describe('patient export HTTP and database boundaries', { skip: !process.env.DATABASE_URL }, () => {
  let db: typeof import('../db.js'), app: Server, base: string, token: string, otherToken: string;
  const actor = { userId: randomUUID(), email: `export-${randomUUID()}@example.test` };
  const other = { userId: randomUUID(), email: `export-${randomUUID()}@example.test` };
  const patient = randomUUID();
  before(async () => {
    db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    const { buildApp } = await import('../app.js');
    await db.withoutActor(async tx => {
      for (const user of [actor, other]) await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES ($1,$2,now())', [user.userId, user.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,allergies) VALUES ($1,$2,'Synthetic','Export',ARRAY['latex'])", [patient, actor.userId]);
    });
    await db.withActor(actor, async tx => {
      await tx.query("INSERT INTO public.patient_notes(physician_id,patient_id,patient_name,notes) SELECT $1,$2,'Synthetic Export','Synthetic note' FROM generate_series(1,251)", [actor.userId, patient]);
      await tx.query("INSERT INTO public.patient_instructions(patient_id,physician_id,title,source_text,language) VALUES ($1,$2,'Synthetic instructions','Synthetic content','fr')", [patient, actor.userId]);
    });
    token = await issueAccessToken(actor); otherToken = await issueAccessToken(other);
    app = createServer(buildApp()); await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
  });
  after(async () => { if (app) await new Promise<void>(r => app.close(() => r())); await db?.pool.end(); if (db?.adminPool !== db?.pool) await db?.adminPool.end(); });
  const call = (id: string, auth?: string) => fetch(`${base}/patients/${id}/access-export`, { method: 'POST', headers: auth ? { Authorization: `Bearer ${auth}` } : {} });
  it('requires authentication and valid identifiers', async () => {
    assert.equal((await call(patient)).status, 401);
    assert.equal((await call('invalid', token)).status, 400);
  });
  it('refuses a different physician and nonexistent records identically', async () => {
    assert.equal((await call(patient, otherToken)).status, 404);
    assert.equal((await call(randomUUID(), token)).status, 404);
  });
  it('includes all pages and instruction snapshots and records an audited export', async () => {
    const response = await call(patient, token);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const bundle = await response.json() as { notes: unknown[]; instructions: unknown[]; instruction_versions: unknown[]; allergies: string[]; manifest: { counts: Record<string, number> } };
    assert.equal(bundle.notes.length, 251);
    assert.equal(bundle.instructions.length, 1);
    assert.equal(bundle.instruction_versions.length, 1);
    assert.deepEqual(bundle.allergies, ['latex']);
    assert.equal(bundle.manifest.counts.notes, 251);
    const audit = await db.withActor(actor, tx => tx.query("SELECT new_values FROM public.audit_logs WHERE patient_id=$1 AND action='export'", [patient]));
    assert.equal(audit.rows.length, 1);
    assert.equal(audit.rows[0].new_values.export_type, 'patient_access_bundle_prepared');
  });
  it('never assembles a bundle from two snapshots when another session edits the chart', async () => {
    const { collectPatientExport } = await import('./patient-export-data.js');
    // This used to assert the pre-edit value, i.e. that no retry happened. The audit
    // chain can now refuse one append when another session appended inside the same
    // window (20261127120000_audit-chain-tip.sql), and withActor runs the export again
    // on a fresh snapshot instead of failing the clinician request.
    //
    // Which snapshot wins is not the property that matters: an access export may
    // legitimately include a note written while the request was in flight. A bundle
    // assembled from two different points in time is the defect, so the concurrent
    // writer edits the patient row AND its notes in one transaction, and the bundle
    // must agree with itself.
    let firstAttempt = true;
    const bundle = await db.withActor(actor, async tx => {
      await tx.query('SELECT id FROM public.patients WHERE id=$1', [patient]);
      if (firstAttempt) {
        firstAttempt = false;
        // One transaction, two tables: pg cannot send both statements in one
        // parameterised query, and the point is that they commit together.
        await db.withActor(actor, async otherTx => {
          await otherTx.query("UPDATE public.patients SET first_name='Changed' WHERE id=$1", [patient]);
          await otherTx.query("UPDATE public.patient_notes SET notes='Changed note' WHERE patient_id=$1", [patient]);
        });
      }
      return collectPatientExport(tx, actor.userId, patient);
    }, { repeatableRead: true });

    // The control: the concurrent edit must have forced the retry, or this test
    // passes without exercising the refusal it exists for. A bundle still showing
    // the pre-edit value means no append was refused and the case went untested.
    assert.equal(bundle.patient.first_name, 'Changed', 'expected the retried snapshot to include the concurrent edit');
    // The export spreads its sections onto the bundle, so the notes array is a
    // property of the returned object rather than of its declared type.
    const noteRows = (bundle as unknown as { notes: Array<{ notes?: string; note_text?: string }> }).notes;
    const notes = new Set(noteRows.map(n => n.notes ?? n.note_text));
    assert.equal(notes.size, 1, 'every note must come from one snapshot');
    const expected = bundle.patient.first_name === 'Changed' ? 'Changed note' : 'Synthetic note';
    assert.deepEqual(
      [...notes],
      [expected],
      `the patient row (${bundle.patient.first_name}) and the notes must come from the same snapshot`,
    );
  });
  // A draft is working material, not part of the signed chart, and a research
  // thread is patient-free material owned by the physician. Both are absent
  // from EXPORT_TABLES on purpose; this test makes that a decision rather than
  // an omission. It needs the admin role only to remove the research thread,
  // whose policy deliberately grants no DELETE to the clinician.
  it('excludes working visit document drafts, patient-free research threads and reading lists', { skip: !process.env.DATABASE_ADMIN_URL }, async () => {
    const { EXPORT_TABLES, VISIT_EXPORT_QUERIES } = await import('./patient-export-data.js');
    const tables = EXPORT_TABLES.map(([, table]) => table as string);
    for (const table of ['visit_document_drafts', 'research_threads', 'research_collections']) {
      assert.equal(tables.includes(table), false, `${table} must not be an export table`);
      assert.equal(
        Object.values(VISIT_EXPORT_QUERIES).some(sql => sql.includes(table)),
        false,
        `${table} must not appear in a dedicated visit export query`,
      );
    }

    const noteId = randomUUID();
    const draftId = randomUUID();
    const threadId = randomUUID();
    const collectionId = randomUUID();
    const collectionMarker = `READING-LIST-${randomUUID()}`;
    const draftMarker = `UNSIGNED-DRAFT-${randomUUID()}`;
    const threadMarker = `RESEARCH-THREAD-${randomUUID()}`;
    try {
      await db.withActor(actor, async tx => {
        await tx.query(
          "INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes) VALUES($1,$2,$3,'Synthetic Export','Synthetic signed note')",
          [noteId, actor.userId, patient],
        );
        await tx.query(
          `INSERT INTO private.visit_document_drafts
             (id,physician_id,patient_id,note_id,kind,title,request_prompt,content,mutation_id,request_hash)
           VALUES($1,$2,$3,$4,'referral','Synthetic unsigned draft','Draft a synthetic letter.',$5,$1,$6)`,
          [draftId, actor.userId, patient, noteId, draftMarker, 'a'.repeat(64)],
        );
        await tx.query(
          `INSERT INTO private.research_collections(id,physician_id,title,entries,mutation_id,request_hash)
           VALUES($1,$2,$3,$4::jsonb,$1,$5)`,
          [collectionId, actor.userId, collectionMarker, JSON.stringify([{ pmid:'12345',hash:'a'.repeat(64),title:'Synthetic',read:true,starred:false }]), 'a'.repeat(64)],
        );
        await tx.query(
          `INSERT INTO private.research_threads(id,physician_id,title,mode,payload,mutation_id,request_hash)
           VALUES($1,$2,$3,'cited_chat',$4::jsonb,$1,$5)`,
          [threadId, actor.userId, threadMarker, JSON.stringify({ question: 'Synthetic patient-free question', sources: [], turns: [] }), 'b'.repeat(64)],
        );
      });

      const response = await call(patient, token);
      assert.equal(response.status, 200);
      const bundle = await response.json() as Record<string, unknown> & {
        manifest: { included_tables: string[] };
      };
      for (const key of ['visit_document_drafts', 'research_threads', 'research_collections']) {
        assert.equal(key in bundle, false, `${key} must not be a section of the bundle`);
        assert.equal(bundle.manifest.included_tables.includes(key), false, `${key} must not be listed as included`);
      }
      const serialized = JSON.stringify(bundle);
      assert.equal(serialized.includes(draftMarker), false, 'an unsigned visit draft must not reach the patient');
      assert.equal(serialized.includes(collectionMarker), false, 'a private reading list must not reach the patient');
      assert.equal(serialized.includes(threadMarker), false, 'a patient-free research thread must not reach the patient');
    } finally {
      await db.withoutActor(async tx => {
        await tx.query("SET LOCAL app.allow_destructive_purge='on'");
        await tx.query('DELETE FROM private.visit_document_drafts WHERE id=$1', [draftId]);
        await tx.query('DELETE FROM private.research_collections WHERE id=$1', [collectionId]);
        await tx.query('DELETE FROM private.research_threads WHERE id=$1', [threadId]);
        await tx.query('DELETE FROM public.patient_notes WHERE id=$1', [noteId]);
      });
    }
  });
  it('stores only bounded review summaries and refuses invalid enum values', async () => {
    await db.withActor(actor, tx => tx.query("INSERT INTO public.pilot_metric_events(physician_id,event,edited_sections,format_change,length_change,duration_ms) VALUES ($1,'note_approved',8,'bullets','shorter',1250)", [actor.userId]));
    await assert.rejects(db.withActor(actor, tx => tx.query("INSERT INTO public.pilot_metric_events(physician_id,event,format_change) VALUES ($1,'note_approved','free text')", [actor.userId])), { code: '23514' });
    await assert.rejects(db.withActor(actor, tx => tx.query("INSERT INTO public.pilot_metric_events(physician_id,event,edited_sections) VALUES ($1,'note_approved',32)", [actor.userId])), { code: '23514' });
  });
});
