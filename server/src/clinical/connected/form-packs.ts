import {createHash} from 'node:crypto';
import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {audit,parse,WorkflowError,writing} from './shared.js';
import {inspectPdf,type PdfField} from './pdf.js';

type PackField={name:string;label:string;kind:'factual'|'judgment';hint:string};
const identity:PackField[]=[
  {name:'patient',label:'Patient identifiers',kind:'factual',hint:'Documented name and date of birth; verify the intended patient.'},
  {name:'sources',label:'Records and encounter dates',kind:'factual',hint:'Name the records reviewed, their dates and relevant limitations.'},
];
export const FORM_PACKS=[
  {key:'work-function',version:1,title:'Work and functional abilities',description:'Clinic worksheet for a clinician-authored work or disability assessment.',fields:[...identity,
    {name:'documented_history',label:'Documented history relevant to the request',kind:'factual',hint:'Use only relevant documented facts, with dates and attribution.'},
    {name:'reported_demands',label:'Reported work or activity demands',kind:'judgment',hint:'Confirm job tasks and the source of this information.'},
    {name:'functional_assessment',label:'Clinician assessment of functional abilities',kind:'judgment',hint:'Do not infer capacity, severity or eligibility from a diagnosis.'},
    {name:'restrictions',label:'Clinician-entered restrictions or accommodations',kind:'judgment',hint:'Record the assessment and rationale, or leave unanswered.'},
    {name:'duration',label:'Duration and reassessment plan',kind:'judgment',hint:'Dates and prognosis require a clinician decision.'},
    {name:'attestation',label:'Clinician review, intended recipient and disclosure scope',kind:'judgment',hint:'Confirm consent and minimum necessary information before release.'},
  ]},
  {key:'insurance-summary',version:1,title:'Insurance information summary',description:'Clinic worksheet to prepare source-backed information for an insurer request.',fields:[...identity,
    {name:'documented_history',label:'Documented diagnoses and history relevant to the request',kind:'factual',hint:'Keep historical, suspected and patient-reported information distinct.'},
    {name:'documented_care',label:'Documented care, investigations and dates',kind:'factual',hint:'Do not describe planned or discussed care as completed.'},
    {name:'reported_impact',label:'Patient-reported impact and source',kind:'judgment',hint:'Identify the speaker; do not present reported impact as observed findings.'},
    {name:'assessment',label:'Clinician assessment and limitations',kind:'judgment',hint:'Capacity, severity, prognosis and eligibility are not AI-drafted.'},
    {name:'missing_information',label:'Information still required',kind:'judgment',hint:'State what the records cannot establish; do not guess.'},
    {name:'attestation',label:'Clinician review, recipient and consent scope',kind:'judgment',hint:'Check the insurer request and the patient authorization before release.'},
  ]},
  {key:'referral-information',version:1,title:'Referral information checklist',description:'Clinic worksheet to prepare missing information for a referral.',fields:[...identity,
    {name:'question',label:'Documented referral question',kind:'factual',hint:'Preserve the question and documented uncertainty.'},
    {name:'relevant_findings',label:'Relevant documented findings and investigations',kind:'factual',hint:'Record dates and distinguish results from outstanding tests.'},
    {name:'requested_information',label:'Recipient-requested information',kind:'judgment',hint:'Check the actual request and current recipient requirements.'},
    {name:'attachments',label:'Attachments selected for this referral',kind:'judgment',hint:'Confirm each document belongs to this patient; attach separately.'},
    {name:'next_action',label:'Next action, accountable clinician and due date',kind:'judgment',hint:'Set the follow-up explicitly; this form does not create a task.'},
    {name:'attestation',label:'Clinician review and intended recipient',kind:'judgment',hint:'Review before release; creating this form does not send a referral.'},
  ]},
] satisfies Array<{key:string;version:number;title:string;description:string;fields:PackField[]}>;

