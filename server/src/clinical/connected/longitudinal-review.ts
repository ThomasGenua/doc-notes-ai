import {z} from 'zod';
import {id,WorkflowError} from './shared.js';
import {calendarDay} from './daily-shared.js';
import type {CareSource} from './care-cases.js';
const unique=<T extends {id:string}>(rows:T[])=>new Set(rows.map(r=>r.id)).size===rows.length;
const passage=z.object({sourceId:id,quote:z.string().trim().min(5).max(2500),context:z.enum(['current-record','historical','planned','reported','uncertain']),eventOn:calendarDay.nullable()}).strict();
export const discrepancies=z.array(z.object({id,topic:z.string().trim().min(1).max(200),left:passage,right:passage,
  status:z.enum(['pending','clarified','unresolved']),resolution:z.string().trim().max(2000),followupItemId:id.nullable()}).strict()).max(20).refine(unique);
export const treatmentResponse=z.object({change:z.string().trim().min(5).max(2000),startedOn:calendarDay,sourceId:id,quote:z.string().trim().min(5).max(2500),
  question:z.string().trim().min(5).max(1000),observations:z.array(z.object({id,on:calendarDay,sourceId:id,quote:z.string().trim().min(5).max(2500),
    kind:z.enum(['symptom','measurement','adverse-event','adherence','other']),reporter:z.enum(['patient','caregiver','clinician','document','unknown']),
    label:z.string().trim().min(1).max(120),value:z.string().trim().max(80),unit:z.string().trim().max(80),interpretation:z.string().trim().max(1000)}).strict()).max(40).refine(unique),
  conclusion:z.string().trim().max(2000),missingFollowup:z.string().trim().max(1000)}).strict();
export type LongitudinalPayload={discrepancies?:z.infer<typeof discrepancies>|null|undefined;treatmentResponse?:z.infer<typeof treatmentResponse>|null|undefined;items:{id:string;decision:string}[]};
function exact(sources:CareSource[],sourceId:string,quote:string){const s=sources.find(s=>s.id===sourceId);if(!s||!s.content.includes(quote)||s.content.indexOf(quote)!==s.content.lastIndexOf(quote))throw new WorkflowError(422,'Each observation requires an exact, unambiguous passage from a linked current source.');}
export function validateLongitudinal(kind:string,p:LongitudinalPayload,sources:CareSource[],closing:boolean){
  if((kind==='discrepancy')!==!!p.discrepancies||(kind==='response')!==!!p.treatmentResponse)throw new WorkflowError(400,'Use the matching longitudinal review fields.');
  for(const d of p.discrepancies??[]){
    if(d.left.sourceId===d.right.sourceId)throw new WorkflowError(400,'Compare two different records; neither record wins automatically.');
    exact(sources,d.left.sourceId,d.left.quote);exact(sources,d.right.sourceId,d.right.quote);
    if(d.status!=='pending'&&d.resolution.length<5)throw new WorkflowError(400,'Record your assessment of the discrepancy.');
    const task=p.items.find(i=>i.id===d.followupItemId);
    if(d.followupItemId&&!task)throw new WorkflowError(400,'Retain the linked discrepancy follow-up item.');
    if(closing&&(d.status==='pending'||(d.status==='unresolved'&&(!task||!['done','reject','not_required'].includes(task.decision)))))throw new WorkflowError(400,'Review every discrepancy and resolve its follow-up before closing.');
  }
  const r=p.treatmentResponse;
  if(r){exact(sources,r.sourceId,r.quote);for(const o of r.observations)exact(sources,o.sourceId,o.quote);
    if(closing&&(!r.conclusion||(!r.observations.length&&!r.missingFollowup)))throw new WorkflowError(400,'Record an outcome and explicitly document missing follow-up when no observations are available.');}
}
export function retainLongitudinal(prior:LongitudinalPayload,next:LongitudinalPayload){
  if(prior.discrepancies?.some(d=>!next.discrepancies?.some(n=>n.id===d.id)))throw new WorkflowError(409,'Retain saved discrepancies and record their resolution instead of deleting them.');
  if(prior.treatmentResponse?.observations.some(o=>!next.treatmentResponse?.observations.some(n=>n.id===o.id)))throw new WorkflowError(409,'Retain saved observations; explain corrections in the interpretation and version history.');
}
