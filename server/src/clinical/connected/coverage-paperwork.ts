import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {audit,chart,digest,id,parse,WorkflowError} from './shared.js';
import {calendarDay} from './daily-shared.js';

const refs=z.array(z.object({id,hash:z.string().regex(/^[a-f0-9]{64}$/)}).strict()).max(50)
  .refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length);
type Rx={id:string;medication_name:string;dosage:string;frequency:string;duration:string|null;recorded_on:string};
const columns="id,medication_name,dosage,frequency,duration,(created_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date::text AS recorded_on";
const scope=z.object({patientId:id,din:z.string().regex(/^\d{8}$/)}).strict();
const field=z.string().max(2500);
const draft=z.object({effective:calendarDay,productKey:z.string().min(1).max(3000),fields:z.object({product:field,indication:field,criterion:field,reasonCode:z.literal(''),history:field,rationale:field}).strict(),
  sources:refs,preview:z.string().max(50000).nullable(),previousPreview:z.string().max(50000).nullable()}).strict()
  .refine(v=>Buffer.byteLength(JSON.stringify(v))<310000,'Worksheet exceeds the chart draft limit.');
export async function coveragePaperworkAction(actor:Actor,action:string,raw:unknown){
  if(!['sources','verify','draft-status','draft-load','draft-save'].includes(action))throw new WorkflowError(400,'Unknown coverage worksheet action.');
  const save=action==='draft-save'?parse(scope.extend({version:z.number().int().nonnegative(),mutationId:id,draft,confirmed:z.literal(true)}).strict(),raw):null;
  const body=action==='sources'?parse(z.object({patientId:id,page:z.number().int().min(0).max(10000)}).strict(),raw)
    :action==='verify'?parse(z.object({patientId:id,sources:refs}).strict(),raw):save??parse(scope,raw);
  return withActor(actor,async tx=>{
    await chart(tx,actor,body.patientId);
    // Same inclusive start/exclusive withdrawal day as privacyRules.isDirectiveActive.
    // The worksheet cannot establish that the destination is exempt from a restricted scope.
    if((await tx.query(`SELECT 1 FROM public.consent_directives WHERE physician_id=$1 AND patient_id=$2
      AND effective_on<=public.clinic_today() AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today()) LIMIT 1`,[actor.userId,body.patientId])).rowCount)
      throw new WorkflowError(409,'Check the active consent directive before preparing paperwork.');
    const read=`SELECT ${columns} FROM public.prescriptions WHERE physician_id=$1 AND patient_id=$2`;
    if('din' in body){
      const args=[actor.userId,body.patientId,body.din];
      if(save)await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))",['eap-draft:'+args.join(':')]);
      if(action==='draft-status')return {version:(await tx.query('SELECT version FROM private.coverage_worksheet_drafts WHERE physician_id=$1 AND patient_id=$2 AND din=$3',args)).rows[0]?.version??0};
      const existing=(await tx.query('SELECT version,payload,mutation_id,request_hash FROM private.coverage_worksheet_drafts WHERE physician_id=$1 AND patient_id=$2 AND din=$3',args)).rows[0];
      if(!save&&!existing)throw new WorkflowError(404,'No saved worksheet for this chart and product.');
      const v=save?.draft??draft.parse(existing.payload);
      // This is a draft, not a prescription change. FOR SHARE also applies the
      // prescription UPDATE policies and can hide a perfectly readable source.
      // Resume and copy independently check the current fingerprints again.
      const sourceRows=(await tx.query<Rx>(read+' AND id=ANY($3::uuid[])',[actor.userId,body.patientId,v.sources.map(r=>r.id)])).rows.map(r=>({...r,hash:digest(r)}));
      const current=v.sources.flatMap(ref=>sourceRows.filter(r=>r.id===ref.id&&r.hash===ref.hash));
      if(!save){
        await audit(tx,actor,body.patientId,'coverage_worksheet_read',body.patientId,{version:existing.version});
        return {version:existing.version,draft:v,current,changed:current.length!==v.sources.length};
      }
      const hash=digest(save);
      if(existing?.mutation_id===save.mutationId){if(existing.request_hash!==hash)throw new WorkflowError(409,'This save does not match the earlier save.');return {version:existing.version};}
      if((existing?.version??0)!==save.version)throw new WorkflowError(409,'Another worksheet version was saved. Resume it before overwriting.');
      if(current.length!==v.sources.length)throw new WorkflowError(409,'A selected prescription changed. Reselect the current source.');
      await tx.query(`INSERT INTO private.coverage_worksheet_drafts(physician_id,patient_id,din,version,payload,mutation_id,request_hash)
        VALUES($1,$2,$3,$4,$5::jsonb,$6,$7) ON CONFLICT(physician_id,patient_id,din) DO UPDATE SET version=EXCLUDED.version,
        payload=EXCLUDED.payload,mutation_id=EXCLUDED.mutation_id,request_hash=EXCLUDED.request_hash,updated_at=now()`,
        [...args,save.version+1,JSON.stringify(v),save.mutationId,hash]);
      await audit(tx,actor,body.patientId,'coverage_worksheet_save',body.patientId,{version:save.version+1});
      return {version:save.version+1};
    }
    if('page' in body){
      const rows=(await tx.query<Rx>(read+' ORDER BY created_at DESC,id OFFSET $3 LIMIT 16',[actor.userId,body.patientId,body.page*15])).rows;
      return {items:rows.slice(0,15).map(r=>({...r,hash:digest(r)})),more:rows.length>15};
    }
    const current=(await tx.query<Rx>(read+' AND id=ANY($3::uuid[])',[actor.userId,body.patientId,body.sources.map(r=>r.id)])).rows;
    if(body.sources.some(ref=>!current.some(r=>r.id===ref.id&&digest(r)===ref.hash)))throw new WorkflowError(409,'A selected prescription changed or is unavailable. Reselect the current source.');
    return {verified:true};
  },{repeatableRead:!save});
}
