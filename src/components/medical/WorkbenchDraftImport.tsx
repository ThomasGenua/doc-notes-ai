import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {useAuth} from '@/hooks/useAuth';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {useWorkflowClient} from '@/lib/connectedWorkflows';
import type {WorkbenchEditorSeed} from '@/lib/clinicalWorkbench';
interface Props {seed:WorkbenchEditorSeed;patientId:string;empty:boolean;busy?:boolean;onApply:(text:string)=>void}
export function WorkbenchDraftImport(props:Props){const {user}=useAuth();return props.seed.ownerId===user?.id?<Import key={JSON.stringify([user.id,props.seed,props.patientId])} {...props}/>:null;}
function Import(props:Props){
  const ui=useUiTranslation(),client=useWorkflowClient('workbench-editor-import');
  const [text,setText]=useState(''),[confirmed,setConfirmed]=useState(false),[used,setUsed]=useState(false);
  const current=useRef(props);current.current=props;
  const ready=props.patientId===props.seed.patientId&&props.empty&&!props.busy&&!used;
  const {ownerId:_owner,...reference}=props.seed;
  async function read(apply=false){
    const expected=text;setText('');setConfirmed(false);
    const result=await client.run<{text:string}>('workbench/editor-draft',{...reference,confirmed:true});
    const latest=current.current;if(!result||!latest.empty||latest.busy||latest.patientId!==latest.seed.patientId)return;
    if(apply){if(result.text!==expected)return;latest.onApply(result.text);setUsed(true);}
    else {setText(result.text);setConfirmed(false);}
  }
  return <section className="space-y-2 rounded border p-3" aria-label={ui('Import reviewed workbench draft')}>
    <h3>{ui('Import reviewed workbench draft')}</h3><p>{ui('This creates an independent unsigned draft. Later source corrections do not recall copied editor text. Review again before signing or release.')}</p>
    {!ready&&!used&&<p>{ui('Choose the same patient and a blank destination. Existing text will not be overwritten.')}</p>}
    {used?<p role="status">{ui('Added to unsaved draft — review before saving')}</p>:<>
      <Button type="button" variant="outline" disabled={!ready||client.busy} onClick={()=>void read()}>{ui('Preview current draft')}</Button>
      {ready&&text&&<><pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words" translate="no">{text}</pre>
        <label className="block"><input type="checkbox" disabled={client.busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{ui('I reviewed this exact saved version and patient identity. Continue?')}</label>
        <Button type="button" disabled={!confirmed||client.busy} onClick={()=>void read(true)}>{ui('Insert into blank editor')}</Button></>}
    </>}{client.error&&<p role="alert" lang="en">{client.error}</p>}
  </section>;
}
