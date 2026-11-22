import {useEffect,useRef,useState} from 'react';
import {apiPost} from '@/lib/api/client';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {Button} from '@/components/ui/button';

type Product={din:string;name:string;strength:string;form:string};
type Results={items:Product[];partial:boolean;outdated?:boolean};
export function VisitDrugPicker({onClear,onConfirm}:{onClear:()=>void;onConfirm:(din:string)=>void}){
  const ui=useUiTranslation(),seq=useRef(0);
  const [query,setQuery]=useState(''),[rows,setRows]=useState<Results|null>(null),[selection,setSelection]=useState(''),[phase,setPhase]=useState<'idle'|'searching'|'failed'>('idle');
  useEffect(()=>()=>{seq.current++;},[]);
  function clear(){seq.current++;setRows(null);setSelection('');setPhase('idle');onClear();}
  async function search(source:'ontario'|'directory'){
    if(query.trim().length<2)return;
    clear();const token=seq.current;setPhase('searching');
    try{
      const {data,error}=await apiPost<Results>('/clinical/health-canada-drugs/ontario-products',{query:query.trim(),source});
      if(token!==seq.current)return;if(error||!data)throw Error();
      setRows(data);setPhase('idle');
    }catch{if(token===seq.current)setPhase('failed');}
  }
  const chosen=rows?.items.find(r=>r.din===selection);
  return <fieldset className="space-y-2 rounded border p-2"><legend>{ui('Find an Ontario drug by name')}</legend>
    <label className="block">{ui('Drug name only (no patient details)')}<input className="block rounded border p-2" autoComplete="off" value={query} maxLength={80} onChange={e=>{clear();setQuery(e.target.value);}}/></label>
    <Button type="button" size="sm" disabled={query.trim().length<2||phase==='searching'} onClick={()=>void search('ontario')}>{ui('Search Ontario names')}</Button>{' '}
    <Button type="button" variant="outline" size="sm" disabled={query.trim().length<2||phase==='searching'} onClick={()=>void search('directory')}>{ui('Send drug name to Health Canada (brand or ingredient)')}</Button>
    {phase==='searching'&&<p role="status">{ui('Loading…')}</p>}
    {phase==='failed'&&<p role="alert">{ui('Search unavailable. Retry or use the exact product identifier.')}</p>}
    {rows&&<><p role="status">{rows.outdated?ui('Ontario snapshot is out of date. Check the live formulary.'):!rows.items.length?ui('No matching products. Try the directory or the exact identifier.'):ui('Choose the exact strength, form and identifier. A name match is not coverage.')}</p>
      {rows.partial&&<p>{ui('Partial results. Refine the name or enter the exact identifier.')}</p>}
      {rows.items.map(r=><label className="block" key={r.din}><input type="radio" checked={selection===r.din} disabled={!r.strength||!r.form||!r.name} onChange={()=>{onClear();setSelection(r.din);}}/> {r.name} · {r.strength} · {r.form} · {r.din} {(!r.strength||!r.form||!r.name)&&ui('Verify the presentation in the directory and enter the identifier manually.')}</label>)}
      {chosen&&<Button type="button" size="sm" onClick={()=>onConfirm(chosen.din)}>{ui('Confirm exact product and check listing')}</Button>}</>}
  </fieldset>;
}
