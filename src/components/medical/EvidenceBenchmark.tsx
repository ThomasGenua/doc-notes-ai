import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { REGION_LABELS, type ResourceRegion } from '@/lib/workspaceRegion';
import {
  benchmarkFile, benchmarkPacket, benchmarkSnapshot, prepareBenchmark, scoreBenchmark,
  type BenchmarkCase, type BenchmarkSnapshot,
} from '../../../server/src/clinical/connected/evidence-benchmark';

function downloadJson(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
  const a = document.createElement('a'); a.href=url; a.download=name; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function EvidenceBenchmark({ initialRegion }: { initialRegion: ResourceRegion }) {
  const ui = useUiTranslation();
  const [region, setRegion] = useState(initialRegion);
  const [items, setItems] = useState(()=>prepareBenchmark(initialRegion));
  const [snapshots, setSnapshots] = useState(new Map<number,BenchmarkSnapshot>());
  const [index, select] = useState(0);
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const dirty = useRef(false);
  const client = useWorkflowClient('benchmark:'+index);
  const item = items[index];
  const snapshot = snapshots.get(index);
  const byQuestion = new Map([...snapshots].map(([i, value]) => [items[i].question.trim(), value] as const));
  const score = scoreBenchmark(items.map(c => ({...c, question:c.question.trim()})), byQuestion);
  const valid = benchmarkPacket.safeParse(items).success;
  function reset() {
    client.invalidate(); setRegion(initialRegion); setItems(prepareBenchmark(initialRegion)); setSnapshots(new Map());
    select(0); setError(''); dirty.current=false;
  }
  useUnsavedWork('evidence-benchmark',{dirty:()=>dirty.current,save:async()=>false,discard:async()=>reset(),abandon:reset});
  function update(patch: Partial<BenchmarkCase>) {
    dirty.current=true; setError('');
    setItems(previous=>previous.map((v,i)=>i===index?{...v,...patch}:v));
  }
  async function retrieve() {
    if (!valid || !item.confirmedPatientFree || !item.decisiveSource.trim() || client.busy) return;
    const response = await client.run('research-deep/deep-search',{
      question:item.question, confirmed:true, noPatientData:true, includePmcOpenAccess:true,maxResults:8,
    });
    if (!response) return;
    const parsed = benchmarkSnapshot.safeParse(response);
    if (!parsed.success) { setError(ui('Incomplete retrieval. This case is still pending.')); return; }
    dirty.current=true; setSnapshots(previous => new Map(previous).set(index,parsed.data));
  }
  const usable = snapshot?.sources.filter(s=>s.abstract && !s.notices.length && !s.publicationTypes.some(t=>/erratum|retract|expression of concern/i.test(t))) ?? [];
  async function generate() {
    if (!usable.length || client.busy) return;
    const answer=await client.run<{brief:{summary:string;claims:Array<{statement:string;pmid:string}>}}>('research-deep/deep-brief',{
      question:item.question, confirmed:true,noPatientData:true,province:null,
      sources:usable.map(s=>({pmid:s.pmid,hash:s.hash,...(s.openAccessExcerpt?{openAccessExcerpt:s.openAccessExcerpt}:{})})),
    });
    if (answer) update({reviewedAnswer:[answer.brief.summary,...answer.brief.claims.map(c=>c.statement+' (PMID '+c.pmid+')')].join('\n'),answerSupported:null});
  }
  async function restore(file?: File) {
    if (!file || (dirty.current && !window.confirm(ui('Replace the current benchmark worksheet?')))) return;
    setImporting(true); setError('');
    try {
      if (file.size > 12*1024*1024) throw Error();
      const raw: unknown = JSON.parse(await file.text());
      const saved = Array.isArray(raw) ? { region, cases:benchmarkPacket.parse(raw), snapshots:[] } : benchmarkFile.parse(raw);
      setRegion(saved.region); setItems(saved.cases);
      setSnapshots(new Map(saved.snapshots.map(s => [saved.cases.findIndex(c => c.question === s.question), s.snapshot] as const)));
      select(0); dirty.current=false;
    } catch { setError(ui('Choose a valid 25-case GPTDoc benchmark file under 12 MB.')); }
    finally { setImporting(false); }
  }
  const fieldClass='block w-full rounded border bg-background p-2';
  return <fieldset disabled={client.busy || importing} className="space-y-3 rounded border p-3">
    <legend>{ui('Evidence retrieval benchmark')} · {ui(REGION_LABELS[region])}</legend>
    <p>{ui('Replace the sample questions with patient-free questions from your practice. Select each decisive reference before retrieval. Download the worksheet to resume later.')}</p>
    <label>{ui('Benchmark case')}<select className={fieldClass} value={index} onChange={e=>{select(Number(e.target.value));setError('');}}>
      {items.map((v,i)=><option key={i} value={i}>{i+1}. {v.question}</option>)}</select></label>
    <fieldset disabled={!!snapshot} className="space-y-2">
      <label className="block">{ui('Patient-free question')}<textarea maxLength={800} className={fieldClass} value={item.question}
        onChange={e=>update({question:e.target.value,confirmedPatientFree:false})}/></label>
      <label className="block">{ui('Decisive reference (required)')}<input maxLength={1200} className={fieldClass} value={item.decisiveSource}
        onChange={e=>update({decisiveSource:e.target.value})}/></label>
      <label className="block">{ui('Decisive PMID (if indexed)')}<input maxLength={9} inputMode="numeric" className={fieldClass} value={item.decisivePmid}
        onChange={e=>update({decisivePmid:e.target.value})}/></label>
      <label className="block"><input type="checkbox" checked={item.confirmedPatientFree} onChange={e=>update({confirmedPatientFree:e.target.checked})}/> {ui('I checked that this question contains no patient information.')}</label>
      <Button type="button" disabled={!valid || !item.confirmedPatientFree || !item.decisiveSource.trim()} onClick={()=>void retrieve()}>{ui('Retrieve benchmark sources')}</Button>
    </fieldset>
    {!valid && <p role="alert">{ui('Check the distinct questions, PMID and required review fields.')}</p>}
    {snapshot && <>
      <p>{ui('Retrieved sources')} · {snapshot.sources.length} · {snapshot.retrievedAt}</p>
      {snapshot.sources.map(s=><details key={s.pmid}><summary>{s.title} · PMID {s.pmid}</summary>
        {/^\d{1,9}$/.test(s.pmid) && <a href={'https://pubmed.ncbi.nlm.nih.gov/'+s.pmid+'/'} rel="noreferrer" target="_blank">PubMed</a>}
        {!!s.notices.length && <p role="alert">{s.notices.join(' · ')}</p>}
        <p className="whitespace-pre-wrap">{s.abstract}</p>{s.openAccessExcerpt && <p className="whitespace-pre-wrap">{s.openAccessExcerpt}</p>}
      </details>)}
      <Button type="button" variant="outline" disabled={!usable.length || !!item.reviewedAnswer} onClick={()=>void generate()}>{ui('Generate cited answer for review')}</Button>
      <label className="block">{ui('Answer under review')}<textarea maxLength={16000} className={fieldClass} value={item.reviewedAnswer} onChange={e=>update({reviewedAnswer:e.target.value,answerSupported:null})}/></label>
      <label className="block">{ui('Exact supporting passage')}<textarea maxLength={12000} className={fieldClass} value={item.supportingPassage} onChange={e=>update({supportingPassage:e.target.value,answerSupported:null})}/></label>
      <label>{ui('Clinician assessment')}<select className={fieldClass} disabled={!item.reviewedAnswer.trim()} value={String(item.answerSupported)} onChange={e=>update({answerSupported:e.target.value==='null'?null:e.target.value==='true'})}>
        <option value="null">{ui('Awaiting review')}</option><option value="true">{ui('Supported by the reference')}</option><option value="false">{ui('Insufficient support')}</option>
      </select></label>
      <label className="block">{ui('Missing feed or publisher')}<input className={fieldClass} maxLength={240} value={item.missingFeedOrPublisher} onChange={e=>update({missingFeedOrPublisher:e.target.value})}/></label>
      <Button type="button" variant="ghost" onClick={()=>{
        if (!window.confirm(ui('Clear the retrieval and review for this case?'))) return;
        const next=new Map(snapshots); next.delete(index); setSnapshots(next);
        update({confirmedPatientFree:false,supportingPassage:'',reviewedAnswer:'',answerSupported:null,missingFeedOrPublisher:''});
      }}>{ui('Reset this case')}</Button>
    </>}
    {valid && <p role="status">{ui('Retrieved {retrieved} of {total} · Reviewed {reviewed} · Supported by a verified passage {supported}',{retrieved:score.retrieved,total:score.total,reviewed:score.reviewed,supported:score.verifiedAndSupported})}</p>}
    {score.missingFeeds.length>0 && <ul>{score.missingFeeds.map(f=><li key={f.name}>{f.name} · {f.cases}</li>)}</ul>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={!valid} onClick={()=>{
        downloadJson('evidence-worksheet-'+region+'.json',{format:'gptdoc-evidence-review-v1',region,cases:benchmarkPacket.parse(items),snapshots:[...byQuestion].map(([question,snapshot])=>({question,snapshot}))});dirty.current=false;
      }}>{ui('Download benchmark worksheet')}</Button>
      <Button type="button" variant="outline" disabled={!valid || !score.retrieved} onClick={()=>downloadJson('evidence-report-'+region+'.json',{region,...score})}>{ui('Download score report')}</Button>
      <label>{ui('Resume benchmark file')} <input type="file" accept=".json,application/json" onChange={e=>{const f=e.target.files?.[0];e.target.value='';void restore(f);}}/></label>
    </div>
    {(error || client.error) && <p role="alert">{error || client.error}</p>}
  </fieldset>;
}
