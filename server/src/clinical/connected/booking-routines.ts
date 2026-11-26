import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {config as runtime} from '../../config.js';
import {digest,id,parse,WorkflowError} from './shared.js';
import {bookingJoin,bookingState,noDirective} from './visit-booking.js';

const scope=z.object({practiceId:id}).strict(),target=scope.extend({id,version:z.number().int().nonnegative()}).strict();
const config=target.extend({name:z.string().trim().min(1).max(72),window:z.enum(['next_week','next_seven','overdue']),
  filter:z.enum(['no_next','due_calls','outstanding','declined']),confirmed:z.literal(true)}).strict();
const runInput=target.extend({runId:id,previousId:id.nullable()}).strict();
const stale=()=>new WorkflowError(409,'The routine or comparison changed. Refresh before running again.');
export async function bookingRoutineAction(actor:Actor,action:string,raw:unknown){
  const list=action==='list'?parse(scope,raw):null,save=action==='save'?parse(config,raw):null,
    archive=action==='archive'?parse(target.extend({confirmed:z.literal(true)}).strict(),raw):null,run=action==='run'?parse(runInput,raw):null;
  const b=list??save??archive??run;if(!b)throw new WorkflowError(400,'Unknown routine action.');
  return withActor(actor,async tx=>{
    if(!(await tx.query('SELECT public.workbench_provider($1,$2) AS ok',[b.practiceId,actor.userId])).rows[0].ok)throw new WorkflowError(403,'Active clinic provider membership required.');
    if(list){
      return {items:(await tx.query(`SELECT t.id,t.name,t.due_window AS window,t.call_filter AS filter,t.version,t.created_by=$2 AS "canEdit",
        s.id AS "lastRun" FROM private.booking_routines t LEFT JOIN LATERAL(SELECT id FROM private.booking_routine_runs s
        WHERE s.routine_id=t.id AND s.physician_id=$2 ORDER BY ran_at DESC,id DESC LIMIT 1)s ON true
        WHERE t.practice_id=$1 AND NOT t.archived ORDER BY lower(t.name),t.id`,[b.practiceId,actor.userId])).rows};
    }
    if(save||archive){
      const v=(save??archive)!;
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',['routine-config:'+b.practiceId]);
      const prior=(await tx.query('SELECT * FROM private.booking_routines WHERE id=$1 AND practice_id=$2',[v.id,b.practiceId])).rows[0];
      if(prior&&(prior.created_by!==actor.userId||prior.archived))throw stale();
      if(save&&prior&&prior.name===save.name&&prior.due_window===save.window&&prior.call_filter===save.filter)return {id:v.id,version:prior.version};
      if((prior?.version??0)!==v.version)throw stale();
      if(archive){if(!prior)throw stale();await tx.query('UPDATE private.booking_routines SET archived=true,version=version+1 WHERE id=$1',[v.id]);}
      if(save){
        const args=[save.id,b.practiceId,actor.userId,save.name,save.window,save.filter];
        if(!prior&&(await tx.query('SELECT count(*)::int AS n FROM private.booking_routines WHERE practice_id=$1 AND NOT archived',[b.practiceId])).rows[0].n>=30)
          throw new WorkflowError(409,'Archive an unused routine before adding another.');
        if(prior)await tx.query('UPDATE private.booking_routines SET name=$2,due_window=$3,call_filter=$4,version=version+1 WHERE id=$1',[v.id,save.name,save.window,save.filter]);
        else await tx.query('INSERT INTO private.booking_routines(id,practice_id,created_by,name,due_window,call_filter) VALUES($1,$2,$3,$4,$5,$6)',args);
      }
      return {id:v.id,version:v.version+1};
    }
    if(!run)throw stale();
    await tx.query('SELECT pg_advisory_xact_lock_shared(hashtext($1))',['routine-config:'+b.practiceId]);
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',['routine-run:'+run.id+':'+actor.userId]);
    const t=(await tx.query('SELECT due_window,call_filter,version FROM private.booking_routines WHERE id=$1 AND practice_id=$2 AND NOT archived',[run.id,b.practiceId])).rows[0];
    if(!t||t.version!==run.version)throw stale();
    const latest=(await tx.query('SELECT id,version,previous_id,expected_previous,ran_at FROM private.booking_routine_runs WHERE routine_id=$1 AND physician_id=$2 ORDER BY ran_at DESC,id DESC LIMIT 1',[run.id,actor.userId])).rows[0];
    const replay=latest?.id===run.runId;
    if((replay?latest.expected_previous:(latest?.id??null))!==run.previousId)throw stale();
    const earlier=replay?latest.previous_id:(latest?.version===t.version?latest.id:null);
    const {rows}=await tx.query(`WITH dates AS (SELECT public.clinic_today() AS today), candidates AS (
      SELECT r.id,r.note_id AS "noteId",p.first_name||' '||p.last_name AS "patientName",r.through_day::text AS due,
        ${bookingState} AS state,coalesce(link.revision,0) AS revision,cb.sequence,cb.called,cb.outcome AS "lastOutcome",
        CASE WHEN cb.available THEN cb.owner_name END AS owner,CASE WHEN cb.available THEN cb.next_day::text END AS "nextDay",
        CASE WHEN cb.available THEN cb.owner_id END AS "ownerId",dates.today
      FROM private.visit_booking_requests r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id AND p.archived_at IS NULL
      CROSS JOIN dates ${bookingJoin}
      LEFT JOIN LATERAL (SELECT c.sequence,c.outcome,c.owner_id,c.owner_name,c.next_day,c.called_at AS called,
        private.booking_owner_available(r.id,c.owner_id,$5) AS available FROM private.booking_callbacks c WHERE c.request_id=r.id
        AND c.booking_revision=coalesce(link.revision,0) ORDER BY sequence DESC LIMIT 1) cb ON true
      WHERE r.practice_id=$1 AND r.physician_id=$2 AND r.withdrawn_at IS NULL AND ${noDirective}
        AND CASE $3::text WHEN 'overdue' THEN r.through_day<today WHEN 'next_week' THEN r.through_day BETWEEN
          date_trunc('week',today::timestamp)::date+7 AND date_trunc('week',today::timestamp)::date+13 ELSE r.through_day BETWEEN today AND today+6 END)
      SELECT id,"noteId","patientName",due,state,revision,sequence,"lastOutcome",owner,"ownerId","nextDay" FROM candidates
      WHERE state IN('requested','rebook') AND CASE $4::text WHEN 'declined' THEN "lastOutcome"='declined'
        ELSE "lastOutcome" IS DISTINCT FROM 'declined' AND CASE $4::text WHEN 'no_next' THEN "nextDay" IS NULL
          WHEN 'due_calls' THEN "nextDay"::date<=today ELSE true END END ORDER BY due,id LIMIT 301`,
      [b.practiceId,actor.userId,t.due_window,t.call_filter,runtime.BILLING_PAST_DUE_GRACE_DAYS]);
    if(rows.length>300)throw new WorkflowError(409,'More than 300 matching requests. Narrow this routine; no comparison was saved.');
    const current=rows.map(r=>({id:r.id,hash:digest(r)}));
    const hashes=async(s:string|null)=>new Map<string,string>(s?(await tx.query('SELECT request_id,fingerprint FROM private.booking_routine_entries WHERE run_id=$1',[s])).rows.map(r=>[r.request_id,r.fingerprint]):[]);
    const old=await hashes(earlier);
    if(replay){const last=await hashes(latest.id);if(last.size!==current.length||current.some(r=>last.get(r.id)!==r.hash))throw stale();}
    else{
      await tx.query('INSERT INTO private.booking_routine_runs(id,routine_id,physician_id,version,previous_id,expected_previous) VALUES($1,$2,$3,$4,$5,$6)',[run.runId,run.id,actor.userId,t.version,earlier,run.previousId]);
      if(current.length)await tx.query('INSERT INTO private.booking_routine_entries(run_id,request_id,fingerprint) SELECT $1,x.id,x.hash FROM unnest($2::uuid[],$3::text[]) x(id,hash)',[run.runId,current.map(r=>r.id),current.map(r=>r.hash)]);
      await tx.query('DELETE FROM private.booking_routine_runs WHERE routine_id=$1 AND physician_id=$2 AND id<>$3 AND id IS DISTINCT FROM $4::uuid',[run.id,actor.userId,run.runId,earlier]);
      await tx.query("INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,new_values) VALUES($1,$1,'view','booking_routine_runs',$2,'{\"workflow\":\"booking_routine_run\"}'::jsonb)",[actor.userId,run.runId]);
    }
    const ids=new Set(current.map(r=>r.id));
    return {runId:run.runId,first:!earlier,left:[...old.keys()].filter(k=>!ids.has(k)).length,
      items:rows.map((r,i)=>({id:r.id,noteId:r.noteId,patientName:r.patientName,due:r.due,owner:r.owner,ownerId:r.ownerId,nextDay:r.nextDay,outcome:r.lastOutcome,
        change:!old.has(r.id)?'new':old.get(r.id)===current[i]!.hash?'same':'changed'}))};
  }).catch(e=>{if((e as {code?:string}).code==='23505')throw stale();throw e;});
}
