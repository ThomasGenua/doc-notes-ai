import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import type { PdfTemplate } from '@/lib/pdfForms';
import { PdfPagePreview } from './PdfPagePreview';
import type { WorkQuestion } from './PracticeWorkPanel';
import { unsavedWork } from '@/lib/unsavedWork';
type Kind='specialty'|'emr'|'pdf';
// A literal map so the translation check can hold each kind against the catalog.
const kindLabels:Record<Kind,string>={specialty:'specialty',emr:'emr',pdf:'pdf'};
interface Config {id:string;kind:Kind;name:string;version:number;content:Record<string,unknown>}
const input='block w-full border rounded bg-background p-2';
const emrFields=['province','documentationUrl','sandboxReference','privacyApprovalReference','patientMatchingReference','receiptTestingReference'] as const;
const emrLabels={province:'Clinic province',documentationUrl:'Approved API documentation URL',sandboxReference:'Approved sandbox evidence',privacyApprovalReference:'Privacy and hosting approval evidence',patientMatchingReference:'Patient matching test evidence',receiptTestingReference:'Writeback and receipt test evidence'};
export function PracticeConfigPanel({templates}:{templates:PdfTemplate[]}) {
  const ui=useUiTranslation(),client=useWorkflowClient('practice-config'),[items,setItems]=useState<Config[]>([]),[editing,setEditing]=useState<Config|null>(null),[kind,setKind]=useState<Kind>('specialty'),[cursor,setCursor]=useState<string|null>(null);
  const [starters,setStarters]=useState<Array<{key:string;name:string;specialty:string;instructions:string;questions:WorkQuestion[];staffPreparation:string;followupInstructions:string;limitation:string}>>([]),[readiness,setReadiness]=useState<Array<{id:string;name:string;revision:string;review_by:string;clinic_attested:boolean;status:string}>>([]);
  async function load(next?:string){const data=await client.run<{items:Config[];nextCursor:string|null}>('practice-config/list',next?{cursor:next}:{});if(data){setItems(next?[...items,...data.items]:data.items);setCursor(data.nextCursor);}}
  return <details className="space-y-3 rounded border p-3"><summary>{ui('Clinic workflow configuration')}</summary>
    <p>{ui('No patient details in reusable configurations. Validation is a clinician attestation, not automatic certification.')}</p>
    <Button disabled={client.busy} variant="outline" onClick={()=>void load()}>{ui('Load configurations')}</Button>
    <section className="space-y-2"><Button variant="outline" disabled={client.busy} onClick={async()=>{const result=await client.run<{items:typeof starters}>('practice-config/starters',{});if(result)setStarters(result.items);}}>{ui('Browse unvalidated specialty starters')}</Button>
      {starters.map(s=><article key={s.key}><h4 lang="en">{s.name}</h4><p lang="en">{s.limitation}</p><Button variant="outline" onClick={()=>void unsavedWork.request(()=>{setKind('specialty');setEditing({id:crypto.randomUUID(),name:s.name,version:0,kind:'specialty',content:{...s,status:'draft',sourceUrl:'',revision:'Clinic adaptation of starter v1',reviewBy:'',clinicianAttested:false}});})}>{ui('Adapt as a new draft')}</Button></article>)}
      <Button variant="outline" disabled={client.busy} onClick={async()=>{const result=await client.run<{items:typeof readiness}>('practice-config/form-readiness',{});if(result)setReadiness(result.items);}}>{ui('Check form qualification readiness')}</Button>
      {readiness.map(r=><p key={r.id}>{r.name} · {ui(r.clinic_attested?'Current clinic attestation recorded':'Clinic qualification incomplete, expired or retired')} · {r.revision} · {r.review_by}</p>)}
      <p>{ui('Clinic attestation is not government approval. Official source links are not qualified templates.')}</p>
    </section>
    <ul>{items.map(item=><li key={item.id}><Button variant="outline" onClick={()=>void unsavedWork.request(()=>{setKind(item.kind);setEditing(item);})}>{item.name} · v{item.version} · {ui(kindLabels[item.kind])}</Button></li>)}</ul>
    {cursor&&<Button disabled={client.busy} variant="outline" onClick={()=>void load(cursor)}>{ui('Next page')}</Button>}
    <div className="flex gap-2 flex-wrap">{(['specialty','emr','pdf'] as Kind[]).map(k=><Button key={k} variant="outline" onClick={()=>void unsavedWork.request(()=>{setKind(k);setEditing(null);})}>{ui(k==='specialty'?'New specialty pack':k==='emr'?'EMR readiness record':'Qualify a mapped PDF')}</Button>)}</div>
    <ConfigEditor key={`${kind}:${editing?.id??'new'}:${editing?.version??0}`} kind={kind} initial={editing} templates={templates} onSaved={async()=>{setEditing(null);await load();}}/>
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </details>;
}
function ConfigEditor({kind,initial,templates,onSaved}:{kind:Kind;initial:Config|null;templates:PdfTemplate[];onSaved:()=>Promise<void>}) {
  const ui=useUiTranslation(),client=useWorkflowClient(`config:${kind}:${initial?.id??'new'}`),[name,setName]=useState(initial?.name??''),[confirmed,setConfirmed]=useState(false);
  const [values,setValues]=useState<Record<string,unknown>>(initial?.content??{}),[lines,setLines]=useState((initial?.content.questions as WorkQuestion[]|undefined)?.map(q=>q.label).join('\n')??'');
  const [samples,setSamples]=useState<Record<string,string>>((initial?.content.sampleAnswers as Record<string,string>)??{}),[preview,setPreview]=useState<{pdfBase64:string;bindingHash:string;inspection:{pageCount:number;pages:unknown[]}}|null>(null),[page,setPage]=useState(1),[seen,setSeen]=useState<number[]>([]);
  const retry=useRef({signature:'',id:'',mutationId:''}),dirty=useRef(false);
  function change(key:string,value:unknown){setValues({...values,[key]:value});dirty.current=true;setConfirmed(false);setPreview(null);setSeen([]);}
  const value=(key:string)=>Array.isArray(values[key])?(values[key] as string[]).join('\n'):String(values[key]??'');
  const template=templates.find(t=>t.id===values.templateId);
  async function save(){
    if(!confirmed){client.setError('Confirm the exact configuration before saving.');return false;}
    const content=kind==='specialty'?{status:value('status')||'draft',specialty:value('specialty'),instructions:value('instructions'),questions:lines.split('\n').map(v=>v.trim()).filter(Boolean).map((label,i)=>({key:`q${i+1}`,label})),sourceUrl:value('sourceUrl'),revision:value('revision'),reviewBy:value('reviewBy'),clinicianAttested:confirmed&&values.status==='validated',staffPreparation:value('staffPreparation'),followupInstructions:value('followupInstructions')}
      :kind==='emr'?{vendor:value('vendor')||'unknown',...Object.fromEntries(emrFields.map(key=>[key,value(key)]))}
      :{templateId:value('templateId'),sourceUrl:value('sourceUrl'),revision:value('revision'),sampleAnswers:samples,bindingHash:preview?.bindingHash??'',visualChecked:confirmed,blankAndPermissionChecked:confirmed,syntheticOnly:confirmed,reviewBy:value('reviewBy'),status:value('status')||'active',clinicApprovalReference:value('clinicApprovalReference')};
    if(kind==='specialty')Object.assign(content,{
      noteSections:value('noteSections').split('\n').map(v=>v.trim()).filter(Boolean),
      letterChecklist:value('letterChecklist').split('\n').map(v=>v.trim()).filter(Boolean),
      formTemplateIds:Array.isArray(values.formTemplateIds)?values.formTemplateIds:[],
      clinicApprovalReference:value('clinicApprovalReference'),
    });
    const body={kind,name,content,version:initial?.version??0,confirmed};const signature=JSON.stringify(body);
    if(signature!==retry.current.signature)retry.current={signature,id:initial?.id??crypto.randomUUID(),mutationId:crypto.randomUUID()};
    if(!await client.run('practice-config/save',{...body,id:retry.current.id,mutationId:retry.current.mutationId}))return false;
    dirty.current=false;setConfirmed(false);setName('');setValues({});setLines('');setSamples({});setPreview(null);setSeen([]);await onSaved();return true;
  }
  useUnsavedWork(`practice-config:${kind}`,{dirty:()=>dirty.current,save,discard:async()=>{dirty.current=false;},abandon:()=>{dirty.current=false;client.invalidate();}});
  return <fieldset className="space-y-3 rounded border p-3" disabled={client.busy}>
    <legend>{ui(kind==='specialty'?'Specialty workflow pack':kind==='emr'?'EMR readiness record':'Qualify a mapped PDF')}</legend>
    <label>{ui('Name')}<input className={input} maxLength={180} value={name} onChange={e=>{setName(e.target.value);dirty.current=true;setConfirmed(false);}}/></label>
    {kind==='emr'?<>
      <p role="status">{ui('Live EMR filing remains disabled. Evidence recorded here does not activate a connector.')}</p>
      <label>{ui('EMR vendor')}<select className={input} value={value('vendor')||'unknown'} onChange={e=>change('vendor',e.target.value)}>{['unknown','oscar-pro','ps-suite','accuro','med-access'].map(v=><option key={v} value={v}>{v}</option>)}</select></label>
      {emrFields.map(key=><label className="block" key={key}>{ui(emrLabels[key])}<input className={input} maxLength={key==='documentationUrl'?1000:180} value={value(key)} onChange={e=>change(key,e.target.value)}/></label>)}
      <p>{ui('Record evidence references, never credentials or patient data. Missing vendor approval remains a blocker.')}</p>
    </>:<>
      <label>{ui('Source URL (HTTPS)')}<input className={input} type="url" maxLength={1000} value={value('sourceUrl')} onChange={e=>change('sourceUrl',e.target.value)}/></label>
      <label>{ui('Source revision')}<input className={input} maxLength={180} value={value('revision')} onChange={e=>change('revision',e.target.value)}/></label>
      {kind==='specialty'?<>
        <section className="space-y-2 rounded border p-3" aria-label={ui('Encounter pack contents')}>
          <p>{ui('Encounter pack — English preparation scaffolds, not a treatment protocol. No patient information in these reusable fields.')}</p>
          <label>{ui('Note section headings — one per line')}<textarea className={input} maxLength={2160} value={value('noteSections')} onChange={e=>change('noteSections',e.target.value)}/></label>
          <label>{ui('Letter preparation checklist — one per line')}<textarea className={input} maxLength={2160} value={value('letterChecklist')} onChange={e=>change('letterChecklist',e.target.value)}/></label>
          <label>{ui('Clinic approval evidence reference')}<input className={input} maxLength={180} value={value('clinicApprovalReference')} onChange={e=>change('clinicApprovalReference',e.target.value)}/></label>
          <p>{ui('Linked forms must have current clinic qualification before this pack can be validated. Form review/export stays separate.')}</p>
          {templates.map(t=><label className="block" key={t.id}><input type="checkbox" checked={Array.isArray(values.formTemplateIds)&&values.formTemplateIds.includes(t.id)} onChange={e=>{const ids=Array.isArray(values.formTemplateIds)?values.formTemplateIds as string[]:[];change('formTemplateIds',e.target.checked?[...ids,t.id]:ids.filter(id=>id!==t.id));}}/> {t.name}</label>)}
        </section>
        <div className="space-y-2"><label>{ui('Staff preparation instructions')}<textarea className={input} maxLength={3000} value={value('staffPreparation')} onChange={e=>change('staffPreparation',e.target.value)}/></label><label>{ui('Clinician follow-up instructions')}<textarea className={input} maxLength={3000} value={value('followupInstructions')} onChange={e=>change('followupInstructions',e.target.value)}/></label><p>{ui('Reusable workflow guidance only. Assignment still requires explicit patient questions and a clinician-selected date.')}</p></div>
        <label>{ui('Specialty')}<input className={input} maxLength={180} value={value('specialty')} onChange={e=>change('specialty',e.target.value)}/></label>
        <label>{ui('Exact shared instructions')}<textarea className={input} maxLength={6000} value={value('instructions')} onChange={e=>change('instructions',e.target.value)}/></label>
        <label>{ui('Questions — one per line')}<textarea className={input} maxLength={5400} value={lines} onChange={e=>{setLines(e.target.value);change('status','draft');}}/></label>
        <label>{ui('Review by')}<input className={input} type="date" value={value('reviewBy')} onChange={e=>change('reviewBy',e.target.value)}/></label>
        <label>{ui('Validation status')}<select className={input} value={value('status')||'draft'} onChange={e=>change('status',e.target.value)}>{['draft','validated','retired'].map(s=><option key={s} value={s}>{ui(s)}</option>)}</select></label>
        <p>{ui('Draft and retired packs cannot be assigned. Validation requires a clinician to verify the questions, source revision and review date.')}</p>
      </>:<>
        <div className="space-y-2"><label>{ui('Clinic approval evidence reference')}<input className={input} maxLength={180} value={value('clinicApprovalReference')} onChange={e=>change('clinicApprovalReference',e.target.value)}/></label><label>{ui('Qualification review by')}<input type="date" className={input} value={value('reviewBy')} onChange={e=>change('reviewBy',e.target.value)}/></label><label>{ui('Qualification status')}<select className={input} value={value('status')||'active'} onChange={e=>change('status',e.target.value)}><option value="active">{ui('Active')}</option><option value="retired">{ui('Retired')}</option></select></label></div>
        <p>{ui('Use synthetic answers only. Inspect every page for clipping, missing glyphs and incorrect field placement. Unsupported PDFs are never flattened or altered to bypass checks.')}</p>
        <label>{ui('Reviewed mapped template')}<select className={input} value={value('templateId')} onChange={e=>{change('templateId',e.target.value);setSamples({});}}><option value="">{ui('Choose a template')}</option>{templates.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        {template?.fields.map(f=><label className="block" key={f.name}><span translate="no">{f.label}</span><input className={input} maxLength={3000} value={samples[f.name]??''} placeholder={f.type==='checkbox'?ui('true / false'):f.options?.join(' / ')} onChange={e=>{setSamples({...samples,[f.name]:e.target.value});setPreview(null);setSeen([]);dirty.current=true;setConfirmed(false);}}/></label>)}
        <Button variant="outline" disabled={!template} onClick={async()=>{const data=await client.run<NonNullable<typeof preview>>('practice-config/pdf-preview',{templateId:template?.id,sampleAnswers:samples,syntheticOnly:true});if(data){setPreview(data);setPage(1);setSeen([]);setConfirmed(false);}}}>{ui('Preview synthetic qualification copy')}</Button>
        {preview&&<><label>{ui('Preview page')}<input type="number" min={1} max={preview.inspection.pages.length} value={page} onChange={e=>{setPage(Math.min(preview.inspection.pages.length,Math.max(1,Number(e.target.value)||1)));setConfirmed(false);}}/></label><PdfPagePreview base64={preview.pdfBase64} page={page} onReady={ready=>{if(ready)setSeen(previous=>previous.includes(page)?previous:[...previous,page]);}}/></>}
      </>}
    </>}
    <label className="block"><input type="checkbox" checked={confirmed} disabled={kind==='pdf'&&(!preview||seen.length!==preview.inspection.pages.length)} onChange={e=>setConfirmed(e.target.checked)}/> {ui(kind==='pdf'?'I checked every rendered page, the blank form, source revision and usage permission. All qualification answers are synthetic.':'I reviewed this configuration and its evidence. Any clinical validation is my explicit attestation.')}</label>
    <Button disabled={!confirmed||!name.trim()} onClick={()=>void save()}>{ui('Save configuration')}</Button>
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </fieldset>;
}
