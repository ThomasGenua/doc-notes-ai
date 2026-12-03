import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {buildMsaAck,parseHL7} from '../../interop/hl7.js';
import {auditSystem,digest,id,parse,WorkflowError,writing} from './shared.js';

const base=z.object({id}).strict();
const lookup=base.extend({identifier:z.string().trim().min(4).max(48)});
const file=lookup.extend({patientId:id,confirmation:z.string().regex(/^[a-f0-9]{64}$/),confirmed:z.literal(true)});
const refuse=(msg:string):never=>{throw new WorkflowError(409,msg);};
const norm=(s:string)=>s.trim().toLowerCase();
// The chart result schema cannot losslessly represent preliminary, corrected, nonnumeric
// or multi-order messages. Keep those originals held for the clinic's reconciliation process.
export function fileablePanel(raw:string) {
  const segments=raw.split(/\r\n|\r|\n/).filter(Boolean).map(s=>s.split('|'));
  const of=(tag:string)=>segments.filter(s=>s[0]===tag);
  const parsed=parseHL7(raw),observations=of('OBX');
  return !!parsed&&/^ORU\^R01(?:$|\^)/.test(parsed.msh.messageType)&&of('MSH').length===1&&of('PID').length===1&&of('OBR').length===1&&
    !of('NTE').length&&observations.length>0&&observations.length<=500&&
    (!parsed.obr.resultStatus||parsed.obr.resultStatus==='F')&&observations.every((o,i)=>o[2]==='NM'&&o[11]==='F'&&
      /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(o[5]??'')&&Number.isFinite(Number(o[5]))&&
      !!parsed.obx[i]?.testName&&!!(parsed.obx[i]?.resultDate||parsed.obr.resultDate));
}
export async function heldLabAction(actor:Actor,action:string,raw:unknown){
  const request=action==='read'?parse(base,raw):action==='identify'?parse(lookup,raw):action==='file'?parse(file,raw):null;
  if(!request)throw new WorkflowError(400,'Unknown held lab action.');
  return withActor(actor,async tx=>{
    const row=(await tx.query(`SELECT i.state,i.version,i.duplicate_of_intake_id,h.raw_message,h.raw_hash,h.control_id
      FROM public.document_intakes i JOIN public.inbound_hl7_messages h ON h.intake_id=i.id AND h.physician_id=i.physician_id
      WHERE i.id=$1 AND i.physician_id=$2 AND i.source='hl7' FOR UPDATE OF i`,[request.id,actor.userId])).rows[0];
    if(!row)throw new WorkflowError(404,'Held laboratory report not found.');
    const report=parseHL7(row.raw_message);if(!report)throw new WorkflowError(409,'Unreadable original; no chart changes.');
    const canFile=fileablePanel(row.raw_message)&&!row.duplicate_of_intake_id;
    if(action==='read')return {state:row.state,canFile,name:report.pid.patientName,dob:report.pid.dateOfBirth,
      reference:row.control_id,observations:report.obx.map(o=>({name:o.testName,value:o.value,unit:o.unit,range:o.referenceRange}))};
    if(!('identifier' in request))throw new WorkflowError(400,'Missing verified identifier.');
    const identifier=String(request.identifier).trim(),uuid=id.safeParse(identifier).success,card=identifier.replace(/[- ]/g,'').toUpperCase();
    if(!uuid&&!/^[A-Z0-9]{6,24}$/.test(card))throw new WorkflowError(400,'Enter the full verified chart ID or health card.');
    const {rows}=await tx.query(`SELECT id,first_name,last_name,date_of_birth::text,health_card_number FROM public.patients
      WHERE physician_id=$1 AND archived_at IS NULL AND ${uuid?'id=$2::uuid':"upper(regexp_replace(coalesce(health_card_number,''),'[^A-Za-z0-9]','','g'))=$2"} LIMIT 2 FOR SHARE`,[actor.userId,uuid?identifier:card]);
    if(rows.length!==1) return refuse('No single active chart matches that identifier. Keep the report held.');
    const patient=rows[0]!;
    if(!report.pid.familyName||!report.pid.dateOfBirth||norm(report.pid.familyName)!==norm(patient.last_name)||report.pid.dateOfBirth!==patient.date_of_birth||
      (report.pid.givenName&&norm(report.pid.givenName)!==norm(patient.first_name))||
      (report.pid.authority==='GPTDOC'&&id.safeParse(report.pid.patientId).success&&report.pid.patientId.toLowerCase()!==patient.id))
      return refuse('The source and chart demographics disagree. Reconcile with the sender before filing.');
    const confirmation=digest([actor.userId,request.id,row.raw_hash,patient]);
    if(action==='identify')return {id:patient.id,name:patient.first_name+' '+patient.last_name,dob:patient.date_of_birth,confirmation};
    const body=parse(file,raw);
    if(confirmation!==body.confirmation||patient.id!==body.patientId)return refuse('Chart identity changed. Verify again.');
    const existing=(await tx.query("SELECT patient_id,id FROM public.interop_messages WHERE physician_id=$1 AND kind='hl7_oru' AND control_id=$2",[actor.userId,row.control_id])).rows[0];
    if(row.state==='filed'&&existing?.id===request.id&&existing.patient_id===patient.id)return {filed:true};
    if(row.state!=='held'||!canFile||existing)return refuse('Already processed, duplicate, or unsupported report; no results were added.');
    if((await tx.query('SELECT 1 FROM public.consent_directives WHERE physician_id=$1 AND patient_id=$2 AND effective_on<=public.clinic_today() AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today())',[actor.userId,patient.id])).rowCount)
      return refuse('Resolve the active chart directive before filing.');
    await writing(tx);
    for(const o of report.obx)await tx.query(`INSERT INTO public.lab_results
      (physician_id,patient_id,patient_name,test_name,value,unit,reference_range,is_abnormal,test_date,notes,released_to_patient)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false)`,[actor.userId,patient.id,patient.first_name+' '+patient.last_name,o.testName,o.value,o.unit||null,o.referenceRange||null,
      ['H','L','HH','LL','A','AA'].includes(o.abnormalFlag.toUpperCase()),o.resultDate||report.obr.resultDate,'HL7 '+row.control_id+'; original: '+o.value+' '+o.unit+'; flag: '+o.abnormalFlag]);
    await tx.query(`INSERT INTO public.interop_messages(id,physician_id,patient_id,direction,kind,control_id,payload,ack,status)
      VALUES($1,$2,$3,'inbound','hl7_oru',$4,$5,$6,'received')`,[request.id,actor.userId,patient.id,row.control_id,row.raw_message,buildMsaAck(row.control_id,'AA','Filed after explicit chart confirmation')]);
    await tx.query("UPDATE public.document_intakes SET state='filed',version=version+1,updated_at=now() WHERE id=$1 AND physician_id=$2",[request.id,actor.userId]);
    await auditSystem(tx,actor.userId,'document_intakes','held_lab_identity_confirmed',request.id,{patient_id:patient.id,count:report.obx.length});
    return {filed:true};
  });
}
