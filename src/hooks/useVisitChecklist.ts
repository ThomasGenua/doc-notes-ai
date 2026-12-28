import { useState } from 'react';
import { useUiTranslation } from './useUiTranslation';
import type { Specialty, ReviewCue } from '@/lib/specialtyReview';

export function useVisitChecklist(template?: string | null) {
  const ui = useUiTranslation();
  const names = {
    procedure: ui('Procedure review'),
    dermatology: ui('Dermatology'),
    endocrine: ui('Endocrinology'),
    family: ui('Family medicine'),
    psych: ui('Psychiatry consultation'),
    cardio: ui('Cardiology / internal medicine consult'),
    child: ui('Pediatrics / well-child visit'),
    emergency: ui('Emergency / urgent care'),
  };
  const labels: Record<ReviewCue, string> = {
    consent: ui('Consent and alternatives'),
    technique: ui('Site and technique'),
    complications: ui('Complications and aftercare'),
    lesion: ui('Appearance and distribution'),
    monitoring: ui('Monitoring'),
    concern: ui('Reason for visit'),
    medicines: ui('Medications'),
    plan: ui('Follow-up'),
    mental: ui('Mental status'),
    safety: ui('Safety discussion'),
    collateral: ui('Collateral history'),
    heart: ui('Cardiac measurements'),
    function: ui('Symptoms and function'),
    growth: ui('Growth and development'),
    prevention: ui('Prevention and screening'),
    disposition: ui('Disposition'),
    tests: ui('Investigations'),
    precautions: ui('Return precautions'),
  };
  const [mode, change] = useState<Specialty>(() => {
    const storedNames: Record<string, Specialty> = {
      'Psychiatry consultation': 'psych',
      'Mental health visit': 'psych',
      'Cardiology / internal medicine consult': 'cardio',
      'Emergency / urgent care': 'emergency',
      'Pediatrics / well-child visit': 'child',
      'Pediatric visit': 'child',
      'Well-baby visit': 'child',
    };
    if (template && Object.prototype.hasOwnProperty.call(storedNames, template)) return storedNames[template];
    if (template === ui('Pediatric visit') || template === ui('Well-baby visit')) return 'child';
    if (template === ui('Mental health visit')) return 'psych';
    return (Object.keys(names) as Specialty[]).find((id) => template === names[id]) ?? 'family';
  });
  return { names, labels, mode, change };
}
