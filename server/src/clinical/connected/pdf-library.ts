import { z } from 'zod';
import { withActor,type Actor } from '../../db.js';
import { audit,digest,id,parse,WorkflowError,writing } from './shared.js';
import type { PdfField } from './pdf.js';
interface Publication {id:string;series_id:string;version:number;physician_id:string;practice_id:string;name:string;original:Buffer;source_hash:string;fields:PdfField[];request_hash:string;withdrawn:boolean}
async function context(tx:Parameters<Parameters<typeof withActor>[1]>[0],actor:Actor) {
  await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:actor.userId,role:'authenticated'})]);
}
export async function pdfLibraryAction(actor:Actor,action:string,raw:unknown) {
  if(action==='list') {
    const body=parse(z.object({cursor:id.optional()}).strict(),raw);
    return withActor(actor,async tx=>{
      await context(tx,actor);
      const rows=(await tx.query(`SELECT id,series_id,version,name,practice_id,physician_id,created_at FROM (
        SELECT DISTINCT ON(series_id) * FROM public.clinic_pdf_publications
        WHERE private.is_practice_member($1,practice_id) AND private.is_practice_member(physician_id,practice_id)
        ORDER BY series_id,version DESC) p WHERE NOT withdrawn AND ($2::uuid IS NULL OR series_id>$2) ORDER BY series_id LIMIT 21`,[actor.userId,body.cursor ?? null])).rows;
      const practices=(await tx.query('SELECT DISTINCT practice_id,practice_name FROM public.task_handoff_members() ORDER BY practice_name')).rows;
      return {items:rows.slice(0,20).map(row=>({...row,isOwner:row.physician_id===actor.userId})),practices,nextCursor:rows.length>20?rows[19]!.series_id:null};
    });
  }
  if(action==='publish') {
    const body=parse(z.object({id,templateId:id,practiceId:id,previousId:id.nullable().default(null),blankConfirmed:z.literal(true)}).strict(),raw);
    return withActor(actor,async tx=>{
      await context(tx,actor);await writing(tx);
      const eligible=(await tx.query("SELECT EXISTS(SELECT 1 FROM public.practice_members WHERE practice_id=$1 AND user_id=$2 AND is_active AND role IN ('owner','admin','provider')) AS allowed",[body.practiceId,actor.userId])).rows[0]?.allowed;
      if(!eligible)throw new WorkflowError(403,'Only an active practice owner, administrator or provider can publish a blank form.');
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`pdf-publication:${actor.userId}:${body.previousId ?? body.id}`]);
      const prior=(await tx.query<Publication>('SELECT * FROM public.clinic_pdf_publications WHERE id=$1 AND physician_id=$2',[body.id,actor.userId])).rows[0];
      const hash=digest(body);
      if(prior){if(prior.request_hash!==hash)throw new WorkflowError(409,'This retry ID names different content.');return {id:prior.id};}
      const template=(await tx.query<{name:string;original:Buffer;source_hash:string;fields:PdfField[]}>('SELECT name,original,source_hash,fields FROM public.clinic_pdf_templates WHERE id=$1 AND physician_id=$2',[body.templateId,actor.userId])).rows[0];
      if(!template)throw new WorkflowError(404,'PDF template not found.');
      let series=body.id,version=1;
      if(body.previousId){
        const previous=(await tx.query<Publication>('SELECT * FROM public.clinic_pdf_publications WHERE id=$1 AND physician_id=$2 AND practice_id=$3',[body.previousId,actor.userId,body.practiceId])).rows[0];
        if(!previous)throw new WorkflowError(404,'Published form version not found.');
        series=previous.series_id;version=previous.version+1;
      }
      await tx.query(`INSERT INTO public.clinic_pdf_publications(id,series_id,version,physician_id,practice_id,name,original,source_hash,fields,request_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,[body.id,series,version,actor.userId,body.practiceId,template.name,template.original,template.source_hash,JSON.stringify(template.fields),hash]);
      await audit(tx,actor,null,'pdf_template_published',body.id,{practice_id:body.practiceId,version});return {id:body.id};
    });
  }
  if(action==='withdraw') {
    const body=parse(z.object({id,confirmed:z.literal(true)}).strict(),raw);
    return withActor(actor,async tx=>{
      await context(tx,actor);await writing(tx);
      const row=(await tx.query<Publication>('SELECT * FROM public.clinic_pdf_publications WHERE id=$1 AND physician_id=$2 FOR UPDATE',[body.id,actor.userId])).rows[0];
      if(!row)throw new WorkflowError(404,'Published form version not found.');
      // Withdraw the entire family, including older versions already selected in another tab.
      await tx.query('UPDATE public.clinic_pdf_publications SET withdrawn=true WHERE series_id=$1 AND physician_id=$2 AND NOT withdrawn',[row.series_id,actor.userId]);
      await audit(tx,actor,null,'pdf_template_withdrawn',body.id);return {withdrawn:true};
    });
  }
  if(action==='import') {
    const body=parse(z.object({id,publicationId:id,confirmed:z.literal(true)}).strict(),raw);
    return withActor(actor,async tx=>{
      await context(tx,actor);await writing(tx);
      const row=(await tx.query<Publication>(`SELECT * FROM public.clinic_pdf_publications WHERE id=$1 AND NOT withdrawn
        AND private.is_practice_member($2,practice_id) AND private.is_practice_member(physician_id,practice_id)`,[body.publicationId,actor.userId])).rows[0];
      if(!row)throw new WorkflowError(404,'This published form is unavailable or access was revoked.');
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`pdf-template:${actor.userId}:${body.id}`]);
      const name=`${row.name.slice(0,140)} · v${row.version}`;
      const existing=(await tx.query('SELECT source_hash,fields,name FROM public.clinic_pdf_templates WHERE id=$1 AND physician_id=$2',[body.id,actor.userId])).rows[0];
      if(existing && (existing.source_hash!==row.source_hash || digest(existing.fields)!==digest(row.fields) || existing.name!==name))throw new WorkflowError(409,'This retry ID names different content.');
      if(!existing)await tx.query('INSERT INTO public.clinic_pdf_templates(id,physician_id,name,original,source_hash,fields) VALUES($1,$2,$3,$4,$5,$6::jsonb)',[body.id,actor.userId,name,row.original,row.source_hash,JSON.stringify(row.fields)]);
      await audit(tx,actor,null,'pdf_template_imported',body.id,{publication_id:row.id,version:row.version});
      return {template:{id:body.id,name,fields:row.fields}};
    });
  }
  throw new WorkflowError(400,'Unknown form library action.');
}
