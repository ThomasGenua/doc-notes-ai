import { z } from 'zod';
import type { Actor } from '../../db.js';
import { digest,id,parse,WorkflowError } from './shared.js';
import { calendarDay } from './daily-shared.js';
import { practiceTransaction } from './practice-work.js';
const workflows=['referral','checkin','form','pharmacy','note'] as const;
const text=z.string().trim().min(1).max(180);
export async function clinicPilotAction(actor:Actor,action:string,raw:unknown):Promise<unknown>{
  if(action==='setup'){
    const body=parse(z.object({id,name:text,startsOn:calendarDay,endsOn:calendarDay,syntheticOnly:z.boolean(),participants:z.number().int().min(3).max(5),
      privacyReference:text,clinicApprovalReference:text,consentReference:text,clinicalValidationReference:text,
      targetMinutesSaved:z.number().min(0).max(120),maxCorrectionRate:z.number().min(0).max(100),confirmed:z.literal(true)}).strict(),raw);
    if(body.endsOn<body.startsOn)throw new WorkflowError(400,'Pilot dates are reversed.');
    return practiceTransaction(actor,async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`pilot:${body.id}`]);
      const old=(await tx.query('SELECT request_hash FROM public.practice_work_configs WHERE id=$1 AND physician_id=$2 AND kind=\'pilot\'',[body.id,actor.userId])).rows[0];
      if(old){if(old.request_hash!==digest(body))throw new WorkflowError(409,'This pilot ID names a different protocol.');return {id:body.id};}
      await tx.query("INSERT INTO public.practice_work_configs(id,physician_id,kind,name,content,request_hash,mutation_id) VALUES($1,$2,'pilot',$3,$4::jsonb,$5,$1)",[body.id,actor.userId,body.name,JSON.stringify(body),digest(body)]);
      return {id:body.id};
    });
  }
  if(action==='list'){
    parse(z.object({}).strict(),raw);return practiceTransaction(actor,async tx=>({items:(await tx.query("SELECT id,name,content,created_at FROM public.practice_work_configs WHERE physician_id=$1 AND kind='pilot' ORDER BY created_at DESC,id LIMIT 21",[actor.userId])).rows}));
  }
  if(!['record','report'].includes(action))throw new WorkflowError(400,'Unknown pilot action.');
  const record=z.object({pilotId:id,id,phase:z.enum(['baseline','assisted']),workflow:z.enum(workflows),observedOn:calendarDay,
    minutes:z.number().positive().max(480),corrections:z.number().int().min(0).max(100),abandoned:z.boolean(),rework:z.boolean(),safetyStop:z.boolean(),confirmed:z.literal(true)}).strict();
  const observation=action==='record'?parse(record,raw):null;
  const body=observation??parse(z.object({pilotId:id}).strict(),raw);
  return practiceTransaction(actor,async tx=>{
    const run=(await tx.query("SELECT content FROM public.practice_work_configs WHERE id=$1 AND physician_id=$2 AND kind='pilot' FOR UPDATE",[body.pilotId,actor.userId])).rows[0];
    if(!run)throw new WorkflowError(404,'Pilot protocol not found.');
    const stopped=(await tx.query('SELECT id FROM public.clinic_pilot_observations WHERE pilot_id=$1 AND physician_id=$2 AND safety_stop LIMIT 1',[body.pilotId,actor.userId])).rowCount!>0;
    if(observation){
      const body=observation;
      const old=(await tx.query('SELECT request_hash FROM public.clinic_pilot_observations WHERE id=$1 AND physician_id=$2',[body.id,actor.userId])).rows[0];
      if(old){if(old.request_hash!==digest(body))throw new WorkflowError(409,'This observation retry names different measurements.');return {id:body.id};}
      if(stopped)throw new WorkflowError(409,'This pilot is stopped by a safety signal. Clinic review is required before a new protocol.');
      const today=(await tx.query('SELECT public.clinic_today()::text AS day')).rows[0].day;
      if(body.observedOn>today||body.observedOn<run.content.startsOn||body.observedOn>run.content.endsOn)throw new WorkflowError(400,'Observation must be a past or current date within this protocol.');
      await tx.query('INSERT INTO public.clinic_pilot_observations(id,physician_id,pilot_id,phase,workflow,observed_on,minutes,corrections,abandoned,rework,safety_stop,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[body.id,actor.userId,body.pilotId,body.phase,body.workflow,body.observedOn,body.minutes,body.corrections,body.abandoned,body.rework,body.safetyStop,digest(body)]);
      return {id:body.id,stopped:body.safetyStop};
    }
    const rows=(await tx.query(`SELECT phase,workflow,count(*)::integer AS observations,
      count(*) FILTER(WHERE NOT abandoned)::integer AS completed,
      round(avg(minutes) FILTER(WHERE NOT abandoned),2)::float AS mean_minutes,
      percentile_cont(0.5) WITHIN GROUP(ORDER BY minutes) FILTER(WHERE NOT abandoned) AS median_minutes,
      count(*) FILTER(WHERE corrections>0)::integer AS corrected,count(*) FILTER(WHERE abandoned)::integer AS abandoned,
      count(*) FILTER(WHERE rework)::integer AS rework,count(*) FILTER(WHERE safety_stop)::integer AS safety_stops
      FROM public.clinic_pilot_observations WHERE pilot_id=$1 AND physician_id=$2 GROUP BY phase,workflow ORDER BY workflow,phase`,[body.pilotId,actor.userId])).rows;
    return {protocol:run.content,rows,stopped,scope:'Your manually entered observations only. Synthetic data is not clinical evidence. Abandoned work is excluded from completion-time statistics. These are descriptive, unpaired results, not proof of clinical benefit.'};
  });
}