/** Clinic-authored worksheets, not replicas of government/insurer forms or care protocols. */
export async function buildFormPack(key:string,version:number) {
  const pack=FORM_PACKS.find(p=>p.key===key&&p.version===version);
  if(!pack)throw new WorkflowError(404,'This form pack version is unavailable. Reload the catalog.');
  const pdf=await PDFDocument.create();const font=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  // Stable bytes keep repeat imports idempotent. Never silently revise a released version.
  pdf.setCreationDate(new Date('2026-10-15T00:00:00Z'));pdf.setModificationDate(new Date('2026-10-15T00:00:00Z'));
  pdf.setTitle(`Clinic worksheet: ${pack.title} v${pack.version}`);pdf.setAuthor('Clinic worksheet library');
  const fields:PdfField[]=[];
  for(let pageIndex=0;pageIndex<2;pageIndex++){
    const page=pdf.addPage([612,792]);
    page.drawRectangle({x:0,y:680,width:612,height:112,color:rgb(.94,.96,.98)});
    page.drawText('CLINIC WORKSHEET / ENGLISH',{x:42,y:755,size:10,font:bold,color:rgb(.18,.32,.43)});
    page.drawText(pack.title,{x:42,y:724,size:20,font:bold,color:rgb(.08,.18,.26)});
    page.drawText('Not an official government, provincial program or insurer application.',{x:42,y:698,size:10,font});
    for(const [i,field] of pack.fields.slice(pageIndex*4,pageIndex*4+4).entries()){
      const top=650-i*142;
      page.drawText(`${pageIndex*4+i+1}. ${field.label}`,{x:42,y:top,size:10,font:bold});
      page.drawText(field.kind==='factual'?'DOCUMENTED FACT - SOURCE REVIEW REQUIRED':'CLINICIAN JUDGMENT - NEVER AI-DRAFTED',{x:42,y:top-17,size:8,font,color:rgb(.23,.35,.43)});
      page.drawText(field.hint,{x:42,y:top-31,size:8,font,color:rgb(.3,.3,.3)});
      const box={x:42,y:top-117,width:528,height:76};
      const text=pdf.getForm().createTextField(field.name);text.enableMultiline();text.addToPage(page,{...box,borderWidth:1,borderColor:rgb(.7,.75,.8)});text.setFontSize(10);
      fields.push({name:field.name,label:field.label,answerKind:field.kind,required:field.name==='patient'||field.name==='attestation',type:'text',options:[]});
    }
    page.drawText('Editable worksheet. Not a signature, certification, submission or proof of delivery.',{x:42,y:39,size:8,font});
    page.drawText(`${pack.key} | v${pack.version} | Page ${pageIndex+1} of 2`,{x:42,y:24,size:8,font});
  }
  pdf.getForm().updateFieldAppearances(font);
  const original=Buffer.from(await pdf.save());await inspectPdf(original);
  return {pack,fields,original};
}
function templateId(owner:string,key:string,version:number){const hex=createHash('sha256').update(`clinic-pack:${owner}:${key}:${version}`).digest('hex');return `${hex.slice(0,8)}-${hex.slice(8,12)}-5${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;}
export async function formPackAction(actor:Actor,action:string,raw:unknown) {
  if(action==='list'){parse(z.object({}).strict(),raw);return {items:FORM_PACKS,scope:'English clinic worksheets. Not official Canadian government, provincial or insurer forms. Verify any required official form separately.'};}
  if(!['preview','import'].includes(action))throw new WorkflowError(400,'Unknown form pack action.');
  const body=parse(z.object({key:z.string().max(80),version:z.number().int().positive(),confirmed:z.boolean().optional()}).strict(),raw);
  const {pack,fields,original}=await buildFormPack(body.key,body.version);
  if(action==='preview')return {pdfBase64:original.toString('base64'),fileName:`clinic-${pack.key}-v${pack.version}-blank.pdf`};
  if(!body.confirmed)throw new WorkflowError(400,'Review the blank clinic worksheet and confirm it is suitable before importing.');
  return withActor(actor,async tx=>{
    await writing(tx);const id=templateId(actor.userId,pack.key,pack.version),name=`Clinic worksheet: ${pack.title} · v${pack.version}`;
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`pdf-template:${actor.userId}:${id}`]);
    const existing=(await tx.query('SELECT id,name,fields FROM public.clinic_pdf_templates WHERE id=$1 AND physician_id=$2',[id,actor.userId])).rows[0];
    if(existing)return {template:existing};
    await tx.query('INSERT INTO public.clinic_pdf_templates(id,physician_id,name,original,source_hash,fields) VALUES($1,$2,$3,$4,$5,$6::jsonb)',[id,actor.userId,name,original,createHash('sha256').update(original).digest('hex'),JSON.stringify(fields)]);
    await audit(tx,actor,null,'pdf_template_pack_imported',id,{pack:pack.key,version:pack.version});
    return {template:{id,name,fields}};
  });
}
