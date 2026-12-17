import type { PoolClient } from 'pg';

export class PatientExportError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// These identifiers are fixed application code, never caller input. The export
// describes its scope rather than claiming to include every system at a clinic.
//
// DELIBERATELY EXCLUDED, not merely forgotten:
//   private.visit_document_drafts — unsaved/working multi-document visit drafts
//     (`WriteFromVisitCard`). A draft is not part of the signed chart, and an
//     export that carried working drafts would hand a patient a document their
//     clinician never issued. Only the issued artefact (a saved letter or a
//     signed note) belongs here.
//   private.research_threads — clinician-owned literature search threads. They
//     are patient-free working material that belongs to the physician, so they
//     are outside a patient access bundle even when a thread was saved while a
//     visit note was open.
// Both are also absent from VISIT_EXPORT_QUERIES below. Adding either back is a
// change of export policy; patient-export.test.ts pins the exclusion.
export const EXPORT_TABLES = [
  ['encounter_workspaces','encounter_workspaces'], ['encounter_work_events','encounter_work_events'], ['encounter_draft_reviews','encounter_draft_reviews'],
  ['clinical_workbenches','clinical_workbenches'], ['workbench_versions','workbench_versions'],
  ['workbench_consults','workbench_consults'], ['workbench_comments','workbench_comments'],
  ['care_cases','care_cases'], ['care_case_tasks','care_case_tasks'],
  ['practice_work_items','practice_work_items'], ['practice_work_events','practice_work_events'], ['care_delegate_grants','care_delegate_grants'],
  ['practice_work_openings','practice_work_openings'], ['referral_packages','referral_packages'], ['referral_package_events','referral_package_events'],
  ['result_message_releases','result_message_releases'], ['result_contact_work','result_contact_work'],
  ['result_response_drafts','result_response_drafts'],
  ['expected_results','expected_results'], ['conversation_work','portal_conversation_work'], ['workflow_history','daily_workflow_events'],
  ['document_message_releases','document_message_releases'], ['document_message_drafts','document_message_drafts'],
  ['document_intake_filings','document_intake_filings'], ['portal_messages','portal_messages'],
  ['clinic_action_links','clinic_action_links'],
  ['original_pdf_drafts','clinic_pdf_drafts'], ['original_pdf_draft_versions','clinic_pdf_draft_versions'],
  ['original_pdf_copies', 'clinic_pdf_copies'], ['visit_intakes', 'visit_intakes'],
  ['visit_intake_amendments','visit_intake_amendments'], ['visit_intake_reviews','visit_intake_reviews'],
  ['medication_comparison_reviews', 'medication_comparison_reviews'],
  ['result_followthrough', 'result_followthrough'], ['result_followthrough_events', 'result_followthrough_events'],
  ['problems', 'patient_problems'], ['medications', 'prescriptions'],
  ['vitals', 'vitals'], ['lab_orders', 'lab_orders'], ['lab_results', 'lab_results'],
  ['immunizations', 'immunizations'], ['notes', 'patient_notes'],
  ['appointments', 'appointments'], ['documents_manifest', 'patient_documents'],
  ['document_text_reviews', 'document_text_reviews'],
  ['task_handoffs', 'task_handoffs'], ['task_handoff_events', 'task_handoff_events'],
  ['insurance', 'patient_insurance'], ['care_plans', 'care_plans'],
  ['instructions', 'patient_instructions'], ['instruction_versions', 'patient_instruction_versions'],
  ['instruction_reviews', 'patient_instruction_reviews'], ['instruction_drafts', 'patient_instruction_drafts'],
  ['note_revisions', 'note_revisions'], ['note_addenda', 'note_addenda'],
  ['note_cosignatures', 'note_cosignatures'],
  ['audio_review_indexes', 'note_audio_indexes'],
  ['unfinished_visits', 'scribe_workspaces'],
  ['saved_letters', 'chart_letters'],
  ['letter_drafts', 'chart_letter_drafts'],
  ['letter_attachments', 'chart_letter_attachments'],
  ['referral_events', 'referral_events'],
  ['referral_exceptions', 'referral_exceptions'], ['referral_exception_history', 'referral_exception_events'],
  ['document_action_reviews', 'document_action_reviews'], ['document_action_receipts', 'document_action_receipts'],
  ['referrals', 'referrals'], ['follow_up_tasks', 'tasks'],
  ['ai_consent_events', 'patient_ai_consent_events'],
  ['recordings_manifest', 'encounter_recordings'], ['note_supplements', 'note_supplements'],
  ['emr_handoffs', 'emr_handoffs'], ['visit_packets', 'visit_packets'],
  ['pre_visit_briefs', 'appointment_briefs'],
] as const;

