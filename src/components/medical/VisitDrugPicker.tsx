import {useEffect,useRef,useState} from 'react';
import {apiPost} from '@/lib/api/client';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {Button} from '@/components/ui/button';

export type PickedProduct={din:string;name:string;strength:string;form:string;directoryVerified?:boolean};
type Product=PickedProduct;
type Results={items:Product[];partial:boolean;outdated?:boolean};
export function VisitDrugPicker({onClear,onConfirm}:{onClear:()=>void;onConfirm:(p:Product)=>void}){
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
  async function details(din:string){
    const token=++seq.current;setPhase('searching');setSelection('');onClear();
    try{const {data,error}=await apiPost<{product:Product|null}>('/clinical/health-canada-drugs/ontario-presentation',{din});
      if(token!==seq.current)return;
      const p=data?.product;if(error||!p||p.din!==din||!p.name||!p.form||!p.strength||!p.directoryVerified)throw Error();
      setRows(old=>old?{...old,items:old.items.map(r=>r.din===din?p:r)}:null);setPhase('idle');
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
      {rows.items.map(r=><div key={r.din}><label className="block"><input type="radio" checked={selection===r.din} disabled={phase==='searching'||!r.strength||!r.form||!r.name} onChange={()=>{onClear();setSelection(r.din);}}/> {r.name} · {r.strength} · {r.form} · {r.din}</label>
        {(!r.strength||!r.form||!r.name)&&<Button variant="outline" type="button" size="sm" disabled={phase==='searching'} onClick={()=>void details(r.din)}>{ui('Check presentation with Health Canada')} · {r.din}</Button>}</div>)}
      {chosen&&<Button type="button" size="sm" onClick={()=>onConfirm(chosen)}>{ui('Confirm exact product and check listing')}</Button>}</>}
  </fieldset>;
}
