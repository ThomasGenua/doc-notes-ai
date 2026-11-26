import {lazy,Suspense,useEffect,useId,useRef,useState} from 'react';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {Button} from '@/components/ui/button';
import {useUnsavedWork} from '@/hooks/useUnsavedWork';

const Evidence=lazy(()=>import('./ResearchEvidenceBrief').then(m=>({default:m.ResearchEvidenceBrief})));

/** The only input to this editor is the clinician's general question. No chart
 * identity, note, transcript, URL state, browser storage or model handoff. */
export function GuidancePubmedDraft({source,onClose}:{source:string;onClose:()=>void}){
  const ui=useUiTranslation(),scope=useId(),field=useRef<HTMLInputElement>(null);
  const [text,setText]=useState(source),[reviewed,setReviewed]=useState<string|null>(null);
  const edited=useRef(false);
  const query=text.trim();
  const currentQuery=useRef(query);currentQuery.current=query;
  const valid=query.length>=5&&query.length<=1200&&!Array.from(text).some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127);
  const clear=()=>{edited.current=false;setText('');setReviewed(null);};
  useUnsavedWork('guidance-draft:'+scope,{dirty:()=>edited.current,save:async()=>false,discard:async()=>clear(),abandon:clear});
  useEffect(()=>{field.current?.focus();},[]);
  return <section aria-label={ui('PubMed research draft')} className="space-y-2 rounded border p-3">
    <h4>{ui('PubMed research draft')}</h4>
    <p>{ui('Only the general question below is copied. Remove identifying details before searching. This is research, not approved Ontario guidance.')}</p>
    <label className="block">{ui('Question to send to PubMed')}<input ref={field} value={text} maxLength={1200} autoComplete="off" spellCheck={false}
      className="block w-full rounded border bg-background p-2" onChange={e=>{edited.current=true;setText(e.target.value);setReviewed(null);}}/></label>
    {text&&!valid&&<p role="status">{ui('Enter at least five characters on a single line before reviewing the query.')}</p>}
    <label className="block"><input type="checkbox" disabled={!valid} checked={valid&&reviewed===query}
      onChange={e=>setReviewed(e.target.checked?query:null)}/> {ui('I reviewed this exact query and it contains no patient-identifying information. Send it to PubMed.')}</label>
    <Suspense fallback={<p role="status">{ui('Loading research tools…')}</p>}>
      <Evidence scope={'guidance-draft:'+scope} query={valid?query:null} approved={valid&&reviewed===query}
        onSaved={saved=>{if(saved===currentQuery.current)edited.current=false;}}/>
    </Suspense>
    <Button type="button" size="sm" variant="outline" onClick={()=>{if(window.confirm(ui('Discard this research worksheet?')))onClose();}}>{ui('Discard PubMed draft')}</Button>
  </section>;
}
