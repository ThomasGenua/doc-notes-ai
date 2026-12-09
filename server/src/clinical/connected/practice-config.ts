import { readSections } from '../../ai/sections.js';
import { z } from 'zod';
import type { Actor } from '../../db.js';
import { digest, id, parse, WorkflowError } from './shared.js';
import { practiceTransaction, questions } from './practice-work.js';
import { fillOriginalPdf, inspectPdf, type PdfField } from './pdf.js';
import { formAnswers } from './pdf-drafts.js';
import { emrReadiness } from '../../interop/emr-adapter.js';
import { SPECIALTY_STARTERS } from './specialty-starters.js';
import {currentEncounterPack} from './encounter-packs.js';
const text=z.string().trim().min(1).max(180);
const https=z.url().max(1000).refine(v=>v.startsWith('https://'));
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v);
const specialty=z.object({status:z.enum(['draft','validated','retired']),specialty:text,instructions:z.string().trim().min(1).max(6000),questions,
  sourceUrl:https,revision:text,reviewBy:day,clinicianAttested:z.boolean(),staffPreparation:z.string().trim().max(3000).default(''),followupInstructions:z.string().trim().max(3000).default(''),
  noteSections:z.array(text).max(12).default([]),letterChecklist:z.array(text).max(12).default([]),formTemplateIds:z.array(id).max(5).default([]),
  clinicApprovalReference:z.string().trim().max(180).default('')}).strict();
const emr=z.object({vendor:z.enum(['unknown','oscar-pro','ps-suite','accuro','med-access']),province:text,
  documentationUrl:z.union([https,z.literal('')]),sandboxReference:z.string().trim().max(180),privacyApprovalReference:z.string().trim().max(180),
  patientMatchingReference:z.string().trim().max(180),receiptTestingReference:z.string().trim().max(180)}).strict();
const qualification=z.object({templateId:id,sourceUrl:https,revision:text,sampleAnswers:formAnswers,bindingHash:z.string().length(64),
  reviewBy:day.optional(),status:z.enum(['active','retired']).default('active'),clinicApprovalReference:z.string().trim().max(180).default(''),
  visualChecked:z.literal(true),blankAndPermissionChecked:z.literal(true),syntheticOnly:z.literal(true)}).strict();
// Only the current version shared with an active provider in the same clinic is discoverable.
const sharedNoteTemplates = `SELECT l.id,l.version,l.name,l.content->>'owner' AS author,
  l.content->>'approvalReference' AS approval,l.content->>'reviewBy' AS expiry,l.content->>'noteHeadings' AS headings,p.name AS clinic,p.country
  FROM public.workbench_library l JOIN public.practices p ON p.id=l.practice_id WHERE l.kind='playbook' AND l.approved AND NOT l.withdrawn
  AND public.workbench_provider(l.practice_id,$1) AND public.workbench_provider(l.practice_id,l.physician_id)
  AND l.content->>'approvalReference' <> '' AND trim(l.content->>'noteHeadings') <> ''
  AND l.content->>'permissionConfirmed'='true' AND l.content->>'noPatientData'='true'
  AND l.content->>'publishedOn'<=public.clinic_today()::text AND l.content->>'reviewBy'>=public.clinic_today()::text
  AND private.current_clinic_playbook(l.id,l.practice_id)`;
const lines = (text:string) => text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);

