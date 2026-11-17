import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL);
describe('scribe consent and transcript retention', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let purge: typeof import('./purge-transcripts.js');
  let config: typeof import('../config.js')['config'];
  const physician = randomUUID();
  const other = randomUUID();
  const actor = { userId: physician, email: `retention-${physician}@test.local` };
  const ids: string[] = [];
  // Every note belongs to a chart in the live build (patient_notes_patient_required).
  const patientOf: Record<string, string> = { [physician]: randomUUID(), [other]: randomUUID() };
  before(async () => {
    db = await import('../db.js');
    purge = await import('./purge-transcripts.js');
    config = (await import('../config.js')).config;
    await db.withoutActor(tx => tx.query(`INSERT INTO public.users (id, email, email_confirmed_at)
      VALUES ($1, $2, now()), ($3, $4, now())`, [physician, actor.email, other, `retention-${other}@test.local`]));
    await db.withoutActor(tx => tx.query(`INSERT INTO public.patients (id, physician_id, first_name, last_name)
      VALUES ($1, $2, 'Synthetic', 'Patient'), ($3, $4, 'Synthetic', 'Patient')`,
      [patientOf[physician], physician, patientOf[other], other]));
  });
  after(async () => {
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  async function note(overrides: { owner?: string; turnsOnly?: boolean; signed?: boolean } = {}) {
    const id = randomUUID(); ids.push(id);
    await db.withoutActor(tx => tx.query(`INSERT INTO public.patient_notes
      (id, physician_id, patient_id, patient_name, notes, ai_draft, transcript, transcript_turns, status,
       ai_consent_confirmed_at, ai_consent_notice_version)
      VALUES ($1, $2, $5, 'Synthetic consultation', 'Synthetic reviewed note', 'Synthetic AI draft', $3,
        '[{"speaker":"patient","text":"Synthetic words"}]', $4, now(), '2026-09-28')`,
      [id, overrides.owner ?? physician, overrides.turnsOnly ? null : 'Synthetic words', overrides.signed ? 'approved' : 'soap_pending',
       patientOf[overrides.owner ?? physician]]));
    return id;
  }
  async function age(id: string, hours: number) {
    // Simulate time passing without changing the wall clock. Only synthetic
    // fixture creation uses this bypass, inside one scratch transaction.
    await db.withoutActor(async tx => {
      await tx.query('ALTER TABLE public.patient_notes DISABLE TRIGGER aaa_scribe_retention_and_consent');
      await tx.query(`UPDATE public.patient_notes SET created_at = now() - make_interval(hours => $2::int) WHERE id = $1`, [id, hours]);
      await tx.query('ALTER TABLE public.patient_notes ENABLE TRIGGER aaa_scribe_retention_and_consent');
    });
  }
  const row = async (id: string) => (await db.withoutActor(tx => tx.query('SELECT * FROM public.patient_notes WHERE id = $1', [id]))).rows[0];

  it('rejects missing scribe consent but permits manual notes', async () => {
    await assert.rejects(db.withActor(actor, tx => tx.query(`INSERT INTO public.patient_notes
      (physician_id, patient_id, patient_name, notes, ai_draft, status) VALUES ($1, $2, 'Synthetic', 'Manual text', 'AI text', 'draft')`, [physician, patientOf[physician]])),
      (error: any) => error.code === '23514');
    const manual = await db.withActor(actor, tx => tx.query(`INSERT INTO public.patient_notes
      (physician_id, patient_id, patient_name, notes, status) VALUES ($1, $2, 'Synthetic', 'Manual text', 'draft') RETURNING id`, [physician, patientOf[physician]]));
    assert.ok(manual.rows[0].id);
    const scribed = await note();
    assert.equal((await row(scribed)).patient_id, patientOf[physician]);
    await assert.rejects(db.withActor(actor, tx => tx.query(`UPDATE public.patient_notes SET ai_consent_confirmed_at = NULL WHERE id = $1`, [scribed])),
      (error: any) => error.code === '42501');
    await assert.rejects(db.withActor(actor, tx => tx.query(`UPDATE public.patient_notes SET ai_draft = 'AI text' WHERE id = $1`, [manual.rows[0].id])),
      (error: any) => error.code === '23514');
  });

  it('clears both transcripts atomically on signing, hashes the result, and retains the note and consent', async () => {
    const id = await note();
    await db.withActor(actor, tx => tx.query(`INSERT INTO public.note_drafts (note_id, physician_id, notes, transcript)
      VALUES ($1, $2, 'Synthetic unsaved note', 'Synthetic draft transcript')`, [id, physician]));
    const before = await row(id);
    const { rows: [signed] } = await db.withActor(actor, tx => tx.query(`UPDATE public.patient_notes SET status = 'approved'
      WHERE id = $1 RETURNING transcript, transcript_turns, notes, signed_at, signed_by, content_hash, version, ai_consent_confirmed_at`, [id]));
    assert.equal(signed.transcript, null);
    assert.equal(signed.transcript_turns, null);
    assert.equal(signed.notes, before.notes);
    assert.ok(signed.signed_at);
    assert.equal(signed.signed_by, physician);
    assert.equal(signed.version, before.version + 1);
    assert.deepEqual(signed.ai_consent_confirmed_at, before.ai_consent_confirmed_at);
    const checks = await db.withoutActor(async tx => {
      const hash = await tx.query('SELECT content_hash = public.patient_note_content_hash(n) AS valid FROM public.patient_notes n WHERE id = $1', [id]);
      const drafts = await tx.query('SELECT transcript, notes FROM public.note_drafts WHERE note_id = $1', [id]);
      const revisions = await tx.query(`SELECT count(*)::int AS count FROM public.note_revisions WHERE note_id = $1
        AND (snapshot ? 'transcript' OR snapshot ? 'transcript_turns')`, [id]);
      return { hash: hash.rows[0], draft: drafts.rows[0], revisions: revisions.rows[0].count };
    });
    assert.equal(checks.hash.valid, true);
    assert.equal(checks.draft.transcript, null);
    assert.equal(checks.draft.notes, 'Synthetic unsaved note');
    assert.equal(checks.revisions, 0);
    for (const change of ["notes = 'Changed'", "status = 'draft'", "ai_consent_notice_version = 'forged'", 'version = 1']) {
      await assert.rejects(db.withActor(actor, tx => tx.query(`UPDATE public.patient_notes SET ${change} WHERE id = $1`, [id])));
    }
    // A stale client must not restore a signed transcript.
    await db.withActor(actor, tx => tx.query(`UPDATE public.patient_notes SET transcript = 'Stale', transcript_turns = '[]' WHERE id = $1`, [id]));
    assert.equal((await row(id)).transcript, null);
    const direct = await note({ signed: true });
    assert.equal((await row(direct)).transcript, null);
  });

  it('applies the signing cleanup to legacy final notes and can replay migration 0014', async () => {
    const migration = readFileSync(new URL('../../migrations/0014_scribe_consent_and_transcript_retention.sql', import.meta.url), 'utf8');
    const id = randomUUID();
    await db.withoutActor(async tx => {
      await tx.query('ALTER TABLE public.patient_notes DISABLE TRIGGER aaa_scribe_retention_and_consent');
      await tx.query(`INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, status, notes, transcript, transcript_turns)
        VALUES ($1, $2, $3, 'Synthetic legacy consultation', 'approved', 'Synthetic signed note', 'Synthetic legacy transcript', '[]')`, [id, physician, patientOf[physician]]);
      await tx.query('ALTER TABLE public.patient_notes ENABLE TRIGGER aaa_scribe_retention_and_consent');
      const { rows: [before] } = await tx.query('SELECT signed_at, signed_by FROM public.patient_notes WHERE id = $1', [id]);
      await tx.query(migration);
      await tx.query(migration);
      const { rows: [after] } = await tx.query('SELECT * FROM public.patient_notes WHERE id = $1', [id]);
      assert.equal(after.transcript, null); assert.equal(after.transcript_turns, null);
      assert.equal(after.notes, 'Synthetic signed note');
      assert.deepEqual(after.signed_at, before.signed_at); assert.equal(after.signed_by, before.signed_by);
    });
  });

  it('purges only expired unsigned working text across physicians, supports dry-run and is idempotent', async () => {
    const old = await note(); const turnsOnly = await note({ owner: other, turnsOnly: true }); const fresh = await note();
    const signed = await note({ signed: true });
    await age(old, 49); await age(turnsOnly, 49);
    await db.withoutActor(tx => tx.query(`INSERT INTO public.note_drafts (note_id, physician_id, notes, transcript)
      VALUES ($1, $2, 'Synthetic draft body', NULL)`, [old, physician]));
    const before = await row(old);
    assert.equal(config.TRANSCRIPT_RETENTION_HOURS, 48);
    const preview = await purge.runTranscriptPurge({ dryRun: true });
    assert.equal(preview.purged, 2);
    assert.equal((await row(old)).transcript, 'Synthetic words');
    const result = await purge.runTranscriptPurge();
    assert.equal(result.purged, 2);
    for (const id of [old, turnsOnly]) {
      const current = await row(id);
      assert.equal(current.transcript, null);
      assert.equal(current.transcript_turns, null);
      assert.equal(current.notes, before.notes);
      assert.equal(current.status, 'soap_pending');
    }
    assert.equal((await row(fresh)).transcript, 'Synthetic words');
    assert.equal((await row(signed)).status, 'approved');
    assert.equal((await purge.runTranscriptPurge()).purged, 0);
    assert.deepEqual(Object.keys(result).sort(), ['draftsPurged', 'dryRun', 'purged']);
    const shorter = await note(); await age(shorter, 25);
    await db.withoutActor(tx => tx.query(`INSERT INTO public.note_drafts (note_id, physician_id, notes, transcript)
      VALUES ($1, $2, 'Synthetic draft body', 'Synthetic draft transcript')`, [shorter, physician]));
    config.TRANSCRIPT_RETENTION_HOURS = 24;
    try { const result = await purge.runTranscriptPurge(); assert.equal(result.purged, 1); assert.equal(result.draftsPurged, 1); }
    finally { config.TRANSCRIPT_RETENTION_HOURS = 48; }
  });

  it('omits transcripts before audit hashing, including nested revisions, with an intact chain', async () => {
    const { rows: [audit] } = await db.withoutActor(tx => tx.query(`SELECT count(*)::int AS count FROM public.audit_logs
      WHERE physician_id = ANY($1::uuid[]) AND table_name IN ('patient_notes', 'note_revisions', 'note_drafts')
        AND (old_values IS DISTINCT FROM public.without_working_transcripts(old_values)
          OR new_values IS DISTINCT FROM public.without_working_transcripts(new_values))`, [[physician, other]]));
    assert.equal(audit.count, 0);
    const { rows } = await db.withoutActor(tx => tx.query('SELECT * FROM public.verify_audit_chain() WHERE physician_id = ANY($1::uuid[])', [[physician, other]]));
    assert.ok(rows.length > 0);
    for (const chain of rows) { assert.equal(Number(chain.broken_links), 0); assert.equal(Number(chain.forked_rows), 0); }
    // Verify the digest itself as well as predecessor linkage.
    const { rows: [digest] } = await db.withoutActor(tx => tx.query(`SELECT count(*)::int AS count FROM public.audit_logs r
      WHERE physician_id = ANY($1::uuid[]) AND row_hash IS DISTINCT FROM encode(digest(
      prev_hash || seq::text || id::text || physician_id::text || COALESCE(actor_id::text,'') || action ||
      table_name || COALESCE(record_id::text,'') || COALESCE(patient_id::text,'') || COALESCE(old_values::text,'') ||
      COALESCE(new_values::text,'') || created_at::text, 'sha256'), 'hex')`, [[physician, other]]));
    assert.equal(digest.count, 0);
  });

  it('redacts legacy audit copies with a recorded, idempotent rebaseline and keeps audit updates blocked', async () => {
    const migration = readFileSync(new URL('../../migrations/0015_remove_legacy_audit_transcripts.sql', import.meta.url), 'utf8');
    await db.withoutActor(async tx => {
      const { rows: [before] } = await tx.query(`SELECT count(*)::int AS count FROM public.audit_chain_rebaselines WHERE migration = '0015_remove_legacy_audit_transcripts'`);
      await tx.query('ALTER TABLE public.audit_logs DISABLE TRIGGER aaa_omit_audit_transcript');
      await tx.query(`INSERT INTO public.audit_logs (physician_id, action, table_name, new_values)
        VALUES ($1, 'create', 'note_revisions', '{"snapshot":{"transcript":"Synthetic legacy words","notes":"Synthetic note"}}')`, [physician]);
      await tx.query('ALTER TABLE public.audit_logs ENABLE TRIGGER aaa_omit_audit_transcript');
      await tx.query(migration);
      await tx.query(migration);
      const { rows } = await tx.query(`SELECT count(*)::int AS count FROM public.audit_chain_rebaselines WHERE migration = '0015_remove_legacy_audit_transcripts'`);
      assert.equal(rows[0].count, before.count + 1);
      const { rows: payloads } = await tx.query(`SELECT new_values FROM public.audit_logs WHERE physician_id = $1 AND table_name = 'note_revisions' ORDER BY seq DESC LIMIT 1`, [physician]);
      assert.equal(payloads[0].new_values.snapshot.transcript, undefined);
      assert.equal(payloads[0].new_values.snapshot.notes, 'Synthetic note');
    });
    const denied = await db.withActor(actor, tx => tx.query(`UPDATE public.audit_logs SET action = 'delete' WHERE physician_id = $1`, [physician]));
    assert.equal(denied.rowCount, 0, 'RLS must hide every audit row from UPDATE');
    const { rows: [trigger] } = await db.withoutActor(tx => tx.query(`SELECT tgenabled FROM pg_trigger WHERE tgname = 'audit_logs_no_update'`));
    assert.equal(trigger.tgenabled, 'O');
    const { rows: [chain] } = await db.withoutActor(tx => tx.query('SELECT * FROM public.verify_audit_chain() WHERE physician_id = $1', [physician]));
    assert.equal(Number(chain.broken_links), 0);
    assert.equal(Number(chain.forked_rows), 0);
  });
});
