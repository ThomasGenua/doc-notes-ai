import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {clinicTodayDate} from '@/lib/followUpDates';
import {calculateConsultation,consultationEquations,emptyConsultInputs,type Calculation,type ConsultEquation,type ConsultInputs} from '@/lib/consultationCalculators';
const input='block w-full rounded border bg-background p-2';
type Props={onInsert:((text:string)=>void)|null;note:string;standalone?:boolean;initialKind?:ConsultEquation};
export function ConsultationCalculators({onInsert,note,standalone=false,initialKind='bmi'}:Props){
  const ui=useUiTranslation();
  const [kind,setKind]=useState<ConsultEquation>(initialKind),[v,setV]=useState(emptyConsultInputs);
  const [result,setResult]=useState<Calculation|null>(null),[reviewed,setReviewed]=useState(false),[invalid,setInvalid]=useState(false);
  const spec=consultationEquations[kind];
  function reset(){setResult(null);setReviewed(false);setInvalid(false);}
  function change(patch:Partial<ConsultInputs>){setV(previous=>({...previous,...patch}));reset();}
  function field(name:'height'|'weight'|'creatinine'|'age',label:string){return <label>{label}<input className={input} inputMode="decimal" autoComplete="off" maxLength={10} value={v[name]} onChange={e=>change({[name]:e.target.value})}/></label>;}
  const inserted=!!result&&note.includes(result.note);
  const Container=standalone?'section':'details';
  return <Container className="space-y-3 rounded border p-3">
    {!standalone&&<><summary className="cursor-pointer font-semibold">{ui("Consultation calculators")}</summary>
      <label className="block">{ui("Calculator")}<select className={input} value={kind} onChange={e=>{setKind(e.target.value as ConsultEquation);setV(emptyConsultInputs());reset();}}>
        {(Object.keys(consultationEquations) as ConsultEquation[]).map(key=><option key={key} value={key}>{ui(consultationEquations[key].label)}</option>)}</select></label></>}
    <p className="text-sm">{ui(spec.caution)} <a className="underline" href={spec.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{ui(spec.source)}</a></p>
    <div className="grid gap-2 sm:grid-cols-2">
      {kind==='egfr'?<>
        {field('age',ui('Age (years)'))}
        <label>{ui("Sex used by this equation")}<select className={input} value={v.sex} onChange={e=>change({sex:e.target.value as ConsultInputs['sex']})}>
          <option value="">{ui("Choose explicitly")}</option><option value="female">{ui("Female")}</option><option value="male">{ui("Male")}</option></select></label>
        <label>{ui("Creatinine unit")}<select className={input} value={v.crUnit} onChange={e=>change({crUnit:e.target.value as ConsultInputs['crUnit'],creatinine:''})}><option value="µmol/L">{ui('µmol/L')}</option><option value="mg/dL">{ui('mg/dL')}</option></select></label>
        {field('creatinine',ui('Serum creatinine ({unit})',{unit:v.crUnit}))}
        <label className="sm:col-span-2"><input type="checkbox" checked={v.stable} onChange={e=>change({stable:e.target.checked})}/> {ui("I checked that this adult equation and stable-creatinine assumption apply.")}</label>
      </>:<>
        <label>{ui("Measurement units")}<select className={input} value={v.system} onChange={e=>change({system:e.target.value as ConsultInputs['system'],height:'',weight:''})}><option value="metric">{ui("cm and kg")}</option><option value="imperial">{ui("in and lb")}</option></select></label>
        {field('height',ui(v.system==='metric'?'Height (cm)':'Height (in)'))}{field('weight',ui(v.system==='metric'?'Weight (kg)':'Weight (lb)'))}
      </>}
      <label>{ui("Date of measurements")}<input type="date" className={input} max={clinicTodayDate()} value={v.date} onChange={e=>change({date:e.target.value})}/></label>
    </div>
    <Button type="button" variant="outline" onClick={()=>{
      const computed=calculateConsultation(kind,v,clinicTodayDate());setResult(computed);setReviewed(false);
      setInvalid(!computed);
    }}>{ui("Calculate")}</Button>
    {invalid&&<p role="alert">{ui(kind==='egfr'?'Check every field, measurement date and applicability. Supported entry bounds: age 18–120; creatinine greater than zero and at most 40 mg/dL (3536 µmol/L).':'Check the measurement date and units. Supported adult entries: height 50–275 cm and weight 10–650 kg, or equivalent.')}</p>}
    {result&&<div className="space-y-2 rounded bg-muted p-3"><p role="status"><strong>{result.value}</strong></p>
      <p>{ui(standalone?'Calculation:':'Note preview:')} <span lang="en" translate="no">{result.note}</span></p>{!standalone&&<><label className="block"><input type="checkbox" checked={reviewed} disabled={inserted} onChange={e=>setReviewed(e.target.checked)}/> {ui("I reviewed the inputs, units and result.")}</label>
      <Button type="button" variant="outline" disabled={!onInsert||!reviewed||inserted} onClick={()=>{
        if(onInsert&&reviewed&&!inserted&&calculateConsultation(kind,v,clinicTodayDate())?.note===result.note)onInsert(result.note);
      }}>{ui(inserted?'Already in draft':'Insert result into editable draft')}</Button>
      {!onInsert&&<p>{ui("Calculation is available now. Insertion needs a writable, unlocked draft outside active recording. For problem-based drafts, insert from the unsigned note editor.")}</p>}</>}
    </div>}
    <p className="text-xs text-muted-foreground">{ui("Nothing is read from the chart, sent to an external service, or added to the note automatically.")}</p>
  </Container>;
}
