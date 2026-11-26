import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {audit,id,parse,WorkflowError} from './shared.js';
import {calendarDay} from './daily-shared.js';
import {promiseLines} from './promise-lines.js';

const scope=z.object({noteId:id,patientId:id,version:z.number().int().positive(),key:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const resolve=scope.extend({decision:z.enum(['create','link','elsewhere','dismiss']),taskId:id.nullable(),confirmed:z.literal(true)}).strict();
type Note={id:string;patient_id:string;patient_name:string;version:number;notes:string|null;treatment_plan:string|null;note_language:string|null};
const projection='n.id,n.patient_id,p.first_name||\' \'||p.last_name AS patient_name,n.version,n.notes,n.treatment_plan,n.note_language';
const owned=` FROM public.patient_notes n JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=n.physician_id
  AND p.archived_at IS NULL WHERE n.physician_id=$1 AND n.signed_at IS NOT NULL`;
export async function promiseSweep(actor:Actor,action:string,raw:unknown){
  if(action==='list'){
    const b=parse(z.object({day:calendarDay,after:id.optional()}).strict(),raw);
    return withActor(actor,async tx=>{
      const {rows}=await tx.query<Note>(`SELECT ${projection} ${owned}
        AND n.signed_at >= ($2::date::timestamp AT TIME ZONE current_setting('app.clinic_time_zone'))
        AND n.signed_at < (($2::date+1)::timestamp AT TIME ZONE current_setting('app.clinic_time_zone'))
        AND ($3::uuid IS NULL OR n.id>$3) ORDER BY n.id LIMIT 16`,[actor.userId,b.day,b.after??null]);
      const notes=rows.slice(0,15),ids=notes.map(n=>n.id);
      if(ids.length)await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id)
        SELECT $1,$1,'view','promise_sweep',n.id,n.patient_id FROM public.patient_notes n WHERE n.physician_id=$1 AND n.id=ANY($2::uuid[])`,[actor.userId,ids]);
      const tasks=(await tx.query(`SELECT patient_id,source_note_id,source_note_version,source_quote FROM public.tasks
        WHERE physician_id=$1 AND source_note_id=ANY($2::uuid[]) AND status<>'cancelled'`,[actor.userId,ids])).rows;
      const reviews=(await tx.query(`SELECT r.note_id,r.version,r.promise_key FROM private.promise_reviews r
        LEFT JOIN public.tasks t ON t.id=r.task_id AND t.physician_id=r.physician_id AND t.patient_id=r.patient_id
        WHERE r.physician_id=$1 AND r.note_id=ANY($2::uuid[]) AND (r.decision IN ('elsewhere','dismiss') OR t.status<>'cancelled')`,[actor.userId,ids])).rows;
      const items=notes.flatMap(n=>promiseLines(n.notes,n.treatment_plan,n.note_language).filter(l=>
        !tasks.some(t=>t.patient_id===n.patient_id&&t.source_note_id===n.id&&t.source_note_version===n.version&&t.source_quote?.trim()===l.quote)&&
        !reviews.some(r=>r.note_id===n.id&&r.version===n.version&&r.promise_key===l.key)
      ).map(l=>({...l,noteId:n.id,patientId:n.patient_id,patientName:n.patient_name,version:n.version})));
      return {items,scanned:notes.length,next:rows.length>15?notes[14]!.id:null};
    });
  }
  if(action!=='options'&&action!=='resolve')throw new WorkflowError(404,'Unknown review action.');
  const write=action==='resolve'?parse(resolve,raw):null,b=write??parse(scope,raw);
  return withActor(actor,async tx=>{
    const n=(await tx.query<Note>(`SELECT ${projection} ${owned} AND n.id=$2 AND n.patient_id=$3 FOR UPDATE OF n FOR SHARE OF p`,[actor.userId,b.noteId,b.patientId])).rows[0];
    if(!n)throw new WorkflowError(404,'Signed note not found.');
    const line=promiseLines(n.notes,n.treatment_plan,n.note_language).find(l=>l.key===b.key);
    if(n.version!==b.version||!line)throw new WorkflowError(409,'Source changed. Refresh the review.');
    if(!write){
      await tx.query("INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id) VALUES($1,$1,'view','promise_task_options',$2,$3)",[actor.userId,b.noteId,b.patientId]);
      const tasks=(await tx.query("SELECT id,title,status FROM public.tasks WHERE physician_id=$1 AND patient_id=$2 AND status<>'cancelled' ORDER BY created_at DESC,id LIMIT 51",[actor.userId,b.patientId])).rows;
      return {tasks:tasks.slice(0,50),more:tasks.length>50};
    }
    if((write.decision==='link')!==!!write.taskId)throw new WorkflowError(400,'Choose the task to link.');
    const params=[actor.userId,b.noteId,b.version,b.key];
    const old=(await tx.query(`SELECT r.decision,r.task_id,(t.id IS NOT NULL AND t.status<>'cancelled') AS available FROM private.promise_reviews r
      LEFT JOIN public.tasks t ON t.id=r.task_id AND t.patient_id=r.patient_id AND t.physician_id=r.physician_id
      WHERE r.physician_id=$1 AND r.note_id=$2 AND r.version=$3 AND r.promise_key=$4`,params)).rows[0];
    if(old&&(old.available||['elsewhere','dismiss'].includes(old.decision))){
      if(old.decision===write.decision&&(write.decision!=='link'||old.task_id===write.taskId))return {saved:true};
      throw new WorkflowError(409,'This line was already reviewed.');
    }
    let taskId=write.taskId;
    if(taskId&&!(await tx.query("SELECT id FROM public.tasks WHERE id=$1 AND physician_id=$2 AND patient_id=$3 AND status<>'cancelled' FOR SHARE",[taskId,actor.userId,b.patientId])).rowCount)
      throw new WorkflowError(409,'Task unavailable.');
    if(write.decision==='create'){
      // Never create a second task for a line already tracked by ordinary note review.
      taskId=(await tx.query("SELECT id FROM public.tasks WHERE physician_id=$1 AND patient_id=$2 AND source_note_id=$3 AND source_note_version=$4 AND btrim(source_quote)=$5 AND status<>'cancelled' ORDER BY id LIMIT 1",
        [actor.userId,b.patientId,b.noteId,b.version,line.quote])).rows[0]?.id;
      if(!taskId){
        const created=await tx.query(`INSERT INTO public.tasks(physician_id,patient_id,patient_name,title,status,priority,task_type,source_note_id,source_note_version,source_quote,origin)
          VALUES($1,$2,$3,$4,'pending','medium','follow-up',$5,$6,$4,'note-review') RETURNING id`,[actor.userId,b.patientId,n.patient_name,line.quote,b.noteId,b.version]);
        taskId=created.rows[0].id;
      }
    }
    await tx.query(`INSERT INTO private.promise_reviews(physician_id,note_id,version,promise_key,patient_id,decision,task_id)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(physician_id,note_id,version,promise_key)
      DO UPDATE SET decision=excluded.decision,task_id=excluded.task_id,reviewed_at=now()`,[...params,b.patientId,write.decision,taskId??null]);
    await audit(tx,actor,b.patientId,'promise_review',b.noteId,{version:b.version,key:b.key,decision:write.decision,taskId});
    return {saved:true};
  });
}
