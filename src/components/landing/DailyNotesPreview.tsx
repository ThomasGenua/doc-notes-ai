import { Check, Clock3, FileText, Mic, PenLine } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';

export function DailyNotesPreview() {
  const { language } = useLanguage();
  const fr = language === 'fr';
  const visits = [
    ['08:30', 'M. Laurent', fr ? 'Suivi de l’hypertension' : 'Hypertension follow-up', fr ? 'Note approuvée' : 'Note approved'],
    ['10:00', 'A. Chen', fr ? 'Résultats de laboratoire' : 'Lab review', fr ? 'Brouillon prêt' : 'Draft ready'],
    ['11:15', 'S. Williams', fr ? 'Consultation respiratoire' : 'Respiratory consult', fr ? 'Transcription en cours' : 'Transcribing now'],
    ['13:30', 'R. Singh', fr ? 'Examen annuel' : 'Annual physical', fr ? 'À venir' : 'Upcoming'],
  ];

  return (
    <div data-reveal="notes" className="min-w-0 rounded-3xl border bg-card p-4 shadow-elevated sm:p-6">
      <div className="mb-5 flex items-center justify-between gap-3">
        <div>
          <p className="eyebrow text-muted-foreground">{fr ? 'Exemple de journée' : 'Illustrative day'}</p>
          <h2 className="text-2xl font-semibold">{fr ? 'Visites et notes' : 'Visits & notes'}</h2>
        </div>
        <span className="rounded-full bg-sun-wash px-3 py-1 text-xs font-medium text-sun-ink">4 {fr ? 'visites' : 'visits'}</span>
      </div>
      <ul className="landing-stagger space-y-2">
        {visits.map(([time, name, reason, status], index) => {
          const Icon = [FileText, FileText, Mic, Clock3][index];
          const tone = ['tone-mint', 'tone-violet', 'tone-coral', 'tone-sun'][index];
          const advances = index === 1;
          return (
            <li key={time} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 rounded-2xl border bg-background p-3 sm:grid-cols-[auto_auto_minmax(0,1fr)_auto]">
              <span className="text-xs tabular-nums text-muted-foreground">{time}</span>
              <span className={`icon-chip hidden size-9 sm:inline-flex ${tone}`}><Icon className="size-4" aria-hidden="true" /></span>
              <span className="min-w-0"><span className="block text-sm font-semibold">{name}</span><span className="block text-xs text-muted-foreground">{reason}</span></span>
              <span className="visit-status col-start-2 sm:col-start-auto">
                {advances && <span className="sr-only">{fr ? 'Brouillon prêt, puis prêt à signer' : 'Draft ready, then ready to sign'}</span>}
                <span aria-hidden={advances || undefined} className={`visit-pill ${tone} ${advances ? 'visit-draft' : ''}`}>
                  {index < 2 && <Check className="size-3.5" aria-hidden="true" />}{status}
                </span>
                {advances && <span aria-hidden="true" className="visit-pill visit-ready tone-mint">
                  <PenLine className="size-3.5" />{fr ? 'Prêt à signer' : 'Ready to sign'}
                </span>}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex items-center gap-2 rounded-xl bg-mint-wash px-4 py-3 text-sm font-medium text-mint-ink">
        <Mic className="size-4 shrink-0" aria-hidden="true" />
        {fr ? 'GPTDoc structure la visite en note clinique…' : 'GPTDoc is structuring the visit into a clinical note…'}
      </div>
    </div>
  );
}
