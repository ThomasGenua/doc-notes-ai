import {useEffect,useState} from 'react';
import {useGuidanceRegister} from '@/hooks/useGuidanceRegister';
import {clinicTodayDate} from '@/lib/followUpDates';
import {clinicDayRange,clinicToday} from '@/lib/clinicTime';
import {guidelinePairs,reviewedPair} from '@/lib/guidelineComparisons';

export function CanadianGuidelineComparison(){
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
    <summary className="cursor-pointer font-semibold">Compare Canadian guidelines</summary>
    <label className="block">Clinical question<select className="block max-w-full rounded border bg-background p-2" value={id} onChange={e=>{setVerified(null);setId(e.target.value);}}>
      {guidelinePairs.map(p=><option key={p.id} value={p.id}>{p.question}</option>)}</select></label>
    <p className="text-sm">{pair.distinction} Sources checked {pair.checked}; this is not a live guideline search.</p>
    <div className="grid gap-3 md:grid-cols-2">{pair.sources.map(s=><article key={s.url} className="space-y-1 rounded border p-3 text-sm">
      <h4 className="font-semibold">{s.issuer} · {s.jurisdiction}</h4>
      <a href={s.url} className="underline" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{s.title}</a>
      <p>{s.version ?? 'Publication or revision date not identified on the source page.'}</p>
      <p><strong>Population and scope:</strong> {s.scope}</p><p><strong>Outside this comparison:</strong> {s.boundary}</p>
      {approved && <p><strong>Source position:</strong> {s.position}</p>}
      <label className="block">My reading of {s.issuer} · {s.jurisdiction}
        <textarea className="block w-full rounded border bg-background p-2" maxLength={600} value={entries[s.url]??''}
          placeholder="Optional: after reading the original, note the population, position or exclusion. No patient details."
          onChange={e=>{const value=e.target.value;setReadings(old=>({...old,[id]:{...old[id],[s.url]:value}}));setAssessment(old=>({...old,[id]:''}));}}/>
      </label>
    </article>)}</div>
    {approved ? <p role="status"><strong>Where they agree or differ:</strong> {pair.conclusion} Clinical review expires {verified!.expires}.</p> :
      <p role="status">Read both originals. No current clinic sign-off is available for the recommendation comparison; no combined recommendation is shown.</p>}
    <label className="block">My assessment after reading both originals<select className="block max-w-full rounded border bg-background p-2" disabled={!both} value={assessment[id]??''}
      onChange={e=>setAssessment({...assessment,[id]:e.target.value})}><option value="">Choose after recording both readings</option>
      <option>Agree for the overlapping population</option><option>Differ for the overlapping population</option>
      <option>Different populations or questions — not directly comparable</option><option>Unclear from these sources</option></select></label>
    <p className="text-sm text-muted-foreground">Your side-by-side readings stay in this view only. They do not change the chart, the clinic’s reviewed guidance or either original.</p>
  </details>;
}
