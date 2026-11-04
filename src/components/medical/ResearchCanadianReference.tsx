import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';
import {canadianEntryLinksCheckedOn,canadianPublisher,canadianReferenceEntries,canadianReferenceText,validCanadianReference,type CanadianReference} from '../../../server/src/clinical/connected/research-canadian-reference';
import {ResearchLibrarySave} from './ResearchLibrarySave';
const input='block w-full rounded border bg-background p-2';
const blank=():CanadianReference=>({kind:'canada-ca-manual',url:'',title:'',sourceRevision:'',sourceDate:'',accessedOn:'',locator:'',applicability:'',assessment:''});
export function ResearchCanadianReference({scope}:{scope:string}){
  const ui=useUiTranslation(),[source,setSource]=useState(blank),[reviewed,setReviewed]=useState(''),[opened,setOpened]=useState(false);
  const dirty=useRef(false);
  const reset=()=>{setSource(blank());setReviewed('');dirty.current=false;};
  useUnsavedWork(`canadian-reference:${scope}`,{dirty:()=>dirty.current,save:async()=>false,discard:async()=>reset(),abandon:reset});
  const today=new Date(),day=`${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
  const signature=JSON.stringify(source),valid=validCanadianReference(source,day),publisher=canadianPublisher(source.url);
  const change=(key:Exclude<keyof CanadianReference,'kind'>,value:string)=>{setSource(s=>({...s,[key]:value}));setReviewed('');dirty.current=true;};
  return <details className="rounded border p-3 space-y-3"><summary onClick={()=>setOpened(true)}>{ui('Canadian guidance reference (manual)')}</summary>
    {opened&&<>
    <p>{ui('Add a Health Canada or Public Health Agency of Canada reference you reviewed yourself. This is not a guideline feed or search service. No chart context is imported.')}</p>
    <section aria-label={ui('Official Canadian reference links (external)')} className="space-y-2 rounded border p-3">
      <h3>{ui('Official Canadian reference links (external)')}</h3>
      <p>{ui('These fixed English-language entry links open the publisher website only when selected. No question or chart information is sent. They are not retrieved evidence; choose and review the specific original page before recording a citation.')}</p>
      <ul className="list-disc pl-5 space-y-2">{canadianReferenceEntries.map(entry=><li key={entry.url}><a href={entry.url} className="underline" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" translate="no" lang="en">{entry.title}</a><span translate="no"> · {canadianPublisher(entry.url)}</span></li>)}</ul>
      <p>{ui('Entry links last checked (not continuous monitoring)')}: {canadianEntryLinksCheckedOn}</p>
    </section>
    <p>{ui('Enter citation metadata and your own notes only, not copied source text or patient information. Public access does not grant permission to reproduce a publication.')}</p>
    {([
      ['url','Original Canada.ca source URL',1000],['title','Source title',300],['sourceRevision','Source revision or “not stated”',180],
      ['sourceDate','Source publication/update date (optional)',10],['accessedOn','Date you accessed the original source',10],
      ['locator','Section or recommendation locator',500],
    ] as const).map(([key,label,max])=><label key={key} className="block">{ui(label)}<input className={input} type={key==='sourceDate'||key==='accessedOn'?'date':'text'} maxLength={max} value={source[key]} onChange={e=>change(key,e.target.value)}/></label>)}
    <p>{ui('Supported URLs: HTTPS www.canada.ca Health Canada or Public Health Agency services pages in English or French, ending in .html, without query parameters or fragments.')}</p>
    {source.url&&!publisher&&<p role="alert">{ui('Unsupported source URL. No source was fetched. Use an original supported Canada.ca services page, not a redirect or search URL.')}</p>}
    {!valid&&<p>{ui('Complete all required fields. Use a valid access date no later than today and a source date no later than access. Leave an unknown source date blank.')}</p>}
    {publisher&&<p translate="no">{publisher} · www.canada.ca</p>}
    {([['applicability','Canadian/local applicability and gaps',1200],['assessment','Your review notes (no source quotations)',2000]] as const).map(([key,label,max])=><label key={key} className="block">{ui(label)}<textarea className={input} maxLength={max} value={source[key]} onChange={e=>change(key,e.target.value)}/></label>)}
    <label className="block"><input type="checkbox" disabled={!valid} checked={reviewed===signature} onChange={e=>setReviewed(e.target.checked?signature:'')}/> {ui('I reviewed the original source and this exact citation. All fields contain general, patient-free information.')}</label>
    {reviewed===signature&&valid&&<a className="inline-block underline" href={source.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{ui('Open original Canadian source')}</a>}
    <p>{ui('The application has not retrieved or verified this source. Saving does not confirm its existence, currency or clinical applicability.')}</p>
    <ResearchLibrarySave scope={`canadian:${scope}`} body={valid?canadianReferenceText(source):''} sourceUrl={source.url} canadianReference={source} ready={valid&&reviewed===signature} onSaved={()=>{dirty.current=false;}}/>
    <Button variant="ghost" onClick={()=>{if(!dirty.current||window.confirm(ui('Discard this Canadian reference?')))reset();}}>{ui('Clear Canadian reference')}</Button>
    </>}
  </details>;
}
