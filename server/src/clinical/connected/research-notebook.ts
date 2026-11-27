import {z} from 'zod';
import type {Actor} from '../../db.js';
import {digest,id,parse,WorkflowError,type Tx} from './shared.js';
import {calendarDay} from './daily-shared.js';
import {practiceTransaction} from './practice-work.js';
const short=z.string().trim().max(180).refine(v=>Array.from(v).every(c=>c.charCodeAt(0)>=32&&c.charCodeAt(0)!==127));
const kinds=z.enum(['research-question','research-learning']);
const cpdFrameworks = z.enum(['none', 'cfpc_mainpro_self_learning', 'rcpsc_section_2_plp']);
export const savedQuestion=z.object({population:short.refine(Boolean),intervention:short.refine(Boolean),comparison:short,outcome:short,design:z.enum(['any','trial','review','guideline']),since:z.string().regex(/^(?:19\d{2}|20\d{2})?$/)}).strict();
async function audit(tx:Tx,actor:Actor,recordId:string,operation:string,kind:string){
  await tx.query("INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,new_values) VALUES($1,$1,'update','practice_work_configs',$2,$3::jsonb)",[actor.userId,recordId,JSON.stringify({operation,kind})]);
}
export async function researchNotebookAction(actor:Actor,action:string,raw:unknown):Promise<unknown>{
  if(action==='list'){
    const body=parse(z.object({kind:kinds,archived:z.boolean().default(false),cursor:id.optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const rows=(await tx.query(`SELECT c.id,c.name,c.content,c.version,c.created_at,
        (SELECT jsonb_build_object('generation',w.generation,'query',w.query,'start_day',w.start_day,'checked_through',w.checked_through,'state',w.state)
         FROM private.research_watches w WHERE w.question_id=c.id AND w.physician_id=$1) AS watch,
        CASE WHEN c.kind='research-learning' THEN EXISTS(SELECT 1 FROM public.workbench_library l WHERE l.id::text=c.content->>'libraryId' AND l.hash=c.content->>'libraryHash' AND l.physician_id=$1 AND NOT l.withdrawn) ELSE true END AS source_available
        FROM public.practice_work_configs c WHERE c.physician_id=$1 AND c.kind=$2 AND (c.content->>'archived')::boolean=$3
        AND ($4::uuid IS NULL OR c.id>$4) ORDER BY c.id LIMIT 31`,[actor.userId,body.kind,body.archived,body.cursor??null])).rows;
      return {items:rows.slice(0,30),nextCursor:rows.length>30?rows[29]!.id:null};
    });
  }
  if(action==='archive'){
    const body=parse(z.object({id,version:z.number().int().positive(),mutationId:id,archived:z.boolean(),confirmed:z.literal(true)}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const row=(await tx.query("SELECT * FROM public.practice_work_configs WHERE id=$1 AND physician_id=$2 AND kind IN ('research-question','research-learning') FOR UPDATE",[body.id,actor.userId])).rows[0];
      if(!row)throw new WorkflowError(404,'Saved research entry not found.');
      const hash=digest(body);
      if(row.mutation_id===body.mutationId){if(row.request_hash!==hash)throw new WorkflowError(409,'Retry contents changed.');return {id:row.id,version:row.version};}
      if(row.version!==body.version)throw new WorkflowError(409,'Entry changed. Reload before updating its archive status.');
      await tx.query("UPDATE public.practice_work_configs SET content=jsonb_set(content,'{archived}',$2::jsonb),version=version+1,mutation_id=$3,request_hash=$4,updated_at=now() WHERE id=$1",[body.id,JSON.stringify(body.archived),body.mutationId,hash]);
      await audit(tx,actor,body.id,body.archived?'research_archived':'research_restored',row.kind);return {id:body.id,version:row.version+1};
    });
  }
  const common={id,name:short.refine(Boolean),confirmed:z.literal(true),noPatientData:z.literal(true)};
  const body=action==='save-question'?parse(z.object({...common,question:savedQuestion}).strict(),raw):action==='save-learning'?parse(z.object({...common,libraryId:id,libraryHash:z.string().regex(/^[a-f0-9]{64}$/),question:z.string().trim().min(1).max(1200),reflection:z.string().trim().min(1).max(4000),minutes:z.number().int().min(1).max(480),learnedOn:calendarDay,cpdFramework:cpdFrameworks.optional(),learningOutcome:z.string().trim().max(1200).optional(),practiceImpact:z.string().trim().max(1200).optional()}).strict(),raw):null;
  if(!body)throw new WorkflowError(400,'Unknown notebook action.');
  const kind=action==='save-question'?'research-question':'research-learning';
  return practiceTransaction(actor,async tx=>{
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`research-notebook:${actor.userId}:${body.id}`]);
    const hash=digest(body),old=(await tx.query('SELECT id,request_hash,kind FROM public.practice_work_configs WHERE id=$1 AND physician_id=$2',[body.id,actor.userId])).rows[0];
    if(old){if(old.request_hash!==hash||old.kind!==kind)throw new WorkflowError(409,'This ID names a different saved entry.');return {id:body.id};}
    const today=(await tx.query('SELECT public.clinic_today()::text AS day')).rows[0].day as string;
    let content:unknown;
    if('libraryId' in body){
      if(body.learnedOn>today)throw new WorkflowError(400,'Learning date cannot be in the future.');
      const source=(await tx.query("SELECT id,name,content,version FROM public.workbench_library WHERE id=$1 AND hash=$2 AND physician_id=$3 AND kind='evidence' AND NOT withdrawn FOR SHARE",[body.libraryId,body.libraryHash,actor.userId])).rows[0];
      if(!source)throw new WorkflowError(409,'Choose an available evidence version that you own.');
      // References only: never copy the appraisal, patient records or abstracts.
      content={question:body.question,reflection:body.reflection,minutes:body.minutes,learnedOn:body.learnedOn,libraryId:body.libraryId,libraryHash:body.libraryHash,sourceName:source.name,sourceVersion:source.version,sourceUrl:source.content.sourceUrl,archived:false,noPatientData:true,accredited:false,...(body.cpdFramework&&body.cpdFramework!=='none'?{cpdFramework:body.cpdFramework}:{}),...(body.learningOutcome?{learningOutcome:body.learningOutcome}:{}),...(body.practiceImpact?{practiceImpact:body.practiceImpact}:{})};
    }else{
      if(body.question.since&&body.question.since>today.slice(0,4))throw new WorkflowError(400,'Publication year cannot be in the future.');
      content={question:body.question,archived:false,noPatientData:true};
    }
    await tx.query('INSERT INTO public.practice_work_configs(id,physician_id,kind,name,content,request_hash,mutation_id) VALUES($1,$2,$3,$4,$5::jsonb,$6,$1)',[body.id,actor.userId,kind,body.name,JSON.stringify(content),hash]);
    await audit(tx,actor,body.id,'research_saved',kind);return {id:body.id};
  });
}
