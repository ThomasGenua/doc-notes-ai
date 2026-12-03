import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {buildMsaAck,parseHL7} from '../../interop/hl7.js';
import {fileablePanel} from '../../interop/fileable-panel.js';
import {auditSystem,digest,id,parse,WorkflowError,writing} from './shared.js';

const base=z.object({id}).strict();
const lookup=base.extend({identifier:z.string().trim().min(4).max(48)});
const file=lookup.extend({patientId:id,confirmation:z.string().regex(/^[a-f0-9]{64}$/),confirmed:z.literal(true)});
const refuse=(msg:string):never=>{throw new WorkflowError(409,msg);};
const norm=(s:string)=>s.trim().toLowerCase();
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
    if(action==='read'){
      await auditSystem(tx,actor.userId,'document_intakes','held_lab_source_viewed',request.id,{});
      return {state:row.state,canFile,original:row.raw_message,name:report.pid.patientName,dob:report.pid.dateOfBirth,
        reference:row.control_id,status:report.obr.resultStatus,observations:report.obx.map(o=>({name:o.testName,value:o.value,unit:o.unit,range:o.referenceRange,flag:o.abnormalFlag,date:o.resultDate||report.obr.resultDate}))};
    }
    if(!('identifier' in request))throw new WorkflowError(400,'Missing verified identifier.');
    const identifier=String(request.identifier).trim(),uuid=id.safeParse(identifier).success,card=identifier.replace(/[- ]/g,'').toUpperCase();
    if(!uuid&&!/^[A-Z0-9]{6,24}$/.test(card))throw new WorkflowError(400,'Enter the full verified chart ID or health card.');
    const {rows}=await tx.query(`SELECT id,first_name,last_name,date_of_birth::text,health_card_number FROM public.patients
      WHERE physician_id=$1 AND archived_at IS NULL AND ${uuid?'id=$2::uuid':"upper(regexp_replace(coalesce(health_card_number,''),'[^A-Za-z0-9]','','g'))=$2"} LIMIT 2 FOR SHARE`,[actor.userId,uuid?identifier:card]);
    if(rows.length!==1) return refuse('No single active chart matches that identifier. Keep the report held.');
    const patient=rows[0]!;
    if(!report.pid.familyName||!report.pid.dateOfBirth||norm(report.pid.familyName)!==norm(patient.last_name)||report.pid.dateOfBirth!==patient.date_of_birth||
      (report.pid.givenName&&norm(report.pid.givenName)!==norm(patient.first_name))||
      (report.pid.authority==='GPTDOC'&&report.pid.patientId.toLowerCase()!==patient.id)||
      (report.pid.identifierType==='HC'&&report.pid.healthNumber.replace(/[^A-Za-z0-9]/g,'').toUpperCase()!==String(patient.health_card_number??'').replace(/[^A-Za-z0-9]/g,'').toUpperCase()))
      return refuse('The source and chart demographics disagree. Reconcile with the sender before filing.');
    const confirmation=digest([actor.userId,request.id,row.raw_hash,patient]);
    if(action==='identify'){
      await auditSystem(tx,actor.userId,'document_intakes','held_lab_destination_verified',request.id,{patient_id:patient.id});
      return {id:patient.id,name:patient.first_name+' '+patient.last_name,dob:patient.date_of_birth,confirmation};
    }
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
