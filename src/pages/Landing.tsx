import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { ArrowRight, AudioLines, CalendarDays, Check, ClipboardCheck, FileOutput, HeartPulse, Link2, ShieldCheck, UsersRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DailyNotesPreview } from '@/components/landing/DailyNotesPreview';
import { HeroProductTour } from '@/components/landing/HeroProductTour';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { publicSiteUrl } from '@/lib/publicSite';

function FloatingGreenDecor() {
  const icons = [
    { Icon: HeartPulse, className: 'left-[7%] top-[16%] h-9 w-9 animate-gptdoc-float' },
    { Icon: ShieldCheck, className: 'right-[10%] top-[22%] h-7 w-7 animate-gptdoc-float-slow' },
    { Icon: ClipboardCheck, className: 'left-[18%] bottom-[14%] h-8 w-8 animate-gptdoc-float-delayed' },
    { Icon: UsersRound, className: 'right-[16%] bottom-[20%] h-6 w-6 animate-gptdoc-float' },
    { Icon: CalendarDays, className: 'left-[46%] top-[10%] h-5 w-5 animate-gptdoc-float-slow' },
    { Icon: FileOutput, className: 'right-[38%] top-[58%] h-7 w-7 animate-gptdoc-float-delayed' },
  ] as const;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {icons.map(({ Icon, className }, index) => (
        <Icon key={index} className={`absolute text-white/25 ${className}`} strokeWidth={1.25} />
      ))}
    </div>
  );
}

