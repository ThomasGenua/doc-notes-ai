import type { ViewType } from '@/types/medical';
const TITLES: Partial<Record<ViewType, string>> = {
  dashboard: 'Today', 'voice-notes': 'Consultations', chat: 'AI Assistant',
  notes: 'Clinical Notes', 'note-detail': 'Clinical Note',
  'appointment-calendar': 'Schedule', 'daily-schedule': 'Schedule',
  'appointment-form': 'Appointment', 'drug-interactions': 'Drug Checker',
  'code-lookup': 'Clinical Code Lookup', calculators: 'Clinical Calculators',
  'patient-detail': 'Patient Chart',
};
/** View names only: patient names and other clinical content stay out of tabs. */
export function viewTitle(view: ViewType): string {
  return TITLES[view] ?? view.split('-').map(word => word[0].toUpperCase() + word.slice(1)).join(' ');
}
