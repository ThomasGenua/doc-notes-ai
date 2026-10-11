import { lazy, Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
const Pdf = lazy(() => import('./OriginalPdfForms').then(m => ({ default: m.OriginalPdfForms })));
const Intake = lazy(() => import('./VisitIntakeReview').then(m => ({ default: m.VisitIntakeReview })));
const Medications = lazy(() => import('./MedicationComparisonPanel').then(m => ({ default: m.MedicationComparisonPanel })));
const Chart = lazy(() => import('./ChartQuestionPanel').then(m => ({ default: m.ChartQuestionPanel })));
const Results = lazy(() => import('./ResultFollowthroughPanel').then(m => ({ default: m.ResultFollowthroughPanel })));
export function ConnectedClinicalWorkflows({ patientId }: { patientId: string }) {
  const { user } = useAuth(); const [selected, setSelected] = useState('intake');
  const tabs = [['intake','Pre-visit intake'],['pdf','Original PDF forms'],['medications','Medication comparison'],['chart','Ask this chart'],['results','Results follow-up']];
  return <div className="space-y-4"><nav aria-label="Clinical workflow" className="flex flex-wrap gap-2">{tabs.map(([id, title]) => <Button key={id} variant={selected === id ? 'default' : 'outline'} aria-pressed={selected === id} onClick={() => setSelected(id)}>{title}</Button>)}</nav>
    <Suspense fallback={<p role="status">Loading workflow…</p>}><div key={`${user?.id}:${patientId}:${selected}`}>
      {selected === 'intake' && <Intake patientId={patientId} />}{selected === 'pdf' && <Pdf patientId={patientId} />}{selected === 'medications' && <Medications patientId={patientId} />}{selected === 'chart' && <Chart patientId={patientId} />}{selected === 'results' && <Results patientId={patientId} />}
    </div></Suspense>
  </div>;
}
