import type { Executor } from '../db.js';
/** Aggregate operational signals only; never select clinical payloads or names. */
export async function pilotWorkflowSummary(tx:Executor,timezone:string){
  const failures=(await tx.query(`SELECT to_char(date_trunc('week',created_at AT TIME ZONE $1),'IYYY-"W"IW') AS week,event,count(*)::integer AS attempts
    FROM public.pilot_metric_events WHERE event IN ('pdf_export_failed','pdf_save_failed','pdf_save_conflict') GROUP BY 1,2 ORDER BY 1,2`,[timezone])).rows;
  const recordings=(await tx.query(`SELECT status,count(*)::integer AS count FROM public.encounter_recordings GROUP BY status ORDER BY status`)).rows;
  const unfinished=(await tx.query(`SELECT 'scribe' AS workflow,count(*)::integer AS count FROM public.scribe_workspaces WHERE state='active'
    UNION ALL SELECT 'pdf',count(*)::integer FROM public.clinic_pdf_drafts WHERE state='draft'
    UNION ALL SELECT 'emr_handoff',count(*)::integer FROM public.emr_handoffs WHERE status<>'export_confirmed'`)).rows;
  const daily=(await tx.query(`WITH active AS (SELECT id,physician_id FROM public.patients WHERE archived_at IS NULL), threads AS (
    SELECT r.id,w.state,w.handled_count,w.follow_up_on,max(m.created_at) AS last_activity,count(m.id) FILTER(WHERE m.sender_type='patient') AS inbound
    FROM public.portal_messages r JOIN active p ON p.id=r.patient_id AND p.physician_id=r.physician_id
    JOIN public.portal_messages m ON m.thread_root_id=r.id AND m.physician_id=r.physician_id
    LEFT JOIN public.portal_conversation_work w ON w.id=r.id AND w.physician_id=r.physician_id
    WHERE r.thread_root_id=r.id AND NOT public.portal_message_withdrawn(r.id) GROUP BY r.id,w.state,w.handled_count,w.follow_up_on
  ) SELECT 'expected_awaiting' AS workflow,count(*)::integer AS count FROM public.expected_results r JOIN active p ON p.id=r.patient_id AND p.physician_id=r.physician_id WHERE r.state='awaiting'
    UNION ALL SELECT 'expected_overdue',count(*)::integer FROM public.expected_results r JOIN active p ON p.id=r.patient_id AND p.physician_id=r.physician_id WHERE r.state='awaiting' AND r.expected_on<(now() AT TIME ZONE $1)::date
    UNION ALL SELECT 'conversation_needs_action',count(*)::integer FROM threads WHERE inbound>coalesce(handled_count,0) OR (inbound<=coalesce(handled_count,0) AND state='needs_action')
    UNION ALL SELECT 'conversation_waiting_seven_days',count(*)::integer FROM threads WHERE inbound<=coalesce(handled_count,0) AND coalesce(state,'waiting_patient')='waiting_patient' AND last_activity<now()-interval '7 days'
    UNION ALL SELECT 'correction_unresolved',count(*)::integer FROM public.document_filing_corrections c JOIN active p ON p.id=c.patient_id AND p.physician_id=c.physician_id LEFT JOIN public.filing_resolution_work w ON w.id=c.id WHERE coalesce(w.state,'open')='open'
    UNION ALL SELECT 'response_drafts_unsent',count(*)::integer FROM public.result_response_drafts d JOIN active p ON p.id=d.patient_id AND p.physician_id=d.physician_id
      WHERE length(d.body)>0 AND NOT EXISTS(SELECT 1 FROM public.result_followthrough f JOIN public.document_filing_corrections c ON c.document_id=f.source_id AND f.source_kind='document' WHERE f.id=d.id)`,[timezone])).rows;
  // Count recorded events, not patient outcomes or time saved. No free text is returned.
  const dailyActivity=(await tx.query(`SELECT to_char(date_trunc('week',created_at AT TIME ZONE $1),'IYYY-"W"IW') AS week,kind,count(*)::integer AS events
    FROM public.daily_workflow_events WHERE kind IN ('conversation','expected_result','filing_resolution','result_response') GROUP BY 1,2 ORDER BY 1,2`,[timezone])).rows;
  return {failures,recordings,unfinished,daily,dailyActivity};
}
