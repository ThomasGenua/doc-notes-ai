import {z} from 'zod';
import type {Actor} from '../../db.js';
import {id,parse,WorkflowError} from './shared.js';
import {practiceTransaction} from './practice-work.js';
import {calendarDay} from './daily-shared.js';

const topic=z.enum(['sleep','breast-screening','colorectal-screening','cervical-screening','lung-screening','fracture-prevention','blood-pressure','diabetes-monitoring','kidney-monitoring','immunization','medication-coverage','other-prevention']);
type Editorial={canStart:boolean;items:{topic:string;prioritized:boolean;due:string|null}[]};
export function guidanceDemandAction(actor:Actor,action:'practices',raw:unknown):Promise<{id:string;name:string}[]>;
export function guidanceDemandAction(actor:Actor,action:'editorial'|'start-review',raw:unknown):Promise<Editorial>;
export function guidanceDemandAction(actor:Actor,action:string,raw:unknown):Promise<unknown>;
export async function guidanceDemandAction(actor:Actor, action:string, raw:unknown) {
  if(action==='practices'){
    parse(z.object({}).strict(),raw);
    return practiceTransaction(actor,async tx=>(await tx.query(`SELECT DISTINCT p.id,p.name FROM public.practices p JOIN public.practice_members m ON m.practice_id=p.id
      WHERE m.user_id=$1 AND public.workbench_provider(p.id,$1) ORDER BY p.name,p.id`,[actor.userId])).rows);
  }
  if(action==='editorial'||action==='start-review'){
    const scope=z.object({practiceId:id}).strict();
    const start=action==='start-review'?parse(scope.extend({topic,reviewDue:calendarDay,confirmed:z.literal(true)}),raw):null;
    const b=start??parse(scope,raw);
    return practiceTransaction(actor,async tx=>{
      const access=(await tx.query(`SELECT public.workbench_provider($1,$2) AS allowed,EXISTS(SELECT 1 FROM public.practice_members WHERE practice_id=$1 AND user_id=$2 AND role='owner' AND is_active) AS owner,public.clinic_today()::text AS today`,[b.practiceId,actor.userId])).rows[0];
      if(!access.allowed)throw new WorkflowError(403,'Active clinic provider membership required.');
      const top='SELECT topic,total FROM private.guidance_topic_totals($1) ORDER BY total DESC,topic COLLATE "C" LIMIT 3';
      if(start){
        const b=start;
        if(!access.owner)throw new WorkflowError(403,'Only an active clinic owner can start editorial work.');
        if(b.reviewDue<access.today)throw new WorkflowError(400,'Choose today or a future review date.');
        await tx.query(`INSERT INTO private.guidance_editorial_work(practice_id,topic,review_due,started_by)
          SELECT $1,$2,$3,$4 WHERE EXISTS(SELECT 1 FROM (${top}) t WHERE t.topic=$2) ON CONFLICT DO NOTHING`,[b.practiceId,b.topic,b.reviewDue,actor.userId]);
        const item=(await tx.query('SELECT review_due::text AS due FROM private.guidance_editorial_work WHERE practice_id=$1 AND topic=$2',[b.practiceId,b.topic])).rows[0];
        if(item?.due!==b.reviewDue)throw new WorkflowError(409,'Topic ranks or review date changed. Refresh the board.');
      }
      const {rows}=await tx.query(`WITH ranked AS (${top}), started AS (SELECT topic,review_due FROM private.guidance_editorial_work WHERE practice_id=$1)
        SELECT coalesce(r.topic,s.topic) AS topic,r.topic IS NOT NULL AS prioritized,s.review_due::text AS due
        FROM ranked r FULL JOIN started s USING(topic) ORDER BY r.total DESC NULLS LAST,coalesce(r.topic,s.topic) COLLATE "C"`,[b.practiceId]);
      return {canStart:access.owner,items:rows};
    });
  }
  if(!['list','request','remove'].includes(action))throw new WorkflowError(400,'Unknown topic request action.');
  const b=action==='list'?parse(z.object({practiceId:id}).strict(),raw):parse(z.object({practiceId:id,topic,confirmed:z.literal(true)}).strict(),raw);
  return practiceTransaction(actor,async tx=>{
    if(!(await tx.query('SELECT public.workbench_provider($1,$2) AS ok',[b.practiceId,actor.userId])).rows[0].ok)throw new WorkflowError(403,'Active clinic provider membership required.');
    if('topic' in b){
      if(action==='request')await tx.query('INSERT INTO private.guidance_topic_requests(practice_id,physician_id,topic) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[b.practiceId,actor.userId,b.topic]);
      else await tx.query('DELETE FROM private.guidance_topic_requests WHERE practice_id=$1 AND physician_id=$2 AND topic=$3',[b.practiceId,actor.userId,b.topic]);
    }
    return (await tx.query(`SELECT t.topic,t.total,EXISTS(SELECT 1 FROM private.guidance_topic_requests r WHERE r.practice_id=$1 AND r.physician_id=$2 AND r.topic=t.topic) AS mine
      FROM private.guidance_topic_totals($1) t ORDER BY t.total DESC,t.topic`,[b.practiceId,actor.userId])).rows;
  });
}
