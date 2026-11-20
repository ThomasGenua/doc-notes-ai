import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useEffect,useState} from 'react';
import {useGuidanceRegister} from '@/hooks/useGuidanceRegister';
import {clinicTodayDate} from '@/lib/followUpDates';
import {clinicDayRange,clinicToday} from '@/lib/clinicTime';
import {guidelinePairs,reviewedPair} from '@/lib/guidelineComparisons';

export function CanadianGuidelineComparison(){
  const ui=useUiTranslation();
  const [open,setOpen]=useState(false),[id,setId]=useState(guidelinePairs[0].id);
  const [readings,setReadings]=useState<Record<string,Record<string,string>>>({});
  const [assessment,setAssessment]=useState<Record<string,string>>({});
  const pair=guidelinePairs.find(p=>p.id===id)!,register=useGuidanceRegister(open);
  const entries=readings[id]??{},both=pair.sources.every(s=>entries[s.url]?.trim());
  const [verified,setVerified]=useState<{id:string;day:string;expires:string;register:typeof register}|null>(null);
  const day=clinicTodayDate();
  useEffect(()=>{
    if(!open||!verified)return;
    const check=()=>{if(clinicTodayDate()!==verified.day)setVerified(null);};
    const timer=window.setTimeout(check,Math.max(0,clinicDayRange(clinicToday()).end.getTime()-Date.now()+1));
    window.addEventListener('focus',check);document.addEventListener('visibilitychange',check);
    return ()=>{window.clearTimeout(timer);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check);};
  },[open,verified]);
  useEffect(()=>{
    let active=true;
    if(open && register)void reviewedPair(pair,day,register.releases).then(r=>{
      if(active)setVerified(r?{id:pair.id,day,expires:r.expiresOn,register}:null);
    });
    return ()=>{active=false;};
  },[day,open,pair,register]);
  const approved=Boolean(open && register && verified?.register===register && verified.id===id && verified.day===day && Date.now()<register.deadline);
  return <details className="space-y-3 rounded border p-3" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">{ui("Compare Canadian guidelines")}</summary>
    <label className="block">{ui("Clinical question")}<select className="block max-w-full rounded border bg-background p-2" value={id} onChange={e=>{setVerified(null);setId(e.target.value);}}>
      {guidelinePairs.map(p=><option key={p.id} value={p.id}>{ui(p.question)}</option>)}</select></label>
    <p className="text-sm">{ui(pair.distinction)} {ui('Sources checked {date}; this is not a live guideline search.',{date:pair.checked})}</p>
    <div className="grid gap-3 md:grid-cols-2">{pair.sources.map(s=><article key={s.url} className="space-y-1 rounded border p-3 text-sm">
      <h4 className="font-semibold">{s.issuer} · {s.jurisdiction}</h4>
      <a href={s.url} className="underline" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{s.title}</a>
      <p>{s.version ? <span lang="en" translate="no">{s.version}</span> : ui('Publication or revision date not identified on the source page.')}</p>
      <p><strong>{ui("Population and scope:")}</strong> <span lang="en" translate="no">{s.scope}</span></p><p><strong>{ui("Outside this comparison:")}</strong> <span lang="en" translate="no">{s.boundary}</span></p>
      {approved && <p><strong>{ui("Source position:")}</strong> <span lang="en" translate="no">{s.position}</span></p>}
      <label className="block">{ui('My reading of {issuer} · {jurisdiction}',{issuer:s.issuer,jurisdiction:s.jurisdiction})}
        <textarea className="block w-full rounded border bg-background p-2" maxLength={600} value={entries[s.url]??''}
          placeholder={ui("Optional: after reading the original, note the population, position or exclusion. No patient details.")}
          onChange={e=>{const value=e.target.value;setReadings(old=>({...old,[id]:{...old[id],[s.url]:value}}));setAssessment(old=>({...old,[id]:''}));}}/>
      </label>
    </article>)}</div>
    {approved ? <p role="status"><strong>{ui("Where they agree or differ:")}</strong> <span lang="en" translate="no">{pair.conclusion}</span> {ui('Clinical review expires {date}.',{date:verified!.expires})}</p> :
      <p role="status">{ui("Read both originals. No current clinic sign-off is available for the recommendation comparison; no combined recommendation is shown.")}</p>}
    <label className="block">{ui("My assessment after reading both originals")}<select className="block max-w-full rounded border bg-background p-2" disabled={!both} value={assessment[id]??''}
      onChange={e=>setAssessment({...assessment,[id]:e.target.value})}><option value="">{ui("Choose after recording both readings")}</option>
      <option value="Agree for the overlapping population">{ui('Agree for the overlapping population')}</option><option value="Differ for the overlapping population">{ui('Differ for the overlapping population')}</option>
      <option value="Different populations or questions — not directly comparable">{ui('Different populations or questions — not directly comparable')}</option><option value="Unclear from these sources">{ui('Unclear from these sources')}</option></select></label>
    <p className="text-sm text-muted-foreground">{ui("Your side-by-side readings stay in this view only. They do not change the chart, the clinic’s reviewed guidance or either original.")}</p>
  </details>;
}
