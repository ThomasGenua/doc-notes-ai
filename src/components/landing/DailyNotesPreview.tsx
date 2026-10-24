import { Check, Clock3, FileText, Mic } from 'lucide-react';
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
  return <div className="overflow-hidden rounded-3xl border border-border bg-card p-5 shadow-2xl"><div className="mb-5 flex items-center justify-between"><div><p className="text-xs uppercase tracking-[.18em] text-muted-foreground">{fr ? 'Aujourd’hui' : 'Today'}</p><h2 className="text-xl font-semibold">{fr ? 'Visites et notes' : 'Visits & notes'}</h2></div><span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">4 {fr ? 'visites' : 'visits'}</span></div><div className="space-y-3">{visits.map((visit, index) => <div key={visit[0]} className="animate-fade-in flex items-center gap-3 rounded-2xl border border-border/70 bg-background p-3" style={{ animationDelay: `${index * 160}ms` }}><span className="w-12 text-xs text-muted-foreground">{visit[0]}</span><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10">{index < 2 ? <FileText className="h-4 w-4 text-primary" /> : index === 2 ? <Mic className="h-4 w-4 animate-pulse text-primary" /> : <Clock3 className="h-4 w-4" />}</span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{visit[1]}</span><span className="block truncate text-xs text-muted-foreground">{visit[2]}</span></span><span className="flex items-center gap-1 text-xs text-muted-foreground">{index < 2 && <Check className="h-3.5 w-3.5 text-primary" />}{visit[3]}</span></div>)}</div><div className="mt-4 flex items-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm text-primary-foreground"><Mic className="h-4 w-4 animate-pulse" />{fr ? 'GPTDoc structure la visite en note clinique…' : 'GPTDoc is structuring the visit into a clinical note…'}</div></div>;
}
