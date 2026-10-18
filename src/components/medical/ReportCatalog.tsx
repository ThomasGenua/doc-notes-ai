import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import {useUiTranslation} from '@/hooks/useUiTranslation';
export interface ReportOption{id:string;kind:'lab'|'document';label:string;day?:string|null}
interface Page{items:ReportOption[];nextCursor:{day:string;kind:'lab'|'document';id:string}|null}
/** Key by patient. Metadata search is server-paged; no clinical text is cached. */
export function ReportCatalog({patientId,onChange,disabled=false}:{patientId:string;onChange:(report:ReportOption|null)=>void;disabled?:boolean}){
  const ui=useUiTranslation(),client=useWorkflowClient(`reports:${patientId}`),[query,setQuery]=useState(''),[kind,setKind]=useState('all'),[from,setFrom]=useState(''),[to,setTo]=useState(''),[page,setPage]=useState<Page|null>(null),[selected,setSelected]=useState('');
  function reset(){setPage(null);setSelected('');onChange(null);}
  async function load(cursor?:Page['nextCursor']){reset();const result=await client.run<Page>('results/sources',{patientId,query,kind,...(from?{from}:{}),...(to?{to}:{}),...(cursor?{cursor}:{})});if(result)setPage(result);}
  useEffect(()=>{void load();
  // Patient-scoped picker mounts with empty filters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[patientId]);
  return <fieldset disabled={disabled||client.busy} className="rounded border p-3 space-y-2"><legend>{ui('Report history')}</legend>
    <p>{ui('Search report names across all pages. Lab dates are test dates; document dates are upload dates. Only approved document text is selectable.')}</p>
    <label>{ui('Search reports')}<input className="border bg-background p-2" maxLength={100} value={query} onChange={e=>{setQuery(e.target.value);reset();}}/></label>{' '}
    <label>{ui('Report type')}<select className="border bg-background p-2" value={kind} onChange={e=>{setKind(e.target.value);reset();}}><option value="all">{ui('All')}</option><option value="lab">{ui('Lab result')}</option><option value="document">{ui('Document')}</option></select></label>
    <label className="block">{ui('From date')}<input className="border bg-background p-2" type="date" value={from} onChange={e=>{setFrom(e.target.value);reset();}}/></label>
    <label className="block">{ui('Through date')}<input className="border bg-background p-2" type="date" value={to} onChange={e=>{setTo(e.target.value);reset();}}/></label>
    <Button variant="outline" onClick={()=>void load()}>{ui('Search reports')}</Button>
    <label className="block">{ui('Matching report')}<select aria-label={ui('Matching report')} className="border bg-background p-2 w-full" value={selected} onChange={e=>{setSelected(e.target.value);onChange(page?.items.find(s=>`${s.kind}:${s.id}`===e.target.value)??null);}}><option value="">{ui('Select a source')}</option>{page?.items.map(s=><option key={`${s.kind}:${s.id}`} value={`${s.kind}:${s.id}`}>{s.label}{s.day?` · ${s.day}`:''}</option>)}</select></label>
    {page&&!page.items.length&&<p>{ui('No reports on this page.')}</p>}{page?.nextCursor&&<Button variant="outline" onClick={()=>void load(page.nextCursor)}>{ui('Next page')}</Button>}
    {client.error&&<p role="alert" lang="en">{client.error}</p>}
  </fieldset>;
}
