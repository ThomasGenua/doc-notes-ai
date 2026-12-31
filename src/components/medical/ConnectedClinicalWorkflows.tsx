import { lazy, Suspense } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useGuardedState } from '@/hooks/useGuardedState';
import type { WorkbenchEditorSeed } from '@/lib/clinicalWorkbench';
const Pdf = lazy(() => import('./OriginalPdfForms').then(m => ({ default: m.OriginalPdfForms })));
const Intake = lazy(() => import('./VisitIntakeReview').then(m => ({ default: m.VisitIntakeReview })));
const Medications = lazy(() => import('./MedicationComparisonPanel').then(m => ({ default: m.MedicationComparisonPanel })));
const Chart = lazy(() => import('./ChartQuestionPanel').then(m => ({ default: m.ChartQuestionPanel })));
const ResultChecks = lazy(() => import('./ResultChecks').then(m => ({ default: m.ResultChecks })));
const Results = lazy(() => import('./ResultFollowthroughPanel').then(m => ({ default: m.ResultFollowthroughPanel })));
const Expected = lazy(() => import('./ExpectedResultsPanel').then(m=>({default:m.ExpectedResultsPanel})));
const Care = lazy(() => import('./CareCaseWorkspace').then(m=>({default:m.CareCaseWorkspace})));
const Practice = lazy(() => import('./PracticeWorkPanel').then(m=>({default:m.PracticeWorkPanel})));
const Workbench = lazy(() => import('./ClinicalWorkbench').then(m=>({default:m.ClinicalWorkbench})));
export function ConnectedClinicalWorkflows({ patientId,onOpenDraft }: { patientId: string;onOpenDraft?:(seed:WorkbenchEditorSeed)=>void }) {
  const { user } = useAuth(); const [selected, setSelected] = useGuardedState('intake');
  const ui=useUiTranslation();
  const tabs = [['intake','Pre-visit intake'],['pdf','Original PDF forms'],['medications','Medication comparison'],['chart','Ask this chart'],['results','Results follow-up'],['expected','Expected results register'],['discharge','Discharge follow-up'],['renewal','Renewal review'],['condition','Condition history'],['referral','Referral preparation'],['decision','Clinical decision memory'],['consultation','Specialist-answer review'],['discrepancy','Cross-record discrepancies'],['response','Treatment response review'],['eap','Ontario drug coverage follow-up'],['practice','Practice follow-through'],['workbench','Clinical workbench']];
  return <div className="space-y-4"><nav aria-label={ui('Clinical workflow')} className="flex flex-wrap gap-2">{tabs.map(([id, title]) => <Button key={id} variant={selected === id ? 'default' : 'outline'} aria-pressed={selected === id} onClick={() => {if(id!==selected)setSelected(id);}}>{ui(title)}</Button>)}</nav>
    <Suspense fallback={<p role="status">{ui('Loading workflow…')}</p>}><div key={`${user?.id}:${patientId}:${selected}`}>
      {selected==='practice'&&<Practice patientId={patientId}/>}
      {selected==='workbench'&&<Workbench patientId={patientId} onOpenDraft={onOpenDraft}/>}
      {selected === 'intake' && <Intake patientId={patientId} />}{selected === 'pdf' && <Pdf patientId={patientId} />}{selected === 'medications' && <Medications patientId={patientId} />}{selected === 'chart' && <Chart patientId={patientId} />}{selected === 'results' && <><ResultChecks patientId={patientId} /><Results patientId={patientId} /></>}{selected === 'expected' && <Expected patientId={patientId}/>}
      {(selected==='discharge'||selected==='renewal'||selected==='condition'||selected==='referral'||selected==='decision'||selected==='consultation'||selected==='discrepancy'||selected==='response'||selected==='eap')&&<Care patientId={patientId} kind={selected}/>}
    </div></Suspense>
  </div>;
}
