import {useUiTranslation} from '@/hooks/useUiTranslation';
import type {EapFollowup} from '@/lib/api/database.types';
import type {CareSource} from '@/lib/careCases';
export const eapStateLabels={preparing:'Preparing (not submitted)',submitted:'Submitted externally — receipt recorded',information:'Further information requested',approved:'Approved per Ministry letter','not-approved':'Not approved per Ministry letter'};
const states=eapStateLabels;
export const initialEap=(din='',product=''):EapFollowup=>({din,product,status:'preparing',nextAction:'',recordedOn:null,externalRef:'',letterId:null,quote:'',expiresOn:null,renewOn:null});
export function EapFollowupFields({value:v,onChange,sources,existing}:{value:EapFollowup;onChange:(v:EapFollowup)=>void;sources:CareSource[];existing:boolean}){
  const ui=useUiTranslation(),patch=(u:Partial<EapFollowup>)=>onChange({...v,...u});
  return <fieldset className="space-y-2 border p-2"><legend>{ui('Ontario drug coverage follow-up')}</legend>
    <p>{ui('You own this follow-up. Record external events only. No Ministry submission or status synchronization.')}</p>
    <label className="block">{ui('Product identifier (DIN, PIN or NPN)')}<input value={v.din} disabled={existing} maxLength={8} onChange={e=>patch({din:e.target.value})}/></label>
    <label className="block">{ui('Verified product, strength and form')}<input value={v.product} maxLength={240} onChange={e=>patch({product:e.target.value})}/></label>
    <label className="block">{ui('Recorded coverage status')}<select value={v.status} onChange={e=>patch({status:e.target.value as EapFollowup['status'],recordedOn:null,externalRef:'',letterId:null,quote:'',expiresOn:null,renewOn:null})}>{(Object.keys(states) as (keyof typeof states)[]).map(k=><option key={k} value={k}>{ui(states[k])}</option>)}</select></label>
    <label className="block">{ui('Next action')}<input maxLength={500} value={v.nextAction} onChange={e=>patch({nextAction:e.target.value})}/></label>
    {v.status!=='preparing'&&<label className="block">{ui('Actual external event date')}<input type="date" value={v.recordedOn??''} onChange={e=>patch({recordedOn:e.target.value||null})}/></label>}
    {v.status==='submitted'&&<label className="block">{ui('External submission reference')}<input value={v.externalRef} maxLength={160} onChange={e=>patch({externalRef:e.target.value})}/></label>}
    {['information','approved','not-approved'].includes(v.status)&&<>
      <label className="block">{ui('Reviewed Ministry letter (link the document below first)')}<select value={v.letterId??''} onChange={e=>patch({letterId:e.target.value||null,quote:''})}><option value="">{ui('Choose a source')}</option>{sources.filter(s=>s.kind==='document').map(s=><option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
      <label className="block">{ui('Exact passage supporting this status')}<textarea maxLength={1200} value={v.quote} onChange={e=>patch({quote:e.target.value})}/></label></>}
    {v.status==='approved'&&<><label className="block">{ui('Expiry in the approval letter')}<input type="date" value={v.expiresOn??''} onChange={e=>patch({expiresOn:e.target.value||null})}/></label>
      <label className="block">{ui('Renewal reminder (optional)')}<input type="date" value={v.renewOn??''} onChange={e=>patch({renewOn:e.target.value||null})}/></label></>}
  </fieldset>;
}
