import { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { apiPost } from '@/lib/api/client';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface Snapshot { prescriptionId: string; patientId: string; name: string; dosage: string; frequency: string; event: string | null; remaining: number; lastRefillDate: string | null }
export function RecordRefillDialog({ prescriptionId, patientId, patientName, onClose, onRecorded }: {
  prescriptionId: string; patientId: string; patientName: string; onClose: () => void; onRecorded?: () => void;
}) {
  const ui=useUiTranslation();
  const [source,setSource]=useState<Snapshot | null>(null);
  const [confirmed,confirm]=useState(false), [state,setState]=useState<'load'|'edit'|'saving'|'error'|'saved'>('load');
  const busy=useRef(false);
  useEffect(()=>{
    let active=true;
    void apiPost<Snapshot>('/clinical/prescriptions/refill/read',{prescriptionId,patientId}).then(({error,data})=>{
      if (!active) return;
      if (error || !data || data.prescriptionId!==prescriptionId || data.patientId!==patientId) {setState('error');return;}
      setSource(data); confirm(false); setState('edit');
    }).catch(()=>{if(active)setState('error');});
    return ()=>{active=false;};
  },[prescriptionId,patientId]);
  async function save() {
    if (!source || !confirmed || state!=='edit' || busy.current || source.remaining<=0) return;
    busy.current=true; setState('saving');
    try {
      const {data,error}=await apiPost<{saved:boolean}>('/clinical/prescriptions/refill',{patientId,prescriptionId,
        expectedEvent:source.event,expectedRemaining:source.remaining,confirmed:true});
      const saved=!error && data?.saved===true;
      setState(saved?'saved':'error');
      if (saved) onRecorded?.();
    } catch {setState('error');} finally {busy.current=false;}
  }
  return <Dialog open onOpenChange={open=>{if(!open)onClose();}}><DialogContent>
    <DialogHeader><DialogTitle>{ui('Record refill')}</DialogTitle><DialogDescription>
      {patientName} - {ui('This records a refill given from the issued prescription. It does not dispense, bill, renew or send the prescription.')}
    </DialogDescription></DialogHeader>
    {state==='load' && <p role="status">{ui('Loading the current refill record...')}</p>}
    {state==='error' && <p role="alert">{ui('The record or save could not be confirmed. Close and reopen to check the current entry before retrying.')}</p>}
    {state==='saved' && <p role="status">{ui('Refill recorded. The issued prescription is unchanged.')}</p>}
    {source && (state==='edit'||state==='saving') && <fieldset disabled={state==='saving'} className="space-y-3">
      <p><strong>{source.name}</strong> - {source.dosage} - {source.frequency}</p>
      <p>{ui('Refills remaining: {count}',{count:String(source.remaining)})}</p>
      <p>{source.lastRefillDate ? ui('Last recorded refill: {date}',{date:format(new Date(source.lastRefillDate),'MMM d, yyyy')}) : ui('No refill has been recorded yet.')}</p>
      {source.remaining<=0
        ? <p role="status">{ui('No refills remain. Write a renewal instead of recording a refill.')}</p>
        : <>
            <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>{ui('I verified this refill for {patient}.',{patient:patientName})}</label>
            <Button type="button" onClick={()=>void save()} disabled={!confirmed || source.remaining<=0}>{state==='saving'?ui('Saving...'):ui('Save refill record')}</Button>
          </>}
    </fieldset>}
  </DialogContent></Dialog>;
}
