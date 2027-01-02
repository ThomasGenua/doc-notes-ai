import { refuseLegacyEgress } from '../../ai/legacy-egress.js';
import {z} from 'zod';
import {config} from '../../config.js';
import type {Actor} from '../../db.js';
import {gatewayUrl} from '../../ai/boundary.js';
import { chatModel, gatewayApiKey } from '../../ai/providers.js';
import { chatFetch } from '../../ai/canada-chat.js';
import {careSource,type CareSource} from './care-cases.js';
import {practiceTransaction} from './practice-work.js';
import {requireConsent} from './sources.js';
import {confirmedPatientIdentity,id,parse,WorkflowError,type Tx} from './shared.js';
import {verifyWorkbenchSuggestions,WORKBENCH_DRAFT_PROMPT} from './workbench-model.js';
import {assertAiAccess} from '../../billing/access.js';
import { flashModel } from '../../ai/models.js';

const reference=z.object({id,kind:z.enum(['note','document']),hash:z.string().length(64)}).strict();
const input=z.object({patientId:id,patientIdentityHash:z.string().length(64),sources:z.array(reference).min(1).max(5).refine(s=>new Set(s.map(r=>r.id)).size===s.length),confirmed:z.literal(true)}).strict();
async function current(tx:Tx,actor:Actor,body:z.infer<typeof input>){
  await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
  const sources:CareSource[]=[];
  for(const ref of body.sources){const source=await careSource(tx,actor,body.patientId,ref);if(source.hash!==ref.hash)throw new WorkflowError(409,'A selected source changed. Reopen it before using suggestions.');sources.push(source);}
  if(sources.reduce((n,s)=>n+s.content.length,0)>60000)throw new WorkflowError(413,'Selected records exceed 60,000 characters. Nothing was truncated or sent.');
  await requireConsent(tx,body.patientId);return sources;
}
export async function workbenchDraftAction(actor:Actor,action:string,raw:unknown){
  if(!['generate','verify'].includes(action))throw new WorkflowError(400,'Unknown draft action.');
  if(!config.AI_WORKBENCH_DRAFTS_ENABLED)throw new WorkflowError(503,'Assisted chart review is disabled pending clinic validation.');
  const body=parse(input,raw);
  if(action==='verify')return practiceTransaction(actor,async tx=>{await current(tx,actor,body);return {current:true};});
  await refuseLegacyEgress(actor, 'legacy gateway');
  const key=gatewayApiKey();if(!key)throw new WorkflowError(503,'AI service is not configured.');
  // Before the disclosure below: an account that may not spend sends nothing.
  await assertAiAccess(actor.userId);
  const sources=await practiceTransaction(actor,async tx=>{const selected=await current(tx,actor,body);
    await tx.query('SELECT public.log_phi_disclosure($1,$2,$3,$4)',[actor.userId,body.patientId,'ai:workbench-draft',JSON.stringify({provider:`${flashModel()} via ${new URL(gatewayUrl()).host}`,source_ids:selected.map(s=>s.id)})]);return selected;});
  let output:unknown;
  try {
    const response=await chatFetch(gatewayUrl(),{method:'POST',signal:AbortSignal.timeout(60000),headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify({...chatModel(flashModel()),max_tokens:7000,messages:[{role:'system',content:WORKBENCH_DRAFT_PROMPT},{role:'user',content:JSON.stringify({sources:sources.map(s=>({id:s.id,kind:s.kind,content:s.content}))})}]})});
    if(!response.ok)throw new Error('provider');
    const wire=await response.text();if(wire.length>120000)throw new Error('size');
    const data=JSON.parse(wire) as {choices?:Array<{message?:{content?:string}}>};output=JSON.parse((data.choices?.[0]?.message?.content??'').replace(/^```(?:json)?\s*|\s*```$/g,''));
  }catch{throw new WorkflowError(502,'Suggestions could not be verified. No chart changes were made.');}
  const proposals=verifyWorkbenchSuggestions(output,sources);
  await practiceTransaction(actor,tx=>current(tx,actor,body));return {proposals};
}
