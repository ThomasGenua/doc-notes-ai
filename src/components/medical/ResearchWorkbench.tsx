import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {appraisalWorksheet,emptyAppraisal,emptyResearchQuestion,pubmedLink,pubmedQuery,type Appraisal,type ResearchQuestion} from '@/lib/researchWorkbench';
import {ResearchEvidenceBrief} from './ResearchEvidenceBrief';
import {WorkbenchLibrary} from './WorkbenchLibrary';
import {ResearchQuestions} from './ResearchQuestions';
import {ResearchCanadianReference} from './ResearchCanadianReference';
import {AskCanadianGuidance} from './AskCanadianGuidance';
import {CanadianGuidelineComparison} from './CanadianGuidelineComparison';
import {CanadianGuidelinesDirectory} from './CanadianGuidelinesDirectory';
import {ResearchDeepWorkbench} from './ResearchDeepWorkbench';
import type {ProvinceCode} from '@/lib/provinces';
const input='block w-full rounded border bg-background p-2';
export function ResearchWorkbench({scope,standalone=false,showGuidance=true,province}:{scope:string;standalone?:boolean;showGuidance?:boolean;province?:ProvinceCode}) {return <Workbench key={scope} scope={scope} standalone={standalone} showGuidance={showGuidance} province={province}/>;}
function Workbench({scope,standalone,showGuidance,province}:{scope:string;standalone:boolean;showGuidance:boolean;province?:ProvinceCode}) {
  const ui=useUiTranslation(),[question,setQuestion]=useState(emptyResearchQuestion),[appraisal,setAppraisal]=useState(emptyAppraisal),[approved,setApproved]=useState(false),[notice,setNotice]=useState('');
  const dirty=useRef(false);
  const reset=()=>{setQuestion(emptyResearchQuestion());setAppraisal(emptyAppraisal());setApproved(false);setNotice('');dirty.current=false;};
  useUnsavedWork(`research:${scope}`,{dirty:()=>dirty.current,save:async()=>false,discard:async()=>reset(),abandon:reset});
  const edit=(key:keyof ResearchQuestion,value:string)=>{setQuestion(q=>({...q,[key]:value}));setApproved(false);setNotice('');dirty.current=true;};
  const query=pubmedQuery(question);
  const current=useRef({query,appraisal});current.current={query,appraisal};
  const Container=standalone?'section':'details';
  return <Container className="min-w-0 rounded-lg border p-4 space-y-3 [&_button]:whitespace-normal [&_button]:h-auto [&_button]:min-h-10">{standalone?<h2>{ui('Research question and appraisal')}</h2>:<summary>{ui('Research question and appraisal')}</summary>}
    {showGuidance&&<><AskCanadianGuidance standalone={standalone}/><CanadianGuidelineComparison/><CanadianGuidelinesDirectory/></>}
    <ResearchDeepWorkbench scope={scope} province={province}/>
    <p>{ui('Build a general research question. No chart text is included. PubMed opens only when you choose; do not enter patient identifiers or identifying details.')}</p>
    <div className="grid gap-3 sm:grid-cols-2">{([
      ['population','Population or condition'],['intervention','Intervention or exposure'],['comparison','Comparison (optional)'],['outcome','Outcome (optional)'],
    ] as const).map(([key,label])=><label key={key}>{ui(label)}<input maxLength={180} className={input} value={question[key]} onChange={e=>edit(key,e.target.value)}/></label>)}</div>
    <label className="block">{ui('Study design filter')}<select className={input} value={question.design} onChange={e=>edit('design',e.target.value)}>{([['any','Any study design'],['trial','Randomized controlled trial'],['review','Systematic review'],['guideline','Guideline']] as const).map(([value,label])=><option key={value} value={value}>{ui(label)}</option>)}</select></label>
    <label className="block">{ui('Published since (optional)')}<input className={input} inputMode="numeric" maxLength={4} value={question.since} onChange={e=>edit('since',e.target.value)}/></label>
    <p>{ui('Search preview')}</p><pre className="whitespace-pre-wrap break-words rounded bg-muted p-3">{query??ui('Enter a population and intervention; use a valid publication year.')}</pre>
    <ResearchQuestions scope={scope} question={question} onLoad={q=>{setQuestion(q);setApproved(false);setNotice('');dirty.current=false;}} onSaved={q=>{if(pubmedQuery(q)===current.current.query&&!Object.values(current.current.appraisal).some(v=>v.trim()))dirty.current=false;}}/>
    <label className="block"><input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)}/> {ui('I reviewed this exact query and it contains no patient-identifying information. Send it to PubMed.')}</label>
    {approved&&query?<a className="inline-block rounded border p-2 underline" href={pubmedLink(query)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{ui('Open PubMed search')}</a>:<Button disabled variant="outline">{ui('Open PubMed search')}</Button>}
    <p className="text-sm text-muted-foreground">{ui('Narrow filters can miss relevant evidence. A search result is not a clinical recommendation; check the original publication and current local guidance.')}</p>
    <ResearchEvidenceBrief scope={scope} query={query} approved={approved} onSaved={savedQuery=>{if(current.current.query===savedQuery&&!Object.values(current.current.appraisal).some(value=>value.trim()))dirty.current=false;}}/>
    <ResearchCanadianReference scope={scope}/>
    <details className="rounded border p-3"><summary>{ui('Saved evidence library')}</summary><p>{ui('Private snapshots appear under External evidence. Reopen or revise them here; clinic approval and practice sharing are separate actions.')}</p><WorkbenchLibrary initialKind="evidence" scope={`research-library:${scope}`}/></details>
    <details className="space-y-3"><summary>{ui('Critically appraise a source')}</summary>
      {([
        ['source','Source URL, DOI or PMID'],['design','Study design and follow-up'],['population','Population and exclusions'],['benefits','Absolute benefits and uncertainty'],['harms','Harms and missing outcomes'],['limitations','Bias, limitations and conflicts'],['applicability','Applicability and local guidance'],['decision','Clinician interpretation and unanswered questions'],
      ] as Array<[keyof Appraisal,string]>).map(([key,label])=><label className="block" key={key}>{ui(label)}<textarea className={input} maxLength={2000} value={appraisal[key]} onChange={e=>{setAppraisal(a=>({...a,[key]:e.target.value}));dirty.current=true;setNotice('');}}/></label>)}
      <p>{ui('This worksheet stays in this tab only. Copying does not save it to the chart or verify a source. Clipboard content may be available to other apps.')}</p>
      <Button variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(appraisalWorksheet(query,appraisal));setNotice(ui('Worksheet copied — not saved to the chart.'));}catch{setNotice(ui('Could not copy. Please try again.'));}}}>{ui('Copy research worksheet')}</Button>
    </details>
    <Button variant="ghost" onClick={()=>{if(!dirty.current||window.confirm(ui('Discard this research worksheet?')))reset();}}>{ui('Clear research worksheet')}</Button>
    {notice&&<p role="status">{notice}</p>}
  </Container>;
}
