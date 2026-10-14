import { useCallback, useEffect, useRef, useState } from 'react';
import { apiPost } from '@/lib/api/client';
import type { PdfDraft } from '@/lib/pdfForms';
import { unsavedWork } from '@/lib/unsavedWork';
import { emitPilotMetric } from '@/lib/pilotMetrics';

type Content = Pick<PdfDraft,'answers'|'reviewed'>;
/** Mount with a key containing user, patient and draft identity. No PHI in browser storage. */
export function usePdfDraft(initial: PdfDraft,physicianId?:string) {
  const [content,setContent] = useState<Content>({ answers:initial.answers,reviewed:initial.reviewed });
  const [status,setStatus] = useState<'saved'|'unsaved'|'saving'|'failed'|'conflict'|'discarded'>(initial.version ? 'saved':'unsaved');
  const [error,setError] = useState('');
  const session = useRef({ current:initial, desired:content, dirty:!initial.version, blocked:false, abandoned:false, mounted:true,
    pending:null as null|{ content:Content; version:number; mutationId:string; discard:boolean }, saving:null as Promise<PdfDraft|null>|null });
  const save = useCallback((discard = false): Promise<PdfDraft|null> => {
    const s=session.current;
    if (s.saving) return s.saving;
    if (s.blocked || s.current.state==='discarded') return Promise.resolve(null);
    if (!s.dirty && !s.pending && !discard) return Promise.resolve(s.current);
    const run = async () => {
      if (s.mounted) { setStatus('saving'); setError(''); }
      do {
        s.pending ??= { content:s.desired,version:s.current.version,mutationId:crypto.randomUUID(),discard };
        const request=s.pending;
        try {
          const result=await apiPost<{ item:PdfDraft }>('/clinical/connected/pdf/save-draft',{
            patientId:s.current.patient_id,templateId:s.current.template_id,id:s.current.id,...request.content,
            version:request.version,mutationId:request.mutationId,discard:request.discard,
          });
          if(s.abandoned)return null;
          if (result.error || !result.data) {
            s.blocked=result.error?.status===409;
            emitPilotMetric(physicianId,s.blocked?'pdf_save_conflict':'pdf_save_failed');
            if (s.mounted) { setStatus(s.blocked?'conflict':'failed'); setError(result.error?.message ?? 'Draft save could not be confirmed.'); }
            return null;
          }
          s.current=result.data.item; s.pending=null;
          s.dirty=JSON.stringify(request.content)!==JSON.stringify(s.desired);
          if (s.current.state==='discarded') s.dirty=false;
        } catch {
          if(s.abandoned)return null;
          emitPilotMetric(physicianId,'pdf_save_failed');
          if (s.mounted) { setStatus('failed'); setError('Draft save could not be confirmed.'); }
          return null;
        }
      } while (s.dirty);
      if (s.mounted) setStatus(s.current.state==='discarded'?'discarded':'saved');
      return s.current;
    };
    s.saving=run().finally(()=> { s.saving=null; });
    return s.saving;
  },[physicianId]);
  const update=(next:Content)=> {
    const s=session.current;
    if(s.abandoned)return;
    s.desired=next; s.dirty=true; setContent(next);
    if (!s.blocked && status!=='failed') setStatus('unsaved');
  };
  useEffect(()=>unsavedWork.register({
    dirty:()=>session.current.dirty,
    save:async()=>Boolean(await save())&&!session.current.dirty,
    abandon:()=>{session.current.abandoned=true;session.current.blocked=true;session.current.dirty=false;},
    discard:async()=>{
      const s=session.current;
      if(s.saving)await s.saving;
      s.pending=null;s.dirty=false;s.desired={answers:s.current.answers,reviewed:s.current.reviewed};
      setContent(s.desired);setStatus(s.blocked?'conflict':'saved');
    },
  }),[save]);
  const resolveConflict=(latest:PdfDraft,answers:Record<string,string>)=>{
    const s=session.current;
    if(s.saving||latest.id!==s.current.id||latest.patient_id!==s.current.patient_id||latest.template_id!==s.current.template_id||latest.state!=='draft')return false;
    s.current=latest;s.pending=null;s.blocked=false;s.desired={answers,reviewed:[]};s.dirty=true;
    setContent(s.desired);setStatus('unsaved');setError('');return true;
  };
  useEffect(()=> {
    const s=session.current; s.mounted=true;
    return ()=> { s.mounted=false; if (s.dirty && !s.blocked) void save(); };
  },[save]);
  useEffect(()=> {
    if (status!=='unsaved') return;
    const timer=setTimeout(()=>void save(),700);
    return ()=>clearTimeout(timer);
  },[content,status,save]);
  useEffect(()=> {
    const warn=(e:BeforeUnloadEvent)=> { if (session.current.dirty&&unsavedWork.hasDirty()) { e.preventDefault(); e.returnValue=''; } };
    window.addEventListener('beforeunload',warn); return ()=>window.removeEventListener('beforeunload',warn);
  },[]);
  return { ...content,status,error,update,save,resolveConflict,dirty:session.current.dirty,version:session.current.current.version };
}
