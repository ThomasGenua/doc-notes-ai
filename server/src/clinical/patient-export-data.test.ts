import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolClient } from 'pg';
import { collectPatientExport, EXPORT_TABLES,VISIT_EXPORT_QUERIES } from './patient-export-data.js';

function fixture(options: { missing?: boolean; failTable?: string; failAudit?: boolean; large?: boolean } = {}) {
  const calls: Array<{ sql: string; args: unknown[] }> = [];
  const tx = { query: async (sql: string, args: unknown[] = []) => {
    calls.push({ sql, args });
    if (sql.includes('SELECT * FROM public.patients')) return { rows: options.missing ? [] : [{ id: 'patient', allergies: ['latex'] }] };
    if (options.failTable && sql.includes(`FROM public.${options.failTable} r`)) throw new Error('private database details');
    if (options.failAudit && sql.startsWith('INSERT INTO public.audit_logs')) throw new Error('audit unavailable');
    if (sql.includes('FROM public.patient_notes r')) {
      if (options.large) return { rows: [{ id: '1', note_text: 'x'.repeat(33 * 1024 * 1024) }] };
      return { rows: args[2] === null ? Array.from({ length: 250 }, (_, i) => ({ id: String(i) })) : [{ id: 'last' }] };
    }
    return { rows: [] };
  } } as unknown as Pick<PoolClient, 'query'>;
  return { tx, calls };
}

describe('patient record export collection', () => {
  it('pages through all rows, scopes each query, then records preparation', async () => {
    const { tx, calls } = fixture();
    const bundle = await collectPatientExport(tx, 'physician', 'patient');
    assert.equal(bundle.manifest.counts.notes, 251);
    assert.equal(bundle.manifest.included_tables.length, EXPORT_TABLES.length+Object.keys(VISIT_EXPORT_QUERIES).length);
    for(const sql of Object.values(VISIT_EXPORT_QUERIES)){assert.ok(sql.includes('patient_id=$1'));assert.ok(sql.includes('physician_id=$2'));assert.ok(!/mutation_id|fingerprint|request_hash/.test(sql));}
    const pages = calls.filter(c => c.sql.includes('FROM public.patient_notes r'));
    assert.equal(pages.length, 2);
    assert.deepEqual(pages[1]!.args, ['patient', 'physician', '249', 250]);
    for (const query of calls.filter(c => c.sql.includes('ORDER BY r.id'))) {
      assert.ok(query.sql.includes('physician_id=$2'));
      assert.ok(query.sql.includes('patient_id=$1'));
    }
    assert.ok(calls.at(-1)!.sql.startsWith('INSERT INTO public.audit_logs'));
    assert.ok(!calls.find(c => c.sql.includes('FROM public.patient_instruction_drafts r'))!.sql.includes('r.*'));
    const workspaceSelection = calls.find(c => c.sql.includes('FROM public.scribe_workspaces r'))!.sql;
    assert.ok(workspaceSelection.includes('r.payload'));
    for (const secret of ['r.*', 'owner_session', 'mutation_id', 'payload_hash']) assert.ok(!workspaceSelection.includes(secret));
    const handoffSelection = calls.find(c => c.sql.includes('FROM public.task_handoffs r'))!.sql;
    assert.ok(handoffSelection.includes('r.instructions')); assert.ok(!handoffSelection.includes('mutation_id')); assert.ok(!handoffSelection.includes('r.*'));
    const audioSelection = calls.find(c => c.sql.includes('FROM public.note_audio_indexes r'))!.sql;
    assert.ok(audioSelection.includes("-ARRAY['speaker_mutation_id','speaker_mutation_hash','speaker_previous_state']"));
    assert.ok(audioSelection.includes('r.id,')); // cursor remains available outside the stripped clinical JSON
    assert.ok(calls.find(c=>c.sql.includes('FROM public.clinic_action_links r'))!.sql.includes("to_jsonb(r)-'request_hash'"));
    assert.ok(calls.find(c=>c.sql.includes('FROM public.clinic_pdf_drafts r'))!.sql.includes("-ARRAY['mutation_id','mutation_hash']"));
    assert.ok(calls.find(c => c.sql.includes('FROM public.note_addenda r'))!.sql.includes('n.id=r.note_id'));
    for (const [table, column] of [['referrals', 'idempotency_key'], ['encounter_recordings', 'segment_keys'], ['visit_packets', 'object_key']] as const) {
      assert.ok(calls.find(c => c.sql.includes(`FROM public.${table} r`))!.sql.includes(`-ARRAY['${column}']`), table);
    }
    assert.ok(calls.find(c=>c.sql.includes('FROM private.booking_issue_reviews e'))?.sql.includes('r.patient_id=$1 AND r.physician_id=$2'));
    for (const table of ['tasks', 'referrals', 'patient_ai_consent_events', 'note_supplements', 'emr_handoffs', 'appointment_briefs', 'booking_issue_reviews', 'visit_accounts', 'visit_account_events', 'clinical_actions', 'patient_watches']) {
      assert.ok(bundle.manifest.included_tables.includes(table as never), table);
    }
  });
  it('does not query clinical sections for an unavailable chart', async () => {
    const { tx, calls } = fixture({ missing: true });
    await assert.rejects(collectPatientExport(tx, 'other', 'patient'), { status: 404 });
    assert.equal(calls.length, 2);
  });
  it('refuses the whole bundle when any section fails', async () => {
    const { tx, calls } = fixture({ failTable: 'patient_instruction_versions' });
    await assert.rejects(collectPatientExport(tx, 'physician', 'patient'));
    assert.ok(!calls.some(c => c.sql.startsWith('INSERT')));
  });
  it('refuses disclosure when audit recording fails', async () => {
    await assert.rejects(collectPatientExport(fixture({ failAudit: true }).tx, 'physician', 'patient'));
  });
  it('refuses oversized exports rather than returning truncated data', async () => {
    await assert.rejects(collectPatientExport(fixture({ large: true }).tx, 'physician', 'patient'), { status: 413 });
  });
});
