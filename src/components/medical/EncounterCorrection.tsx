import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import type {CorrectionCandidate,EncounterSource} from '@/lib/encounterWork';

export function EncounterCorrection({patientId,noteId,identityHash,disabled,onApplied}:{patientId:string;noteId:string;identityHash:string;disabled:boolean;onApplied:()=>void}) {
  const ui=useUiTranslation();
  const client=useWorkflowClient(`correction:${patientId}:${noteId}`),[find,setFind]=useState(''),[replacement,setReplacement]=useState(''),[reason,setReason]=useState('');
  const [preview,setPreview]=useState<{source:EncounterSource;candidates:CorrectionCandidate[]}|null>(null),[checked,setChecked]=useState<string[]>([]),[notice,setNotice]=useState('');
  const retry=useRef(new Map<string,string>());
  function reset(){setPreview(null);setChecked([]);setNotice('');retry.current.clear();client.invalidate();}
  async function prepare(){setPreview(null);setChecked([]);const result=await client.run<NonNullable<typeof preview>>('encounter-work/correction-preview',{patientId,noteId,find,replacement});if(result)setPreview(result);}
  async function apply(c:CorrectionCandidate){
    const signature=JSON.stringify([c.hash,reason]);let mutationId=retry.current.get(signature);if(!mutationId){mutationId=crypto.randomUUID();retry.current.set(signature,mutationId);}
    const result=await client.run('encounter-work/correction-apply',{patientId,noteId,find,replacement,reason,id:c.id,kind:c.kind,candidateHash:c.hash,patientIdentityHash:identityHash,confirmed:true,mutationId});
    if(result){setPreview(p=>p?{...p,candidates:p.candidates.filter(row=>row.id!==c.id)}:null);setNotice(ui('One unsigned draft updated. Open its editor and review before saving a copy or releasing it.'));onApplied();}
  }
  return <details className="rounded border p-3 space-y-3"><summary>{ui('Correct related drafts')}</summary>
    <p>{ui('Save the corrected note or addendum first. Exact wording only; no clinical interpretation or translation. Each proposed draft needs your approval. Saved copies, signed documents, translations and released instructions are never changed here.')}</p>
    <fieldset disabled={disabled||client.busy} className="space-y-3">
      <label className="block">{ui('Original wording')}<textarea className="block border rounded w-full p-2 bg-background" maxLength={2000} value={find} onChange={e=>{setFind(e.target.value);reset();}}/></label>
      <label className="block">{ui('Corrected wording already saved in the source')}<textarea className="block border rounded w-full p-2 bg-background" maxLength={2000} value={replacement} onChange={e=>{setReplacement(e.target.value);reset();}}/></label>
      <label className="block">{ui('Correction reason')}<input className="block border rounded w-full p-2 bg-background" maxLength={1000} value={reason} onChange={e=>{setReason(e.target.value);setChecked([]);}}/></label>
      <Button variant="outline" disabled={find.length<3||replacement.trim().length<3||find===replacement} onClick={()=>void prepare()}>{ui('Preview related draft changes')}</Button>
      {preview&&<>
        <details><summary>{ui('Saved source and addenda')}</summary><pre className="whitespace-pre-wrap break-words">{preview.source.note.notes}</pre>{preview.source.addenda.map(a=><p key={a.id}>{a.body}</p>)}</details>
        {!preview.candidates.length&&<p>{ui('No remaining active drafts in this preview. This does not mean saved or external copies have been corrected.')}</p>}
        {preview.candidates.map(c=><article key={c.id} className="rounded border p-3 space-y-2"><h4>{c.label}</h4>
          <div className="grid gap-3 md:grid-cols-2"><div><h5>{ui('Before')}</h5><pre className="whitespace-pre-wrap break-words">{c.before}</pre></div><div><h5>{ui('Proposed')}</h5><pre className="whitespace-pre-wrap break-words">{c.after}</pre></div></div>
          {!c.eligible?<p>{c.reason}</p>:<><label className="block"><input type="checkbox" checked={checked.includes(c.id)} onChange={e=>setChecked(rows=>e.target.checked?[...rows,c.id]:rows.filter(id=>id!==c.id))}/> {ui('I checked this exact replacement in context and confirmed the patient.')}</label>
            <Button disabled={!checked.includes(c.id)||reason.trim().length<5} onClick={()=>void apply(c)}>{ui('Apply to this unsigned draft')}</Button></>}
        </article>)}
      </>}
    </fieldset>
    {notice&&<p role="status">{notice}</p>}{client.error&&<p role="alert">{client.error}</p>}
  </details>;
}