// Retry identities and object-storage keys: operational, not part of the record.
const OPERATIONAL_COLUMNS: Partial<Record<string, readonly string[]>> = {
  encounter_work_events:['request_hash','response'],
  workbench_versions:['request_hash'],workbench_consults:['request_hash'],
  practice_work_items:['request_hash'],practice_work_events:['request_hash'],care_delegate_grants:['request_hash'],
  referral_packages:['request_hash','letter_pdf','bundle'],referral_package_events:['request_hash'],
  daily_workflow_events:['request_hash','response'],
  document_message_releases:['request_hash'],document_message_drafts:['mutation_id','request_hash'],document_intake_filings:['request_hash'],
  referral_exceptions: ['mutation_id','mutation_hash'], referral_exception_events: ['request_hash'],
  document_action_reviews: ['mutation_id','mutation_hash'], document_action_receipts: ['fingerprint'],
  clinic_pdf_copies: ['rendered_pdf'], // Separate authorized history download; retain checksum and version in manifest.
  referrals: ['idempotency_key'], encounter_recordings: ['segment_keys'], visit_packets: ['object_key'],
};

const PAGE_SIZE = 250;
const MAX_ROWS = 50_000;
const MAX_BYTES = 32 * 1024 * 1024;
const NOTE_CHILDREN = new Set(['note_revisions', 'note_addenda', 'note_cosignatures']);
// Scheduling-only receipts and clinician-only chart drafts are behind dedicated
// routes rather than the generic public data API; include their record content.
export const VISIT_EXPORT_QUERIES={
  recovery_cases:'SELECT c.note_id,c.baseline,c.reason,c.opened_at,c.acknowledged_at,c.closed_at FROM private.recovery_cases c JOIN public.patient_notes n ON n.id=c.note_id AND n.physician_id=c.physician_id WHERE n.patient_id=$1 AND c.physician_id=$2 ORDER BY c.note_id',
  visit_accounts:'SELECT id,note_id,appointment_id,kind,stage,correction_due,paid_cents,reference,reason,packet,created_at,updated_at FROM private.visit_accounts WHERE patient_id=$1 AND physician_id=$2 ORDER BY id',
  visit_account_events:'SELECT e.account_id,e.revision,e.stage,e.reference,e.paid_cents,e.reason,e.created_at FROM private.visit_account_events e JOIN private.visit_accounts a ON a.id=e.account_id WHERE a.patient_id=$1 AND a.physician_id=$2 ORDER BY e.account_id,e.revision',
  clinical_actions:'SELECT id,kind,source_id,task_id,created_at FROM private.clinical_actions WHERE patient_id=$1 AND physician_id=$2 ORDER BY id',
  linked_research:'SELECT generation,since FROM private.patient_watches WHERE patient_id=$1 AND physician_id=$2 ORDER BY generation',
  visit_booking_requests:'SELECT id,note_id,practice_id,from_day,through_day,withdrawn_at,created_at FROM private.visit_booking_requests WHERE patient_id=$1 AND physician_id=$2 ORDER BY id',
  visit_booking_history:'SELECT l.request_id,l.revision,l.appointment_id FROM private.visit_booking_links l JOIN private.visit_booking_requests r ON r.id=l.request_id WHERE r.patient_id=$1 AND r.physician_id=$2 ORDER BY l.request_id,l.revision',
  booking_callbacks:'SELECT c.request_id,c.sequence,c.booking_revision,c.actor_name,c.called_at,c.recorded_at,c.outcome,c.owner_name,c.next_day FROM private.booking_callbacks c JOIN private.visit_booking_requests r ON r.id=c.request_id WHERE r.patient_id=$1 AND r.physician_id=$2 ORDER BY c.request_id,c.sequence',
  booking_issue_reviews:'SELECT e.request_id,e.booking_revision,e.sequence,e.actor_id,e.addressed,e.recorded_at FROM private.booking_issue_reviews e JOIN private.visit_booking_requests r ON r.id=e.request_id WHERE r.patient_id=$1 AND r.physician_id=$2 ORDER BY e.request_id,e.booking_revision,e.sequence',
  promise_reviews:'SELECT note_id,version,promise_key,decision,task_id,reviewed_at FROM private.promise_reviews WHERE patient_id=$1 AND physician_id=$2 ORDER BY reviewed_at,note_id,promise_key',
  clinic_dial_attempts:'SELECT a.request_id,a.revision,a.actor_id,a.state,a.requested_at FROM private.clinic_dial_attempts a JOIN private.visit_booking_requests r ON r.id=a.request_id WHERE r.patient_id=$1 AND r.physician_id=$2 ORDER BY a.requested_at,a.id',
  result_dial_attempts:'SELECT a.result_id,a.revision,a.actor_id,a.state,a.requested_at FROM private.clinic_dial_attempts a JOIN public.result_followthrough r ON r.id=a.result_id WHERE r.patient_id=$1 AND r.physician_id=$2 ORDER BY a.requested_at,a.id',
  coverage_worksheet_drafts:'SELECT din,version,updated_at,payload FROM private.coverage_worksheet_drafts WHERE patient_id=$1 AND physician_id=$2 ORDER BY din',
  expected_result_note_links:`SELECT l.expected_id,l.note_id,l.requested_on FROM private.expected_note_links l JOIN public.expected_results r ON r.id=l.expected_id AND r.patient_id=l.patient_id AND r.physician_id=l.physician_id
    WHERE l.patient_id=$1 AND l.physician_id=$2 AND NOT EXISTS(SELECT 1 FROM public.document_filing_corrections c WHERE r.source_kind='document' AND c.document_id=r.source_id) ORDER BY l.expected_id`,
} as const;

