import { useEffect, useRef, useState } from 'react';
import { apiPost } from '@/lib/api/client';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface Snapshot { prescriptionId: string; patientId: string; name: string; event: string | null; dose: string | null; frequency: string | null }
export function RegimenChangeDialog({ prescriptionId, patientId, patientName, onClose }: {
  prescriptionId: string; patientId: string; patientName: string; onClose: () => void;
}) {
  const ui=useUiTranslation();
  const [source,setSource]=useState<Snapshot | null>(null);
  const [dose,setDose]=useState(''), [frequency,setFrequency]=useState('');
  const [confirmed,confirm]=useState(false), [state,setState]=useState<'load'|'edit'|'saving'|'error'|'saved'>('load');
  const busy=useRef(false);
  useEffect(()=>{
    let active=true;
    void apiPost<Snapshot>('/clinical/regimen/read',{prescriptionId,patientId}).then(({error,data})=>{
      if (!active) return;
      if (error || !data || data.prescriptionId!==prescriptionId || data.patientId!==patientId) {setState('error');return;}
      setSource(data); setDose(data.dose??''); setFrequency(data.frequency??''); setState('edit');
    }).catch(()=>{if(active)setState('error');});
    return ()=>{active=false;};
  },[prescriptionId,patientId]);
  async function save() {
    if (!source || !confirmed || state!=='edit' || busy.current) return;
    busy.current=true; setState('saving');
    try {
      const {data,error}=await apiPost<{saved:boolean}>('/clinical/regimen/record',{patientId,prescriptionId,
        expectedName:source.name,expectedEvent:source.event,expectedDose:source.dose,expectedFrequency:source.frequency,
        dose:dose.trim(),frequency:frequency.trim(),confirmed:true});
      setState(!error && data?.saved===true ? 'saved':'error');
    } catch {setState('error');} finally {busy.current=false;}
  }
  return <Dialog open onOpenChange={open=>{if(!open)onClose();}}><DialogContent>
    <DialogHeader><DialogTitle>{ui('Record a charted regimen change')}</DialogTitle><DialogDescription>
      {patientName} · {ui('This records a change for the visit brief. It does not change, renew or send the issued prescription.')}
    </DialogDescription></DialogHeader>
    {state==='load' && <p role="status">{ui('Loading the last recorded regimen…')}</p>}
    {state==='error' && <p role="alert">{ui('The record or save could not be confirmed. Close and reopen to check the current entry before retrying.')}</p>}
    {state==='saved' && <p role="status">{ui('Chart entry saved. The issued prescription is unchanged.')}</p>}
    {source && (state==='edit'||state==='saving') && <fieldset disabled={state==='saving'} className="space-y-3">
      <p><strong>{source.name}</strong> · {ui('Last recorded')}: {source.dose || ui('Dose unknown')} · {source.frequency || ui('Frequency unknown')}</p>
      {source.event===null && <p className="text-sm text-muted-foreground">{ui('No earlier change is recorded; prior dose unknown.')}</p>}
      <label className="block">{ui('New charted dose')}<Input value={dose} maxLength={200} onChange={e=>{setDose(e.target.value);confirm(false);}}/></label>
      <label className="block">{ui('New charted frequency')}<Input value={frequency} maxLength={200} onChange={e=>{setFrequency(e.target.value);confirm(false);}}/></label>
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>{ui('I verified this change for {patient}.',{patient:patientName})}</label>
      <Button type="button" onClick={()=>void save()} disabled={!confirmed || !dose.trim() || !frequency.trim() || (dose.trim()===source.dose && frequency.trim()===source.frequency)}>
        {state==='saving'?ui('Saving…'):ui('Save chart entry')}</Button>
    </fieldset>}
  </DialogContent></Dialog>;
}
