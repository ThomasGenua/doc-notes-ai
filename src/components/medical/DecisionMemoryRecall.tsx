import {lazy,Suspense,useState} from 'react';
import {useUiTranslation} from '@/hooks/useUiTranslation';
const Workspace=lazy(()=>import('./CareCaseWorkspace').then(m=>({default:m.CareCaseWorkspace})));
/** Explicit load at the next chart visit; nothing is copied into a note or model. */
export function DecisionMemoryRecall({patientId}:{patientId:string}) {
  const ui=useUiTranslation(),[opened,setOpened]=useState(false);
  return <details className="rounded border p-4 space-y-3" onToggle={e=>{if(e.currentTarget.open)setOpened(true);}}>
    <summary>{ui('Decisions to revisit')}</summary>
    {opened&&<Suspense fallback={<p>{ui('Loading workflow…')}</p>}><Workspace patientId={patientId} kind="decision"/></Suspense>}
  </details>;
}
