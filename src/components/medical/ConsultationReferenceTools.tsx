import {useUiTranslation} from '@/hooks/useUiTranslation';
import {lazy,Suspense,useState} from 'react';
import {OntarioDrugCoverage} from './OntarioDrugCoverage';
import {ConsultationCalculators} from './ConsultationCalculators';
import {CanadianGuidelineComparison} from './CanadianGuidelineComparison';
const Research=lazy(()=>import('./ResearchWorkbench').then(m=>({default:m.ResearchWorkbench})));

/** Keyed by the parent to one visit. Chart text and identity are never query inputs. */
export function ConsultationReferenceTools({note,onInsert}:{note:string;onInsert:((text:string)=>void)|null}){
  const ui=useUiTranslation();
  const [activated,setActivated]=useState(false),[researchOpened,setResearchOpened]=useState(false);
  return <details className="space-y-2 rounded-lg border bg-card p-3" onToggle={e=>{if(e.currentTarget.open)setActivated(true);}}>
    <summary className="cursor-pointer font-semibold">{ui("Consultation tools: coverage, evidence and calculators")}</summary>
    {activated&&<><OntarioDrugCoverage/><CanadianGuidelineComparison/><ConsultationCalculators note={note} onInsert={onInsert}/>
      <details className="rounded border p-3" onToggle={e=>{if(e.currentTarget.open)setResearchOpened(true);}}>
        <summary className="cursor-pointer font-medium">{ui("Look up evidence and assess its strength")}</summary>
        {researchOpened&&<Suspense fallback={<p role="status">{ui("Loading research tools…")}</p>}><Research standalone scope="consult-general-research" showGuidance={false}/></Suspense>}
      </details></>}
  </details>;
}
