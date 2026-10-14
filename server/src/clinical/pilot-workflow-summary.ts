import type { Executor } from '../db.js';
/** Aggregate operational signals only; never select clinical payloads or names. */
export async function pilotWorkflowSummary(tx:Executor,timezone:string){
  const failures=(await tx.query(`SELECT to_char(date_trunc('week',created_at AT TIME ZONE $1),'IYYY-"W"IW') AS week,event,count(*)::integer AS attempts
    FROM public.pilot_metric_events WHERE event IN ('pdf_export_failed','pdf_save_failed','pdf_save_conflict') GROUP BY 1,2 ORDER BY 1,2`,[timezone])).rows;
  const recordings=(await tx.query(`SELECT status,count(*)::integer AS count FROM public.encounter_recordings GROUP BY status ORDER BY status`)).rows;
  const unfinished=(await tx.query(`SELECT 'scribe' AS workflow,count(*)::integer AS count FROM public.scribe_workspaces WHERE state='active'
    UNION ALL SELECT 'pdf',count(*)::integer FROM public.clinic_pdf_drafts WHERE state='draft'
    UNION ALL SELECT 'emr_handoff',count(*)::integer FROM public.emr_handoffs WHERE status<>'export_confirmed'`)).rows;
  return {failures,recordings,unfinished};
}
