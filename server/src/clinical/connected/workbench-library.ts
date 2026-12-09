import { readSections } from '../../ai/sections.js';
import { z } from 'zod';
import type { Actor } from '../../db.js';
import { digest, id, parse, WorkflowError, writing, type Tx } from './shared.js';
import { practiceTransaction } from './practice-work.js';
import { libraryContent, type LibraryItem } from './workbench-model.js';
import {validCanadianReference} from './research-canadian-reference.js';
export const libraryAccess = `(physician_id=auth.uid() OR (approved AND NOT withdrawn AND public.workbench_provider(practice_id,auth.uid()) AND public.workbench_provider(practice_id,physician_id)))`;
export async function linkedLibrary(tx: Tx, references: {id:string;hash:string}[]) {
  const items: LibraryItem[] = [];
  for (const ref of references) {
    const row = (await tx.query<LibraryItem>(`SELECT * FROM public.workbench_library WHERE id=$1 AND hash=$2 AND ${libraryAccess}
      AND approved AND NOT withdrawn AND content->>'reviewBy'>=public.clinic_today()::text FOR SHARE`, [ref.id,ref.hash])).rows[0];
    if (!row) throw new WorkflowError(409, 'A library version is unavailable, withdrawn or past its review date.');
    items.push(row);
  }
  return items;
}
export async function workbenchLibraryAction(actor:Actor, action:string, raw:unknown):Promise<unknown> {
  if(action==='clinic-protocols'){
    const b=parse(z.object({practiceId:id,after:id.optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      if(!(await tx.query('SELECT public.workbench_provider($1,$2) AS ok',[b.practiceId,actor.userId])).rows[0]?.ok)
        throw new WorkflowError(403,'Active clinic membership required.');
      const {rows}=await tx.query(`SELECT l.id,l.name,l.version,l.content->>'body' AS body,l.content->>'revision' AS revision,
        l.content->>'sourceUrl' AS url,l.content->>'publishedOn' AS published,l.content->>'reviewBy' AS "reviewBy",
        l.content->>'province' AS province,l.content->>'owner' AS owner
        FROM public.workbench_library l WHERE l.practice_id=$1 AND l.kind='playbook' AND l.approved AND NOT l.withdrawn
        AND public.workbench_provider($1,l.physician_id) AND l.content->>'approvalReference'<>''
        AND l.content->>'permissionConfirmed'='true' AND l.content->>'noPatientData'='true'
        AND l.content->>'publishedOn'<=public.clinic_today()::text AND l.content->>'reviewBy'>=public.clinic_today()::text
        AND private.current_clinic_playbook(l.id,$1)
        AND ($2::uuid IS NULL OR l.id>$2) ORDER BY l.id LIMIT 21`,[b.practiceId,b.after??null]);
      return {sources:rows.slice(0,20),next:rows.length>20?rows[19].id:null};
    });
  }
  if(action==='review-queue'){
    const body=parse(z.object({window:z.enum(['due','soon','all']),cursor:z.object({reviewBy:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),id}).strict().optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const today=(await tx.query('SELECT public.clinic_today()::text AS day')).rows[0].day;
      const rows=(await tx.query(`SELECT l.*,true AS is_owner,approved AND content->>'reviewBy'>=public.clinic_today()::text AS usable FROM public.workbench_library l
        WHERE l.physician_id=$1 AND l.kind='evidence' AND NOT l.withdrawn
        AND NOT EXISTS(SELECT 1 FROM public.workbench_library newer WHERE newer.family_id=l.family_id AND newer.physician_id=$1 AND newer.version>l.version)
        AND ($2='all' OR ($2='due' AND content->>'reviewBy'<=public.clinic_today()::text) OR ($2='soon' AND content->>'reviewBy'>public.clinic_today()::text AND content->>'reviewBy'<=(public.clinic_today()+30)::text))
        AND ($3::text IS NULL OR (content->>'reviewBy',l.id)>($3,$4::uuid)) ORDER BY content->>'reviewBy',l.id LIMIT 31`,[actor.userId,body.window,body.cursor?.reviewBy??null,body.cursor?.id??null])).rows;
      return {today,items:rows.slice(0,30),nextCursor:rows.length>30?{reviewBy:rows[29]!.content.reviewBy,id:rows[29]!.id}:null};
    });
  }
  if (action==='list') {
    const body=parse(z.object({query:z.string().trim().max(100).default(''),kind:z.enum(['playbook','evidence','recipe']).optional(),cursor:id.optional(),familyId:id.optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const pattern=`%${body.query.replace(/[\\%_]/g,'\\$&')}%`;
      const rows=(await tx.query(`SELECT *,physician_id=$1 AS is_owner,approved AND NOT withdrawn AND content->>'reviewBy'>=public.clinic_today()::text AS usable
        FROM public.workbench_library WHERE ${libraryAccess} AND ($2::text IS NULL OR kind=$2) AND (name ILIKE $3 OR content->>'body' ILIKE $3)
        AND ($4::uuid IS NULL OR id>$4) AND ($5::uuid IS NULL OR family_id=$5) ORDER BY id LIMIT 31`,[actor.userId,body.kind??null,pattern,body.cursor??null,body.familyId??null])).rows;
      return {items:rows.slice(0,30),nextCursor:rows.length>30?rows[29]!.id:null,
        practices:(await tx.query("SELECT DISTINCT practice_id,practice_name FROM public.task_handoff_members() UNION SELECT p.id,p.name FROM public.practices p JOIN public.practice_members m ON m.practice_id=p.id WHERE m.user_id=$1 AND public.workbench_provider(p.id,$1)",[actor.userId])).rows};
    });
  }
  if(action==='withdraw') {
    const body=parse(z.object({id,confirmed:z.literal(true)}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      await writing(tx);
      const row=(await tx.query('SELECT * FROM public.workbench_library WHERE id=$1 AND physician_id=$2 FOR UPDATE',[body.id,actor.userId])).rows[0];
      if(!row)throw new WorkflowError(404,'Library version not found.');
      if(!row.withdrawn)await tx.query('UPDATE public.workbench_library SET withdrawn=true WHERE id=$1',[body.id]);
      await libraryAudit(tx,actor,body.id,'withdraw',{version:row.version});return {withdrawn:true};
    });
  }
  if(action!=='save')throw new WorkflowError(400,'Unknown library action.');
  const body=parse(z.object({id,familyId:id,previousVersion:z.number().int().nonnegative(),kind:z.enum(['playbook','evidence','recipe']),name:z.string().trim().min(1).max(180),practiceId:id.nullable(),content:libraryContent,approved:z.boolean(),confirmed:z.literal(true)}).strict(),raw);
  if (body.content.noteHeadings?.trim()) {
    if (body.kind !== 'playbook') throw new WorkflowError(400,'Scribe headings belong to a playbook.');
    const {error} = readSections(body.content.noteHeadings.split(/\r?\n/).filter(line=>line.trim()).map(heading=>({heading})));
    if (error) throw new WorkflowError(422,error);
  }
  if(body.content.studyComparison&&body.kind!=='evidence')throw new WorkflowError(400,'Study comparisons belong to evidence entries.');
  if(body.content.canadianReference&&body.kind!=='evidence')throw new WorkflowError(400,'Canadian references belong to evidence entries.');
  if((body.kind==='recipe')!==Boolean(body.content.steps.length))throw new WorkflowError(400,'Only recipes require preparation steps.');
  return practiceTransaction(actor,async tx=>{
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`workbench-library:${actor.userId}:${body.familyId}`]);
    const hash=digest(body),old=(await tx.query('SELECT hash,version FROM public.workbench_library WHERE id=$1 AND physician_id=$2',[body.id,actor.userId])).rows[0];
    if(old){if(old.hash!==hash)throw new WorkflowError(409,'This ID names a different library version.');return {id:body.id,hash,version:old.version};}
    const prior=(await tx.query('SELECT version,kind FROM public.workbench_library WHERE family_id=$1 AND physician_id=$2 ORDER BY version DESC LIMIT 1',[body.familyId,actor.userId])).rows[0];
    if((prior?.version??0)!==body.previousVersion||(prior&&prior.kind!==body.kind))throw new WorkflowError(409,'Library family changed. Reload its latest version.');
    const today=(await tx.query('SELECT public.clinic_today()::text AS day')).rows[0].day;
    if(body.content.canadianReference&&!validCanadianReference(body.content.canadianReference,today))throw new WorkflowError(400,'Check the Canadian source metadata and access date. Future access dates are not accepted.');
    if(body.content.publishedOn>today||body.content.reviewBy<body.content.publishedOn)throw new WorkflowError(400,'Check publication and review dates.');
    if(body.approved&&(!body.content.approvalReference||body.content.reviewBy<today))throw new WorkflowError(400,'Approval requires a clinic approval reference and a current review date.');
    if(body.practiceId&&!(await tx.query('SELECT public.workbench_provider($1,$2) AS ok',[body.practiceId,actor.userId])).rows[0]?.ok)throw new WorkflowError(403,'Active provider membership is required for a practice library.');
    await writing(tx);
    await tx.query('INSERT INTO public.workbench_library(id,physician_id,practice_id,family_id,version,kind,name,content,hash,approved) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)',[body.id,actor.userId,body.practiceId,body.familyId,body.previousVersion+1,body.kind,body.name,JSON.stringify(body.content),hash,body.approved]);
    await libraryAudit(tx,actor,body.id,'create',{version:body.previousVersion+1,approved:body.approved,practiceId:body.practiceId});
    return {id:body.id,hash,version:body.previousVersion+1};
  });
}
async function libraryAudit(tx:Tx,actor:Actor,id:string,operation:string,metadata:unknown) {
  await tx.query("INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,new_values) VALUES($1,$1,'update','workbench_library',$2,$3::jsonb)",[actor.userId,id,JSON.stringify({operation,metadata})]);
}
