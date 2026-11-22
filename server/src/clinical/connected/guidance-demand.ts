import {z} from 'zod';
import type {Actor} from '../../db.js';
import {id,parse,WorkflowError} from './shared.js';
import {practiceTransaction} from './practice-work.js';

const topic=z.enum(['sleep','breast-screening','colorectal-screening','cervical-screening','lung-screening','fracture-prevention','blood-pressure','diabetes-monitoring','kidney-monitoring','immunization','medication-coverage','other-prevention']);
export async function guidanceDemandAction(actor:Actor, action:string, raw:unknown) {
  if(action==='practices'){
    parse(z.object({}).strict(),raw);
    return practiceTransaction(actor,async tx=>(await tx.query(`SELECT DISTINCT p.id,p.name FROM public.practices p JOIN public.practice_members m ON m.practice_id=p.id
      WHERE m.user_id=$1 AND public.workbench_provider(p.id,$1) ORDER BY p.name,p.id`,[actor.userId])).rows);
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
