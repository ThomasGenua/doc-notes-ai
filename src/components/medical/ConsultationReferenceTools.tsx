import {useUiTranslation} from '@/hooks/useUiTranslation';
import {lazy,Suspense,useState} from 'react';
import type {ResourceRegion} from '@/lib/workspaceRegion';
import type {ProvinceCode} from '@/lib/provinces';
import {RegionalReferences} from './RegionalReferences';
import {OntarioDrugCoverage} from './OntarioDrugCoverage';
import type {CoverageChart} from '@/lib/coveragePaperwork';
import {ConsultationCalculators} from './ConsultationCalculators';
import {CanadianGuidelineComparison} from './CanadianGuidelineComparison';
const Research=lazy(()=>import('./ResearchWorkbench').then(m=>({default:m.ResearchWorkbench})));
const VisitGuidance=lazy(()=>import('./AskCanadianGuidance').then(m=>({default:m.AskCanadianGuidance})));
const ProtocolLookup=lazy(()=>import('./ClinicProtocolLookup').then(m=>({default:m.ClinicProtocolLookup})));

/** Keyed by the parent to one visit. Chart text and identity are never query inputs. */
export function ConsultationReferenceTools({note,onInsert,chart,region,province}:{region:ResourceRegion;province:ProvinceCode|null;note:string;onInsert:((text:string)=>void)|null;chart?:CoverageChart}){
  const ui=useUiTranslation();
  const [activated,setActivated]=useState(false),[researchOpened,setResearchOpened]=useState(false);
  const [protocolOpen,setProtocolOpen]=useState(false);
  return <details className="space-y-2 rounded-lg border bg-card p-3" onToggle={e=>{if(e.currentTarget.open)setActivated(true);}}>
    <summary className="cursor-pointer font-semibold">{ui("Consultation tools: coverage, evidence and calculators")}</summary>
    {activated&&<>{region === 'CA' && province === 'ON' && <OntarioDrugCoverage chart={chart}/>}
      {region === 'CA' ? <CanadianGuidelineComparison/> : <RegionalReferences region={region}/>}<ConsultationCalculators note={note} onInsert={onInsert}/>
      {region === 'CA' && <Suspense fallback={<p role="status">{ui('Loading…')}</p>}><VisitGuidance standalone={false} visit={province === 'ON'}/></Suspense>}
      <details className="space-y-2 rounded border p-3" onToggle={e=>setProtocolOpen(e.currentTarget.open)}><summary>{ui('What does our clinic do here?')}</summary>
        {protocolOpen&&<Suspense fallback={<p role="status">{ui('Loading…')}</p>}><ProtocolLookup ontario={region === 'CA' && province === 'ON'}/></Suspense>}</details>
      <details className="rounded border p-3" onToggle={e=>{if(e.currentTarget.open)setResearchOpened(true);}}>
        <summary className="cursor-pointer font-medium">{ui("Look up evidence and assess its strength")}</summary>
        {researchOpened&&<Suspense fallback={<p role="status">{ui("Loading research tools…")}</p>}><Research standalone region={region} province={province} scope="consult-general-research" showGuidance={false}/></Suspense>}
      </details></>}
  </details>;
}