export default function Landing() {
  const { language } = useLanguage();
  const fr = language === 'fr';
  const workflowCards: Array<{ icon: typeof Link2; title: string }> = [
    { icon: Link2, title: fr ? 'Compatible avec vos flux' : 'Fits existing workflows' },
    { icon: ClipboardCheck, title: fr ? 'Notes prêtes à réviser' : 'Review-ready notes' },
    { icon: UsersRound, title: fr ? 'Cabinet, clinique, hôpital' : 'Clinic, practice, hospital' },
    { icon: ShieldCheck, title: fr ? 'Contrôle du médecin' : 'Doctor stays in control' },
  ];
  const capabilities = [
    [AudioLines, fr ? 'Documentez pendant la visite' : 'Document while you visit', fr ? 'Enregistrer → Transcrire → Générer → Réviser → Finaliser. GPTDoc transforme la conversation clinique en une note structurée que le médecin contrôle.' : 'Record → Transcribe → Generate → Review → Finalize. GPTDoc turns the clinical conversation into a structured note that remains under the doctor’s control.'],
    [CalendarDays, fr ? 'Gérez votre journée' : 'Run the clinical day', fr ? 'Réunissez rendez-vous, tâches, rappels, résultats et notes en attente.' : 'Keep appointments, tasks, reminders, results, and unfinished notes in one daily view.'],
    [HeartPulse, fr ? 'Décidez avec plus de contexte' : 'Decide with better context', fr ? 'Consultez les médicaments, interactions, tendances vitales, calculateurs et données probantes.' : 'Review medications, interactions, vital trends, calculators, and cited clinical evidence.'],
    [FileOutput, fr ? 'Prêt pour l’intégration DME' : 'EMR Integration Ready', fr ? 'GPTDoc est conçu pour se connecter aux DME canadiens, notamment OSCAR Pro et TELUS Health EMR. Aucune intégration DME n’est encore en production.' : 'GPTDoc is built with EMR integration in mind and is designed to connect with leading Canadian EMR systems, including OSCAR Pro and TELUS Health EMR. No EMR integration is live in production yet.'],
  ] as const;
  const monthly = fr
    ? ['Documentation clinique IA', 'Enregistrement et transcription', 'Notes structurées à réviser', 'Historique des consultations', 'Vérification professionnelle']
    : ['AI clinical documentation', 'Consultation recording and transcription', 'Structured notes to review and finalize', 'Consultation history', 'Professional verification'];
  const yearly = fr
    ? ['Tout le forfait mensuel', 'Économisez 100 $ CAD vs mensuel', 'Accès prioritaire au soutien']
    : ['Everything in monthly', 'Save CAD $100 vs monthly', 'Priority support'];
  const pricingPlans = [
    { name: fr ? 'Mensuel' : 'Monthly', price: 'CAD $50', interval: fr ? '/ mois' : '/ month', items: monthly },
    { name: fr ? 'Annuel' : 'Annual', price: 'CAD $500', interval: fr ? '/ an' : '/ year', items: yearly },
  ];
  return <PublicShell>
    <Helmet><title>GPTDoc — AI clinical documentation for doctors</title><meta name="description" content="Record, transcribe, generate, review and finalize clinical notes with an AI documentation copilot built for doctors." /><link rel="canonical" href={publicSiteUrl('/')} /></Helmet>
    <main>
      <section className="overflow-hidden px-4 py-20 sm:px-6 lg:py-28"><div className="mx-auto grid max-w-7xl items-center gap-14 lg:grid-cols-2"><div className="text-center lg:text-left"><h1 className="text-4xl font-bold leading-tight sm:text-6xl"><span className="block">{fr ? 'Moins de documentation,' : 'Less Documentation,'}</span><span className="block text-primary">{fr ? 'Plus de patients' : 'More Patients'}</span></h1><p className="mx-auto mt-6 max-w-xl text-lg leading-8 text-muted-foreground lg:mx-0">{fr ? 'GPTDoc aide les médecins en pratique privée, en clinique et à l’hôpital à saisir les visites, préparer les notes et gérer leur journée, sans remplacer leur DME.' : 'GPTDoc helps doctors in private practice, clinics, and hospitals capture visits, prepare notes, and manage the day, without replacing their EMR.'}</p><div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row lg:justify-start"><Button size="lg" asChild><Link to="/auth?mode=signup">{fr ? 'Créer un compte' : 'Create account'}<ArrowRight className="ml-2 h-5 w-5" /></Link></Button><Button size="lg" variant="outline" asChild><Link to="/how-it-works">{fr ? 'Voir le fonctionnement' : 'See how it works'}</Link></Button></div><p className="mt-4 text-sm text-muted-foreground">{fr ? 'Abonnement requis. Nous visons à examiner la vérification professionnelle sous cinq jours ouvrables.' : 'Paid subscription required. We aim to review professional verification within 5 business days.'}</p></div><HeroProductTour /></div></section>
      <section className="relative overflow-hidden px-4 py-20 sm:px-6 bg-[hsl(174,45%,18%)] text-white"><FloatingGreenDecor /><div className="relative z-10"><div className="mx-auto max-w-7xl"><div className="max-w-2xl"><p className="text-sm font-semibold uppercase tracking-[.18em] text-primary">{fr ? 'Votre travail clinique, réuni' : 'Your clinical work, brought together'}</p><h2 className="mt-3 text-3xl font-bold sm:text-4xl">{fr ? 'De la conversation à la note finalisée' : 'From patient conversation to finished note'}</h2></div><div className="mt-10 grid gap-4 md:grid-cols-2">{capabilities.map(([Icon,title,text]) => <Card key={title} className="bg-white text-slate-900 shadow-sm border-0"><CardContent className="flex gap-4 p-6"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10"><Icon className="h-5 w-5 text-primary" /></div><div><h3 className="text-lg font-semibold text-slate-900">{title}</h3><p className="mt-2 text-sm leading-6 text-slate-600">{text}</p></div></CardContent></Card>)}</div></div></div></section>
      <section className="px-4 py-20 sm:px-6"><div className="mx-auto grid max-w-7xl items-center gap-12 lg:grid-cols-2"><div><p className="text-sm font-semibold uppercase tracking-[.18em] text-primary">{fr ? 'Mobile et interopérable' : 'Mobile and interoperable'}</p><h2 className="mt-3 text-3xl font-bold sm:text-4xl">{fr ? 'Continuez à travailler, quel que soit votre DME' : 'Keep moving, whatever EMR you use'}</h2><p className="mt-5 text-lg text-muted-foreground">{fr ? 'Utilisez GPTDoc dans un cabinet privé, entre les services d’un hôpital ou en déplacement. Préparez le travail clinique, puis transférez le résultat vers le système officiel de votre organisation.' : 'Use GPTDoc in private practice, between hospital services, or on the move. Prepare the clinical work, then hand the result to your organization’s official system of record.'}</p><Button className="mt-7" variant="outline" asChild><Link to="/features">{fr ? 'Explorer toutes les fonctions' : 'Explore every feature'}<ArrowRight className="ml-2 h-4 w-4" /></Link></Button></div><div className="grid gap-4 sm:grid-cols-2">{workflowCards.map(({ icon: Icon, title })=><div key={title} className="rounded-2xl border border-border bg-white text-slate-900 p-6"><Icon className="h-6 w-6 text-primary"/><p className="mt-4 font-semibold">{title}</p></div>)}</div></div></section>
      <section className="border-y border-border bg-muted/25 px-4 py-20 sm:px-6"><div className="mx-auto grid max-w-7xl items-center gap-12 lg:grid-cols-[.8fr_1.2fr]"><div><p className="text-sm font-semibold uppercase tracking-[.18em] text-primary">{fr ? 'Une journée clinique claire' : 'A clear clinical day'}</p><h2 className="mt-3 text-3xl font-bold sm:text-4xl">{fr ? 'Voyez les visites et les notes qui nécessitent votre attention' : 'See every visit and note that needs your attention'}</h2><p className="mt-5 text-muted-foreground">{fr ? 'Suivez les notes transcrites, celles qui sont prêtes à être révisées et le travail encore en cours depuis une seule vue.' : 'Track transcribed notes, review-ready drafts, and work still in progress from one focused view.'}</p></div><DailyNotesPreview /></div></section>
      <section className="relative overflow-hidden px-4 py-20 sm:px-6 bg-[hsl(174,45%,18%)] text-white"><FloatingGreenDecor /><div className="relative z-10"><div className="mx-auto max-w-4xl text-center"><h2 className="text-3xl font-bold sm:text-4xl text-white">{fr ? 'Des tarifs simples' : 'Simple pricing'}</h2><p className="mt-3 text-white/75">{fr ? 'Choisissez mensuel ou annuel.' : 'Choose monthly or annual.'}</p><div className="mt-10 grid gap-6 text-left md:grid-cols-2">{pricingPlans.map(({name,price,interval,items},i)=><Card key={name} className={`bg-white text-slate-900 shadow-sm ${i?'border-primary border-2':''}`}><CardContent className="p-7"><h3 className="text-xl font-semibold">{name}</h3><div className="mt-4"><span className="text-4xl font-bold">{price}</span>{interval && <span className="text-slate-500"> {interval}</span>}</div><ul className="my-7 space-y-3">{items.map(item=><li key={item} className="flex gap-2 text-sm"><Check className="h-5 w-5 shrink-0 text-primary"/>{item}</li>)}</ul><Button className="w-full" variant={i?'default':'outline'} asChild><Link to="/auth?mode=signup">{fr?'Commencer':'Get started'}</Link></Button></CardContent></Card>)}</div></div></div></section>
      <section className="px-4 py-20 text-center sm:px-6"><h2 className="text-3xl font-bold">{fr ? 'Prêt à alléger votre prochaine journée clinique?' : 'Ready for a lighter clinical day?'}</h2><p className="mx-auto mt-4 max-w-2xl text-muted-foreground">{fr ? 'Créez votre compte de médecin et commencez pendant que nous vérifions vos renseignements professionnels.' : 'Create your account, subscribe, then use GPTDoc while we review your professional credentials.'}</p><Button className="mt-7" size="lg" asChild><Link to="/auth?mode=signup">{fr?'Créer un compte':'Create your account'}<ArrowRight className="ml-2 h-5 w-5"/></Link></Button></section>
    </main>
  </PublicShell>;
}
