import {lazy,Suspense,useState,type RefObject} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {visitEvidenceTopics} from '@/lib/visitEvidenceTopic';
const Guidance=lazy(()=>import('./AskCanadianGuidance').then(m=>({default:m.AskCanadianGuidance})));
export function SelectionEvidence({editor}:{editor:RefObject<HTMLTextAreaElement>}){
  const ui=useUiTranslation(),[choices,setChoices]=useState<string[]|null>(null),[seed,setSeed]=useState<{q:string;version:number}|null>(null);
  function pick(){
    const field=editor.current;
    const qs=field?visitEvidenceTopics(field.value.slice(field.selectionStart,field.selectionEnd)):[];
    setChoices(qs);setSeed(v=>({q:qs[0]??'',version:(v?.version??0)+1}));
  }
  const mayReplace=()=>!seed||window.confirm(ui('Replace this evidence question? The note is unchanged.'));
  return <section className="space-y-2"><Button type="button" variant="outline" size="sm" onClick={()=>{if(mayReplace())pick();}}>{ui('Ask evidence about highlighted text')}</Button>
    {choices&&<><p>{ui('The selection stays on this device. Only public topic wording is suggested. Review or edit the general question before lookup.')}</p>
      {!choices.length&&<p>{ui('No matching topic. Type a general question without patient details.')}</p>}
      {choices.length>1&&choices.map(q=><Button type="button" size="sm" variant="outline" key={q} onClick={()=>{if(mayReplace())setSeed(v=>({q,version:(v?.version??0)+1}));}}>{q}</Button>)}</>}
    {seed&&<Suspense fallback={<p role="status">{ui('Loading…')}</p>}><Guidance key={seed.version} standalone={false} seed={seed.q}/></Suspense>}
  </section>;
}
