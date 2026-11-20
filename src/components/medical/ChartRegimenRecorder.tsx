import { useEffect,useState } from 'react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api/client';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { RegimenChangeDialog } from './RegimenChangeDialog';

/** A chart entry point on the default pilot surface. No new chart data is read until opened. */
export function ChartRegimenRecorder({patientId,patientName,physicianId}:{patientId:string;patientName:string;physicianId:string}) {
  const ui=useUiTranslation();
  const [open,setOpen]=useState(false),[page,setPage]=useState(0),[selected,setSelected]=useState('');
  const [rows,setRows]=useState<{id:string;medication_name:string;dosage:string;frequency:string}[]|null>(null),[failed,setFailed]=useState(false);
  useEffect(()=>{
    if(!open)return;
    let active=true;setRows(null);setFailed(false);
    void (async()=>{
      try {
        const {data,error}=await api.from('prescriptions').select('id,medication_name,dosage,frequency').eq('physician_id',physicianId)
          .eq('patient_id',patientId).eq('status','active').order('medication_name').order('id').range(page*20,page*20+20);
        if(active){if(error)setFailed(true);else setRows(data??[]);}
      } catch {if(active)setFailed(true);}
    })();
    return ()=>{active=false;};
  },[open,page,patientId,physicianId]);
  return <div className="mt-3 space-y-2">
    <Button type="button" variant="outline" size="sm" aria-expanded={open} onClick={()=>{setOpen(!open);setPage(0);setSelected('');setRows(null);}}>
      {ui('Record a charted regimen change')}</Button>
    {open && <>
      {failed ? <p role="alert">{ui('Could not load prescriptions. Close and reopen to retry.')}</p>
        : !rows ? <p role="status">{ui('Loading…')}</p> : !rows.length ? <p>{ui('No active prescriptions recorded in GPTDoc.')}</p>
        : <div className="flex flex-wrap gap-2">{rows.slice(0,20).map(r=><Button key={r.id} type="button" size="sm" variant="outline"
          onClick={()=>setSelected(r.id)}>{r.medication_name} · {r.dosage} · {r.frequency} · {r.id.slice(0,8)}</Button>)}</div>}
      {page>0 && <Button type="button" size="sm" onClick={()=>setPage(page-1)}>{ui('Previous')}</Button>}
      {rows && rows.length>20 && <Button type="button" size="sm" onClick={()=>setPage(page+1)}>{ui('Next')}</Button>}
      {selected && <RegimenChangeDialog key={selected} prescriptionId={selected} patientId={patientId} patientName={patientName} onClose={()=>setSelected('')}/>}
    </>}
  </div>;
}
