import {hasPublicationNotice, publicationNotices} from '../../../server/src/clinical/connected/research-notices';
import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {evidenceWorksheet,type EvidenceSource as Source} from '@/lib/researchWorkbench';
import {ResearchLibrarySave} from './ResearchLibrarySave';
import {ResearchFollowup} from './ResearchFollowup';
import {StudyComparisonEditor} from './StudyComparison';
import {CitedStrength, EvidenceStrength} from './EvidenceStrength';
import {comparisonRows,comparisonValid,type Comparisons} from '@/lib/studyComparison';
interface Search {sources:Source[];total:string;queryTranslation:string;retrievedAt:string}
interface Brief {findings:Array<{pmid:string;quote:string;interpretation:string}>;questions:string[]}
interface Capabilities {synthesisEnabled:boolean;followupsEnabled?:boolean;gatewayHost:string}
const input='block w-full rounded border bg-background p-2';
export function ResearchEvidenceBrief({scope,query,approved,onSaved,canadian=true}:{canadian?:boolean;scope:string;query:string|null;approved:boolean;onSaved?:(query:string)=>void}){
  const ui=useUiTranslation(),client=useWorkflowClient(`research-evidence:${scope}:${query}`),[data,setData]=useState<Search|null>(null),[searched,setSearched]=useState(''),[selected,setSelected]=useState<string[]>([]),[brief,setBrief]=useState<Brief|null>(null),[reviewed,setReviewed]=useState<number[]>([]),[applicability,setApplicability]=useState(''),[assessment,setAssessment]=useState(''),[capabilities,setCapabilities]=useState<Capabilities|null>(null),[aiConfirmed,setAiConfirmed]=useState(false),[notice,setNotice]=useState('');
  const dirty=useRef(false);
  const [comparisons,setComparisons]=useState<Comparisons>({}),[comparisonReviewed,setComparisonReviewed]=useState('');
  const reset=()=>{dirty.current=false;setCapabilities(null);setData(null);setBrief(null);setReviewed([]);setSelected([]);setApplicability('');setAssessment('');setAiConfirmed(false);setNotice('');setComparisons({});setComparisonReviewed('');};
  useUnsavedWork(`research-evidence:${scope}`,{dirty:()=>dirty.current,save:async()=>{client.setError('Use Save private evidence snapshot, copy the reviewed brief, or discard this appraisal.');return false;},discard:async()=>reset(),abandon:()=>{reset();client.invalidate();}});
  const current=!!query&&query===searched,changed=()=>{dirty.current=true;setNotice('');};
  const selectedSources=data?.sources.filter(s=>selected.includes(s.pmid))??[];
  const rows=comparisonRows(selectedSources,comparisons),comparisonSignature=JSON.stringify(rows);
  const comparisonReady=!rows.length||(comparisonValid(selectedSources,rows)&&comparisonReviewed===comparisonSignature);
  const worksheet=data?evidenceWorksheet(searched,data.retrievedAt,selectedSources,brief?.findings.filter((_,i)=>reviewed.includes(i))??[],applicability,assessment,rows):'';
  const ready=current&&approved&&!!assessment.trim()&&!!applicability.trim()&&selectedSources.length>0&&comparisonReady;
  return <section className="rounded border p-3 space-y-3"><h4>{ui('Retrieved evidence brief')}</h4>
    <p>{ui('Retrieve up to five PubMed records for the reviewed query. Check the original publication and applicability to your practice.')}</p>
    <Button variant="outline" disabled={client.busy||!approved||!query} onClick={async()=>{if(dirty.current&&!window.confirm(ui('Discard this research worksheet?')))return;reset();const q=query!;const result=await client.run<Search>('research/search',{query:q,confirmed:true});if(result){setData(result);setSearched(q);const c=await client.run<Capabilities>('research/capabilities',{});if(c)setCapabilities(c);}}}>{ui('Retrieve PubMed sources')}</Button>
    <a className="block underline" href="https://www.ncbi.nlm.nih.gov/About/disclaimer.html" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{ui('NCBI disclaimer and copyright')}</a>
    {data&&<><p>{ui('Retrieved {shown} of {total} results at {time}',{shown:data.sources.length,total:data.total,time:new Date(data.retrievedAt).toLocaleString()})}</p>
      {!current&&<p role="alert">{ui('The query changed. Retrieve again before using this brief.')}</p>}
      <details><summary>{ui('Search interpretation')}</summary><pre className="whitespace-pre-wrap" translate="no">{data.queryTranslation}</pre></details>
      {data.sources.map(s=><article key={s.pmid} className="rounded border p-3 space-y-2"><a className="underline" href={s.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" translate="no">{s.title}</a><p translate="no">{ui('PMID')} {s.pmid} · {s.journal} · {s.date}</p><p translate="no">{s.publicationTypes.join(' · ')}</p>
        {hasPublicationNotice(s)&&<div role="alert"><p>{ui('Publication notices require review before relying on this source.')}</p>{publicationNotices(s).map((n,i)=><p key={i} translate="no">{n}</p>)}</div>}
        <details><summary>{ui('Retrieved abstract')}</summary><p className="whitespace-pre-wrap" translate="no">{s.abstract||ui('No abstract available.')}</p></details>
        <EvidenceStrength source={s}/>
        <label><input type="checkbox" disabled={!current||!s.abstract?.trim()||hasPublicationNotice(s)||client.busy} checked={selected.includes(s.pmid)} onChange={e=>{setSelected(e.target.checked?[...selected,s.pmid]:selected.filter(id=>id!==s.pmid));setBrief(null);setReviewed([]);setAiConfirmed(false);changed();}}/> {ui('Include this source')}</label>
      </article>)}
      <p>{ui('Absence of a publication notice does not confirm that a source has no corrections, retractions or other limitations.')}</p>
      {current&&approved&&selectedSources.length>0&&<ResearchFollowup key={JSON.stringify([scope,searched,selectedSources.map(s=>[s.pmid,s.hash])])} sources={selectedSources} model={!!capabilities?.followupsEnabled} host={capabilities?.gatewayHost??''}/>}
      {selectedSources.length>0&&<StudyComparisonEditor sources={selectedSources} values={comparisons} onChange={v=>{setComparisons(v);setComparisonReviewed('');changed();}} reviewed={comparisonReviewed===comparisonSignature} onReview={v=>{setComparisonReviewed(v?comparisonSignature:'');changed();}}/>}
      {capabilities?.synthesisEnabled?<><p>{ui('AI appraisal uses only the selected retrieved abstracts and reviewed query. Provider: {host}',{host:capabilities.gatewayHost})}</p><label className="block"><input type="checkbox" checked={aiConfirmed} disabled={!current} onChange={e=>setAiConfirmed(e.target.checked)}/> {ui('Send this general query and selected public abstracts to the configured model. No patient-identifying details are included.')}</label>
        <Button variant="outline" disabled={client.busy||!current||!approved||!aiConfirmed||!selected.length} onClick={async()=>{setBrief(null);setReviewed([]);const result=await client.run<{brief:Brief}>('research/synthesize',{query:searched,ids:selected,hashes:Object.fromEntries(data.sources.filter(s=>selected.includes(s.pmid)).map(s=>[s.pmid,s.hash])),confirmed:true});if(result){setBrief(result.brief);changed();}}}>{ui('Draft source-linked appraisal')}</Button></>:<p>{ui('AI appraisal is disabled pending validation. Retrieved sources and manual appraisal remain available.')}</p>}
      {brief&&<><p>{ui('Citation matching checks the quotation, not whether the interpretation is clinically correct. Review each claim against the original source.')}</p>{brief.findings.map((f,i)=><article className="rounded border p-2 space-y-2" key={i}><p translate="no">{ui('PMID')} {f.pmid}</p><blockquote translate="no">{f.quote}</blockquote><CitedStrength pmid={f.pmid} sources={data.sources}/><label>{ui('Clinician-reviewed interpretation')}<textarea className={input} maxLength={1200} value={f.interpretation} onChange={e=>{setBrief({...brief,findings:brief.findings.map((r,n)=>n===i?{...r,interpretation:e.target.value}:r)});setReviewed(reviewed.filter(n=>n!==i));changed();}}/></label><label><input type="checkbox" checked={reviewed.includes(i)} disabled={!current||!f.interpretation.trim()} onChange={e=>{setReviewed(e.target.checked?[...reviewed,i]:reviewed.filter(n=>n!==i));changed();}}/> {ui('Include this reviewed finding')}</label></article>)}<h5>{ui('Unanswered questions')}</h5>{brief.questions.map((q,i)=><p key={i} translate="no">{q}</p>)}</>}
      <label>{ui(canadian ? 'Canadian and local applicability, conflicts and missing evidence' : 'Local applicability, conflicts and missing evidence')}<textarea className={input} maxLength={3000} value={applicability} onChange={e=>{setApplicability(e.target.value);changed();}}/></label>
      <label>{ui('Clinician assessment')}<textarea className={input} maxLength={3000} value={assessment} onChange={e=>{setAssessment(e.target.value);changed();}}/></label>
      <p>{ui('This brief stays in this tab until explicitly saved or copied. Clipboard content may be exposed to other apps; neither action adds it to a patient chart.')}</p>
      <Button variant="outline" disabled={!ready} onClick={async()=>{
        try{await navigator.clipboard.writeText(worksheet);dirty.current=false;setNotice(ui('Worksheet copied — not saved to the chart.'));}catch{setNotice(ui('Could not copy. Please try again.'));}
      }}>{ui('Copy reviewed evidence brief')}</Button>
      <ResearchLibrarySave canadian={canadian} scope={scope} body={worksheet} sourceUrl={selectedSources[0]?.url??''} studyComparison={rows} ready={ready} onSaved={()=>{dirty.current=false;onSaved?.(searched);}}/>
    </>}{notice&&<p role="status">{notice}</p>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
  </section>;
}
