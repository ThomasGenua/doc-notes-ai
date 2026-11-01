import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, FileText, HeartPulse } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { publicSiteUrl } from '@/lib/publicSite';

export default function Features() {
  const { language } = useLanguage(); const fr = language === 'fr';
  const groups = [
    { icon: FileText, title: fr ? 'Documentation clinique' : 'Clinical documentation', items: fr ? ['Enregistrement avec consentement', 'Transcription et brouillons SOAP', 'Révision et approbation par le clinicien', 'Copie ou téléchargement pour classement manuel'] : ['Recording with consent', 'Transcription and SOAP drafts', 'Clinician review and approval', 'Copy or download for manual filing'] },
    { icon: CalendarDays, title: fr ? 'La journée clinique' : 'The clinical day', items: fr ? ['Patients et notes', 'Rendez-vous et calendrier', 'Signes vitaux', 'Notes à terminer'] : ['Patients and notes', 'Appointments and calendar', 'Vitals', 'Unfinished notes'] },
  ];
  return <PublicShell><Helmet><title>Features — GPTDoc</title><link rel="canonical" href={publicSiteUrl('/features')} /></Helmet><main className="px-4 py-20 sm:px-6"><div className="mx-auto max-w-7xl"><div className="max-w-3xl"><p className="text-sm font-semibold uppercase tracking-[.18em] text-primary">{fr?'Fonctionnalités':'Features'}</p><h1 className="mt-3 text-4xl font-bold sm:text-5xl">{fr?'Les outils d’une journée clinique moderne':'The tools behind a modern clinical day'}</h1><p className="mt-5 text-lg text-muted-foreground">{fr?'Un compagnon de documentation destiné d’abord à l’Ontario. La vérification d’interactions entre deux médicaments, le suivi OHIP et l’intégration DME en production ne sont pas disponibles. La recherche de données probantes ne fait pas partie de l’espace de lancement. Certains écrans restent en anglais.':'An Ontario-first documentation companion. Two-drug interaction checking, OHIP billing tracking, and live EMR integration are not available. Cited evidence search is not part of the enabled launch workspace. Some interface screens remain in English.'}</p></div><div className="mt-12 grid gap-5 md:grid-cols-2">{groups.map(({icon:Icon,title,items})=><section key={title} className="rounded-2xl border border-border bg-card p-6"><div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10"><Icon className="h-5 w-5 text-primary" /></span><h2 className="text-xl font-semibold">{title}</h2></div><ul className="mt-5 grid gap-3 text-sm text-muted-foreground sm:grid-cols-2">{items.map(item=><li key={item} className="flex gap-2"><HeartPulse className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{item}</li>)}</ul></section>)}</div><Button className="mt-10" size="lg" asChild><Link to="/auth?mode=signup">{fr?'Créer un compte':'Create an account'}<ArrowRight className="ml-2 h-5 w-5" /></Link></Button></div></main></PublicShell>;
}
