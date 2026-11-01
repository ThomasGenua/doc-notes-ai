import type { ViewType } from '@/types/medical';
const labels: Partial<Record<ViewType, string>> = {
  dashboard: 'Today', 'voice-notes': 'Consultations', notes: 'Clinical Notes', 'note-detail': 'Clinical Notes',
  chat: 'AI Assistant', 'daily-schedule': 'Schedule', 'appointment-calendar': 'Schedule', 'appointment-form': 'Appointment',
  'drug-interactions': 'Drug Checker', 'code-lookup': 'Clinical Code Lookup', calculators: 'Clinical Calculators',
  research: 'Research', reports: 'Reports', notifications: 'Notifications', settings: 'Settings',
  'security-settings': 'Security Settings', subscription: 'Subscription', 'day-closeout': 'Day Closeout',
};
/** Never include patient identifiers or clinical text in browser history/title. */
export function viewTitle(view: ViewType, newNote = false): string {
  const label = view === 'note-detail' && newNote ? 'New Clinical Note'
    : labels[view] ?? view.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
  return label + ' — GPTDoc';
}
