import {z} from 'zod';
import type {Actor} from '../../db.js';
import {chart,digest,WorkflowError,type Tx} from './shared.js';

export const medicationUse=z.object({sourceHash:z.string().length(64),items:z.array(z.object({key:z.string().regex(/^(chart|rx):[a-z0-9-]+$/),label:z.string().min(1).max(1600)}).strict()).min(1).max(12)}).strict();
export const useStatuses=['as-listed','different','not-taking','unsure'] as const;
export async function medicationSnapshot(tx:Tx,actor:Actor,patientId:string){
  const patient=await chart(tx,actor,patientId);
  const chartItems=(patient.current_medications??[]).map((label:string,index:number)=>({key:`chart:${digest({index,label}).slice(0,32)}`,label}));
  const prescriptions=(await tx.query<{id:string;medication_name:string;dosage:string|null;frequency:string|null}>("SELECT id,medication_name,dosage,frequency FROM public.prescriptions WHERE patient_id=$1 AND physician_id=$2 AND status='active' ORDER BY id LIMIT 101 FOR SHARE",[patientId,actor.userId])).rows;
  if(chartItems.length>100||prescriptions.length>100)throw new WorkflowError(409,'The recorded list is too large for this check-in. Reconcile it before preparing a medication-use assignment.');
  const items=[...chartItems,...prescriptions.map(r=>({key:`rx:${r.id}`,label:[r.medication_name,r.dosage,r.frequency].filter(Boolean).join(' · ')}))];
  if(items.some(i=>i.label.length>1600))throw new WorkflowError(409,'A recorded medication entry is too long for this check-in. Review it first.');
  return {items,sourceHash:digest(items)};
}
export function medicationQuestions(items:z.infer<typeof medicationUse>['items']){
  return [...items.flatMap(i=>[{key:`${i.key}:status`,label:`Reported use: ${i.label}`.slice(0,180)},{key:`${i.key}:details`,label:`Actual dose, frequency, barriers or uncertainty: ${i.label}`.slice(0,180)}]),{key:'medication:additional',label:'Other medicines, non-prescription products, supplements or questions (or none / not known)'}];
}
export function validateMedicationAssignment(saved:z.infer<typeof medicationUse>,current:Awaited<ReturnType<typeof medicationSnapshot>>,questions:{key:string;label:string}[]){
  if(saved.sourceHash!==current.sourceHash||new Set(saved.items.map(i=>i.key)).size!==saved.items.length||saved.items.some(i=>!current.items.some(c=>c.key===i.key&&c.label===i.label)))throw new WorkflowError(409,'The recorded medication list changed or does not match this assignment. Reload and review it.');
  if(digest(questions)!==digest(medicationQuestions(saved.items)))throw new WorkflowError(400,'Use the exact medication-use questions for the selected snapshot.');
}
export function validateMedicationAnswers(saved:z.infer<typeof medicationUse>,answers:Record<string,string>){
  for(const item of saved.items)if(!(useStatuses as readonly string[]).includes(answers[`${item.key}:status`]??''))throw new WorkflowError(400,'Choose a recorded-use status for every medication; uncertainty is a valid answer.');
}
