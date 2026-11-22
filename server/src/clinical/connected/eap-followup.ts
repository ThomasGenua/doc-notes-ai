import {z} from 'zod';
import {calendarDay} from './daily-shared.js';
import {id,WorkflowError} from './shared.js';

export const eapFollowup=z.object({
  din:z.string().regex(/^\d{8}$/),product:z.string().trim().min(1).max(240),
  status:z.enum(['preparing','submitted','information','approved','not-approved']),
  nextAction:z.string().trim().min(1).max(500),recordedOn:calendarDay.nullable(),
  externalRef:z.string().trim().max(160),letterId:id.nullable(),quote:z.string().max(1200),
  expiresOn:calendarDay.nullable(),renewOn:calendarDay.nullable(),
}).strict();
export function validateEap(kind:string,e:z.infer<typeof eapFollowup>|null|undefined,
  sources:readonly {kind:string;id:string;content:string}[],today?:string){
  if(kind!=='eap'){if(e)throw new WorkflowError(400,'Coverage follow-up does not belong to this workspace.');return;}
  if(!e)throw new WorkflowError(400,'Enter the coverage follow-up details.');
  if(e.status!=='preparing'&&(!e.recordedOn||(today&&e.recordedOn>today)))throw new WorkflowError(400,'Record the actual external event date, not a future date.');
  if(e.status==='submitted'&&!e.externalRef)throw new WorkflowError(400,'Record the external submission receipt or reference. Copying is not submission.');
  if(['information','approved','not-approved'].includes(e.status)){
    const doc=sources.find(s=>s.id===e.letterId&&s.kind==='document');
    if(!doc||!e.quote.trim()||!doc.content.includes(e.quote)||doc.content.indexOf(e.quote)!==doc.content.lastIndexOf(e.quote))throw new WorkflowError(422,'Select the reviewed Ministry letter on this chart and a unique exact passage supporting the decision.');
  }else if(e.letterId||e.quote)throw new WorkflowError(400,'A Ministry decision requires the matching documented status.');
  if(e.status!=='approved'&&(e.expiresOn||e.renewOn))throw new WorkflowError(400,'Only a documented approval can carry coverage dates.');
  if(e.renewOn&&(!e.expiresOn||e.renewOn>e.expiresOn))throw new WorkflowError(400,'Set the renewal reminder no later than the documented expiry.');
}
