import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import type {TranscriptTurn} from '@/types/medical';
import {TranscriptTurns} from './TranscriptTurns';
import {changeRole,correctedTurns,type SpeakerFork} from '@/lib/speakerCorrection';
import {diffLines} from '@/lib/diff';

export function SpeakerCorrectionReview({original,turns,fork,onChange,onApply,onCancel,onSuggest,disabled,canApply=true}:{
  original:string;turns:TranscriptTurn[];fork:SpeakerFork;onChange:(f:SpeakerFork)=>void;onApply:()=>void;
  onCancel:()=>void;onSuggest?: (t:TranscriptTurn[])=>Promise<string|undefined>;disabled:boolean;canApply?:boolean;
}){
  const ui=useUiTranslation(),[confirmation,setConfirmation]=useState(''),[compared,setCompared]=useState('');
  const [proposal,setProposal]=useState<{key:string;text:string}|null>(null),[loading,setLoading]=useState(false);
  const key=JSON.stringify([original,turns,fork]),diff=compared===key,confirm=confirmation===key,suggestion=proposal?.key===key?proposal.text:'';
  const corrected=correctedTurns(turns,fork.changes),edited=fork.edited??original;
  function update(next:SpeakerFork){setConfirmation('');setCompared('');setProposal(null);onChange(next);}
  async function suggest(){if(!onSuggest||loading)return;setLoading(true);try{setProposal({key,text:(await onSuggest(corrected))??''});}finally{setLoading(false);}}
  return <fieldset disabled={disabled||loading} className="space-y-3 rounded border p-3"><legend>{ui('Review speaker correction')}</legend>
    <p>{ui('The original stays unchanged. Correct the speaker and review the entire revised text before applying.')}</p>
    <TranscriptTurns turns={corrected} onSpeakerChange={(i,s)=>update(changeRole(turns,fork,{index:i,speaker:s,participant:undefined}))}
      onParticipantChange={(i,p)=>update(changeRole(turns,fork,{index:i,speaker:corrected[i].speaker,participant:p}))}/>
    <div className="grid gap-3 md:grid-cols-2">
      <label>{ui('Original edited note (read only)')}<textarea className="block w-full rounded border p-2" rows={9} readOnly value={original}/></label>
      <label>{ui('Revised note for review')}<textarea className="block w-full rounded border p-2" rows={9} maxLength={100000} value={edited} onChange={e=>update({...fork,edited:e.target.value})}/></label>
    </div>
    {onSuggest&&<Button type="button" variant="outline" disabled={!fork.changes.length} onClick={()=>void suggest()}>{ui('Generate a comparison only')}</Button>}
    {suggestion&&<label className="block">{ui('AI comparison (not applied)')}<textarea className="block w-full" readOnly rows={5} value={suggestion}/></label>}
    <Button type="button" variant="outline" onClick={()=>setCompared(key)} disabled={!fork.changes.length||!edited.trim()}>{ui('Compare corrected version')}</Button>
    {diff&&<><div className="max-h-48 overflow-auto whitespace-pre-wrap">{edited===original?<p>{ui('Note wording is unchanged; attribution will change.')}</p>:
      original.split('\n').length*edited.split('\n').length<=80000?diffLines(original,edited).filter(op=>op.type!=='same').map((op,i)=><div key={i}>{op.type==='add'?'+ ':'− '}{op.text}</div>):<p>{ui('Review the full texts side by side above.')}</p>}</div>
      <label className="block"><input type="checkbox" checked={confirm} onChange={e=>setConfirmation(e.target.checked?key:'')}/> {ui('I checked the speaker changes and this exact revised note.')}</label></>}
    {confirm&&!canApply&&<p role="status">{ui('Waiting for the reviewed correction to be saved.')}</p>}
    <Button type="button" disabled={!canApply||!diff||!confirm||!fork.changes.length||!edited.trim()} onClick={onApply}>{ui('Apply reviewed correction')}</Button>{' '}
    <Button type="button" variant="outline" onClick={onCancel}>{ui('Cancel correction and keep original')}</Button>
  </fieldset>;
}