export async function practiceConfigAction(actor:Actor,action:string,raw:unknown):Promise<unknown> {
  if (action === 'shared-note-templates') {
    parse(z.object({}).strict(),raw);
    return practiceTransaction(actor,async tx => {
      const {rows} = await tx.query(sharedNoteTemplates + ' ORDER BY l.name,l.id',[actor.userId]);
      return {items:rows.map(row=>({id:row.id,name:row.name,version:row.version,source:'playbook',author:row.author,clinic:row.clinic,country:row.country,
        content:{noteSections:lines(row.headings),clinicApprovalReference:row.approval,reviewBy:row.expiry}}))};
    });
  }
  if (action === 'adopt-note-template') {
    const body = parse(z.object({ id, version: z.number().int().positive(), source:z.enum(['pack','playbook']).default('pack') }).strict(), raw);
    return practiceTransaction(actor, async tx => {
      let name: string;
      let headings: string[];
      if (body.source === 'playbook') {
        const row = (await tx.query(sharedNoteTemplates + ' AND l.id=$2 AND l.version=$3 FOR SHARE OF l',[actor.userId,body.id,body.version])).rows[0];
        if (!row) throw new WorkflowError(409,'This clinic template version is no longer available.');
        name=row.name;
        headings=lines(row.headings);
      } else {
        const pack = await currentEncounterPack(tx, actor, body.id, body.version);
        name=pack.name;
        headings=pack.content.noteSections ?? [];
      }
      const { sections, error } = readSections(headings.map(heading => ({ heading })));
      if (!sections || error) throw new WorkflowError(422, error ?? 'This pack has no note headings.');
      // The same owner and approved version always identify the same personal copy.
      const key = digest(['adopt-note-template', body.source, actor.userId, body.id, body.version]).slice(0, 32);
      const template = await tx.query(
        `INSERT INTO public.note_templates(id,physician_id,name,sections)
         VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(id) DO NOTHING RETURNING id`,
        [key, actor.userId, `${name} (v${body.version})`, JSON.stringify(sections)],
      );
      if (!template.rowCount) {
        const existing = await tx.query(
          'SELECT archived_at FROM public.note_templates WHERE id=$1 AND physician_id=$2', [key, actor.userId],
        );
        if (!existing.rowCount || existing.rows[0].archived_at) {
          throw new WorkflowError(409, 'This version was already adopted and archived.');
        }
      }
      return { adopted: true };
    });
  }
  if(action==='encounter-packs'){
    parse(z.object({}).strict(),raw);
    return practiceTransaction(actor,async tx=>({items:(await tx.query(`SELECT id,name,version,content FROM public.practice_work_configs
      WHERE physician_id=$1 AND kind='specialty' AND content->>'status'='validated' AND content->>'clinicianAttested'='true'
      AND content->>'reviewBy'>=public.clinic_today()::text AND length(content->>'clinicApprovalReference')>0
      ORDER BY name,id LIMIT 100`,[actor.userId])).rows}));
  }
  if(action==='encounter-pack'){
    const body=parse(z.object({id,version:z.number().int().positive()}).strict(),raw);
    return practiceTransaction(actor,tx=>currentEncounterPack(tx,actor,body.id,body.version));
  }
  if(action==='starters'){parse(z.object({}).strict(),raw);return {items:SPECIALTY_STARTERS};}
  if(action==='form-readiness'){
    parse(z.object({}).strict(),raw);return practiceTransaction(actor,async tx=>({items:(await tx.query(`SELECT t.id,t.name,q.id AS qualification_id,q.content->>'revision' AS revision,q.content->>'reviewBy' AS review_by,
      coalesce(q.content->>'status','unqualified') AS status,
      coalesce(q.content->>'status'='active' AND q.content->>'reviewBy'>=public.clinic_today()::text AND length(q.content->>'clinicApprovalReference')>0,false) AS clinic_attested
      FROM public.clinic_pdf_templates t LEFT JOIN LATERAL(SELECT id,content FROM public.practice_work_configs WHERE physician_id=$1 AND kind='pdf' AND content->>'templateId'=t.id::text ORDER BY updated_at DESC,id DESC LIMIT 1) q ON true
      WHERE t.physician_id=$1 ORDER BY t.name,t.id LIMIT 101`,[actor.userId])).rows}));
  }
  if(action==='list') {
    const body=parse(z.object({kind:z.enum(['specialty','emr','pdf']).optional(),cursor:id.optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const rows=(await tx.query(`SELECT id,kind,name,version,content,updated_at FROM public.practice_work_configs
        WHERE physician_id=$1 AND kind<>'pilot' AND ($2::text IS NULL OR kind=$2) AND ($3::uuid IS NULL OR id>$3) ORDER BY id LIMIT 31`,[actor.userId,body.kind??null,body.cursor??null])).rows;
      return {items:rows.slice(0,30),nextCursor:rows.length>30?rows[29]!.id:null,emr:emrReadiness()};
    });
  }
  if(action==='pdf-preview') {
    const body=parse(z.object({templateId:id,sampleAnswers:formAnswers,syntheticOnly:z.literal(true)}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const template=(await tx.query<{original:Buffer;fields:PdfField[]}>('SELECT original,fields FROM public.clinic_pdf_templates WHERE id=$1 AND physician_id=$2',[body.templateId,actor.userId])).rows[0];
      if(!template)throw new WorkflowError(404,'Template not found.');
      const inspection=await inspectPdf(template.original);
      const pdf=await fillOriginalPdf(template.original,template.fields,body.sampleAnswers,true);
      return {pdfBase64:pdf.toString('base64'),bindingHash:digest({blank:digest(template.original.toString('base64')),fields:template.fields,answers:body.sampleAnswers}),inspection};
    });
  }
  if(action!=='save')throw new WorkflowError(400,'Unknown configuration action.');
  const body=parse(z.object({id,kind:z.enum(['specialty','emr','pdf']),name:text,version:z.number().int().nonnegative(),mutationId:id,content:z.unknown(),confirmed:z.literal(true)}).strict(),raw);
  const content=body.kind==='specialty'?parse(specialty,body.content):body.kind==='emr'?parse(emr,body.content):parse(qualification,body.content);
  return practiceTransaction(actor,async tx=>{
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`practice-config:${body.id}`]);
    const prior=(await tx.query('SELECT * FROM public.practice_work_configs WHERE id=$1 AND physician_id=$2 FOR UPDATE',[body.id,actor.userId])).rows[0];
    const hash=digest(body);
    if(prior?.mutation_id===body.mutationId){if(prior.request_hash!==hash)throw new WorkflowError(409,'This retry ID names different configuration.');return {id:body.id,version:prior.version};}
    if((prior?.version??0)!==body.version||(prior&&prior.kind!==body.kind))throw new WorkflowError(409,'Configuration changed. Reload before editing.');
    if('clinicianAttested' in content&&content.status==='validated'&&(!content.clinicianAttested||content.reviewBy<new Date().toISOString().slice(0,10)))throw new WorkflowError(400,'Current clinician validation and a review date are required.');
    if('noteSections' in content&&content.status==='validated'&&(content.noteSections.length||content.letterChecklist.length||content.formTemplateIds.length)){
      if(!content.clinicApprovalReference)throw new WorkflowError(400,'Encounter packs require recorded clinic approval evidence.');
      for(const templateId of content.formTemplateIds){
        const ok=(await tx.query(`SELECT t.id FROM public.clinic_pdf_templates t JOIN LATERAL (
          SELECT content FROM public.practice_work_configs WHERE physician_id=$1 AND kind='pdf' AND content->>'templateId'=t.id::text ORDER BY updated_at DESC,id DESC LIMIT 1
        ) q ON true WHERE t.id=$2 AND t.physician_id=$1 AND q.content->>'status'='active'
        AND q.content->>'reviewBy'>=public.clinic_today()::text AND length(q.content->>'clinicApprovalReference')>0`,[actor.userId,templateId])).rows[0];
        if(!ok)throw new WorkflowError(409,'Every linked form requires current clinic qualification. Remove or qualify the form first.');
      }
    }
    if('templateId' in content){
      const template=(await tx.query<{original:Buffer;fields:PdfField[]}>('SELECT original,fields FROM public.clinic_pdf_templates WHERE id=$1 AND physician_id=$2',[content.templateId,actor.userId])).rows[0];
      if(!template)throw new WorkflowError(404,'Template not found.');
      if(digest({blank:digest(template.original.toString('base64')),fields:template.fields,answers:content.sampleAnswers})!==content.bindingHash)throw new WorkflowError(409,'Preview the exact template mapping and synthetic answers before qualification.');
      await inspectPdf(template.original);await fillOriginalPdf(template.original,template.fields,content.sampleAnswers,true);
    }
    const values=[body.id,actor.userId,body.kind,body.name,JSON.stringify(content),hash,body.mutationId];
    if(prior)await tx.query(`UPDATE public.practice_work_configs SET name=$4,content=$5::jsonb,request_hash=$6,mutation_id=$7,version=version+1,updated_at=now() WHERE id=$1 AND physician_id=$2 AND kind=$3`,values);
    else await tx.query('INSERT INTO public.practice_work_configs(id,physician_id,kind,name,content,request_hash,mutation_id) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7)',values);
    // Preserve reviewed versions without chart data; a changed configuration is
    // never retroactively substituted into an already assigned questionnaire.
    await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,old_values,new_values)
      VALUES($1,$1,'update','practice_work_configs',$2,$3::jsonb,$4::jsonb)`,[actor.userId,body.id,JSON.stringify(prior?.content??null),JSON.stringify({kind:body.kind,version:body.version+1,content})]);
    return {id:body.id,version:body.version+1,live:false};
  });
}