/** Caller supplies a repeatable-read, actor-bound transaction. No partial result. */
export async function collectPatientExport(tx: Pick<PoolClient, 'query'>, physicianId: string, patientId: string) {
  await tx.query("SET LOCAL statement_timeout = '15s'");
  const { rows: patients } = await tx.query<Record<string, unknown>>(
    'SELECT * FROM public.patients WHERE id=$1 AND physician_id=$2', [patientId, physicianId],
  );
  const patient = patients[0];
  if (!patient) throw new PatientExportError(404, 'Patient record not found');
  const sections: Record<string, Record<string, unknown>[]> = {};
  let count = 0, bytes = Buffer.byteLength(JSON.stringify(patient));
  for (const [key, table] of EXPORT_TABLES) {
    const rows: Record<string, unknown>[] = [];
    let cursor: string | null = null;
    // Recovery keys are operational secrets, not part of the clinical record.
    const selection = table === 'patient_instruction_drafts'
      ? 'r.id,r.patient_id,r.note_id,r.physician_id,r.source_text,r.language,r.version,r.state,r.submitted_instruction_id,r.updated_at'
      : table === 'scribe_workspaces'
      ? 'r.id,r.patient_id,r.appointment_id,r.physician_id,r.payload,r.version,r.state,r.note_id,r.updated_at'
      : table === 'task_handoffs'
      ? 'r.id,r.task_id,r.patient_id,r.physician_id,r.practice_id,r.assignee_id,r.title,r.instructions,r.due_date,r.state,r.version,r.created_at,r.updated_at'
      : table === 'result_followthrough' || table === 'clinic_pdf_drafts'
      ? "r.id,to_jsonb(r)-ARRAY['mutation_id','mutation_hash'] AS clinical_row"
      : table === 'clinic_action_links'
      ? "r.id,to_jsonb(r)-'request_hash' AS clinical_row"
      : table === 'note_audio_indexes'
      ? "r.id,to_jsonb(r)-ARRAY['speaker_mutation_id','speaker_mutation_hash','speaker_previous_state'] AS clinical_row"
      : table === 'clinic_pdf_copies'
      ? "r.id,jsonb_build_object('id',r.id,'physician_id',r.physician_id,'patient_id',r.patient_id,'template_id',r.template_id,'answers',r.answers,'content_hash',r.content_hash,'created_at',r.created_at,'rendered_sha256',r.rendered_sha256,'renderer_version',r.renderer_version) AS clinical_row"
      : OPERATIONAL_COLUMNS[table]
      ? `r.id,to_jsonb(r)-ARRAY[${OPERATIONAL_COLUMNS[table].map(column => `'${column}'`).join(',')}] AS clinical_row`
      : 'r.*';
    const correctionScope = ['document_text_reviews','document_action_reviews','document_action_receipts','document_intake_filings'].includes(table)
      ? ' AND EXISTS(SELECT 1 FROM public.patient_documents d WHERE d.id=r.document_id AND d.withdrawn_at IS NULL)'
      : table==='patient_documents' ? ' AND r.withdrawn_at IS NULL'
      : table==='portal_messages' ? ' AND NOT public.portal_message_withdrawn(r.thread_root_id)'
      : table==='portal_conversation_work' ? ' AND NOT public.portal_message_withdrawn(r.id)'
      : table==='encounter_workspaces' ? ' AND public.encounter_work_available(r.id,r.patient_id,r.physician_id)'
      : ['encounter_work_events','encounter_draft_reviews'].includes(table) ? ' AND public.encounter_work_available(r.note_id,r.patient_id,r.physician_id)'
      : table==='clinical_workbenches' ? ' AND public.workbench_available(r.id)'
      : table==='workbench_versions' ? ' AND public.workbench_available(r.workbench_id) AND public.workbench_version_available(r.workbench_id,r.version)'
      : table==='workbench_consults' ? ' AND public.workbench_available(r.workbench_id) AND public.workbench_version_available(r.workbench_id,r.workbench_version)'
      : table==='workbench_comments' ? ' AND EXISTS(SELECT 1 FROM public.workbench_consults c WHERE c.id=r.consult_id AND public.workbench_available(c.workbench_id) AND public.workbench_version_available(c.workbench_id,c.workbench_version))'
      : table==='care_cases' ? ' AND NOT public.care_case_withdrawn(r.id)'
      : table==='referral_packages' ? " AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.content->'sources') s JOIN public.document_filing_corrections c ON s->>'kind'='document' AND c.document_id::text=s->>'id')"
      : table==='referral_package_events' ? " AND NOT EXISTS(SELECT 1 FROM public.referral_packages p CROSS JOIN LATERAL jsonb_array_elements(p.content->'sources') s JOIN public.document_filing_corrections c ON s->>'kind'='document' AND c.document_id::text=s->>'id' WHERE p.id=r.package_id)"
      : table==='care_case_tasks' ? ' AND NOT public.care_case_withdrawn(r.case_id)'
      : table==='result_message_releases' ? ' AND NOT public.portal_message_withdrawn(r.message_id)'
      : table==='daily_workflow_events' ? " AND r.kind<>'filing_resolution' AND (r.kind NOT IN ('care_case','care_task') OR NOT public.care_case_withdrawn(r.record_id)) AND (r.kind<>'conversation' OR NOT public.portal_message_withdrawn(r.record_id)) AND (r.kind NOT IN ('result_response','result_contact') OR NOT EXISTS(SELECT 1 FROM public.result_followthrough f JOIN public.document_filing_corrections c ON f.source_kind='document' AND c.document_id=f.source_id WHERE f.id=r.record_id))"
      : ['result_response_drafts','result_contact_work'].includes(table) ? " AND NOT EXISTS(SELECT 1 FROM public.result_followthrough f JOIN public.document_filing_corrections c ON f.source_kind='document' AND c.document_id=f.source_id WHERE f.id=r.id)"
      : ['document_message_drafts','document_message_releases'].includes(table) ? ' AND EXISTS(SELECT 1 FROM public.document_action_reviews a JOIN public.patient_documents d ON d.id=a.document_id WHERE a.id=r.review_id AND d.withdrawn_at IS NULL)'
      : table==='appointment_briefs' ? ' AND NOT public.clinic_brief_uses_withdrawn_source(r.source_fingerprint)'
      : table==='tasks' ? ' AND NOT EXISTS(SELECT 1 FROM public.care_case_tasks l WHERE l.id=r.id AND public.care_case_withdrawn(l.case_id)) AND NOT EXISTS(SELECT 1 FROM public.document_action_receipts a JOIN public.document_filing_corrections c ON c.document_id=a.document_id WHERE a.task_id=r.id)'
      : ['task_handoffs','clinic_action_links'].includes(table) ? ' AND NOT EXISTS(SELECT 1 FROM public.care_case_tasks l WHERE l.id=r.task_id AND public.care_case_withdrawn(l.case_id)) AND NOT EXISTS(SELECT 1 FROM public.document_action_receipts a JOIN public.document_filing_corrections c ON c.document_id=a.document_id WHERE a.task_id=r.task_id)'
      : table==='task_handoff_events' ? ' AND NOT EXISTS(SELECT 1 FROM public.task_handoffs h JOIN public.care_case_tasks l ON l.id=h.task_id WHERE h.id=r.handoff_id AND public.care_case_withdrawn(l.case_id)) AND NOT EXISTS(SELECT 1 FROM public.task_handoffs h JOIN public.document_action_receipts a ON a.task_id=h.task_id JOIN public.document_filing_corrections c ON c.document_id=a.document_id WHERE h.id=r.handoff_id)'
      : ['result_followthrough','expected_results'].includes(table) ? " AND NOT EXISTS(SELECT 1 FROM public.document_filing_corrections c WHERE r.source_kind='document' AND c.document_id=r.source_id)"
      : table==='result_followthrough_events' ? " AND NOT EXISTS(SELECT 1 FROM public.result_followthrough f JOIN public.document_filing_corrections c ON f.source_kind='document' AND c.document_id=f.source_id WHERE f.id=r.followthrough_id)"
      : '';
    const scope = (NOTE_CHILDREN.has(table)
      ? 'EXISTS (SELECT 1 FROM public.patient_notes n WHERE n.id=r.note_id AND n.patient_id=$1 AND n.physician_id=$2)'
      : 'r.patient_id=$1 AND r.physician_id=$2') + correctionScope;
    for (;;) {
      const { rows: page }: { rows: Record<string, unknown>[] } = await tx.query<Record<string, unknown>>(
        `SELECT ${selection} FROM public.${table} r WHERE ${scope}
         AND ($3::uuid IS NULL OR r.id>$3::uuid) ORDER BY r.id LIMIT $4`,
        [patientId, physicianId, cursor, PAGE_SIZE],
      );
      count += page.length; bytes += Buffer.byteLength(JSON.stringify(page));
      if (count > MAX_ROWS || bytes > MAX_BYTES) {
        throw new PatientExportError(413, 'Record exceeds the interactive export limit. Contact your administrator for a supervised export; no partial bundle was produced.');
      }
      rows.push(...(table === 'note_audio_indexes' || table === 'result_followthrough' || table === 'clinic_pdf_drafts' || table === 'clinic_action_links' || OPERATIONAL_COLUMNS[table] ? page.map(row => row.clinical_row as Record<string, unknown>) : page));
      if (page.length < PAGE_SIZE) break;
      cursor = String(page[page.length - 1]!.id);
    }
    sections[key] = rows;
  }
  for(const [key,sql] of Object.entries(VISIT_EXPORT_QUERIES)){
    const rows:Record<string,unknown>[]=[];
    for(;;){const page=(await tx.query<Record<string,unknown>>(sql+' LIMIT $3 OFFSET $4',[patientId,physicianId,PAGE_SIZE,rows.length])).rows;
      count+=page.length;bytes+=Buffer.byteLength(JSON.stringify(page));
      if(count>MAX_ROWS||bytes>MAX_BYTES)throw new PatientExportError(413,'Record exceeds the interactive export limit. No partial export was produced.');
      rows.push(...page);if(page.length<PAGE_SIZE)break;}
    sections[key]=rows;
  }
  const manifest = {
    snapshot: 'repeatable-read',
    counts: Object.fromEntries(Object.entries(sections).map(([key, rows]) => [key, rows.length])),
    included_tables: [...EXPORT_TABLES.map(([, table]) => table),'visit_accounts','recovery_cases','visit_account_events','clinical_actions','patient_watches','visit_booking_requests','visit_booking_links','booking_callbacks','booking_issue_reviews','promise_reviews','clinic_dial_attempts','result_dial_attempts','coverage_worksheet_drafts','expected_note_links'],
    exclusions: ['Attachment and audio file contents (document metadata only)', 'Original PDF binary archives (download separately from completed form history)', 'Withdrawn document copies and directly linked drafts, messages, tasks and cached briefs (restricted correction review required)', 'External EMR records', 'Tables not listed in included_tables'],
  };
  // Record preparation before returning PHI, atomically with the snapshot read.
  // This proves the server prepared a bundle, not that a browser saved it.
  await tx.query(
    `INSERT INTO public.audit_logs (physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
     VALUES ($1,$1,'export','patients',$2,$2,$3::jsonb)`,
    [physicianId, patientId, JSON.stringify({ export_type: 'patient_access_bundle_prepared', schema_version: '2.0', counts: manifest.counts })],
  );
  return { generated_at: new Date().toISOString(), schema_version: '2.0', patient,
    allergies: patient.allergies ?? [], ...sections, manifest };
}
