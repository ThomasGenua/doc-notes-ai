import type {Actor} from '../../db.js';
import {digest,WorkflowError,type Tx} from './shared.js';

/** Recheck the version and every form binding at use time, not just approval time. */
export async function currentEncounterPack(tx:Tx,actor:Actor,id:string,version:number){
  const pack=(await tx.query(`SELECT id,name,version,content FROM public.practice_work_configs
    WHERE id=$1 AND physician_id=$2 AND kind='specialty' AND content->>'status'='validated'
    AND content->>'clinicianAttested'='true' AND content->>'reviewBy'>=public.clinic_today()::text
    AND length(content->>'clinicApprovalReference')>0 FOR SHARE`,[id,actor.userId])).rows[0];
  if(!pack||pack.version!==version)throw new WorkflowError(409,'Pack changed, expired or lacks clinic approval. Clear it or choose a current version.');
  const forms:Array<{id:string;name:string}>=[];
  for(const templateId of pack.content.formTemplateIds??[]){
    const form=(await tx.query(`SELECT t.id,t.name,t.original,t.fields,q.content FROM public.clinic_pdf_templates t JOIN LATERAL (
      SELECT content FROM public.practice_work_configs WHERE physician_id=$1 AND kind='pdf' AND content->>'templateId'=t.id::text ORDER BY updated_at DESC,id DESC LIMIT 1
    ) q ON true WHERE t.id=$2 AND t.physician_id=$1 AND q.content->>'status'='active'
    AND q.content->>'reviewBy'>=public.clinic_today()::text AND length(q.content->>'clinicApprovalReference')>0`,[actor.userId,templateId])).rows[0];
    if(!form||digest({blank:digest(form.original.toString('base64')),fields:form.fields,answers:form.content.sampleAnswers})!==form.content.bindingHash)
      throw new WorkflowError(409,'A linked form expired, changed or lacks current clinic qualification. Requalify it or update the pack before use.');
    forms.push({id:form.id,name:form.name});
  }
  return {...pack,forms};
}
