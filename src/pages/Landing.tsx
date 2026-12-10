import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { ArrowRight, AudioLines, CalendarDays, Check, ClipboardCheck, FileOutput, HeartPulse, Link2, ShieldCheck, UsersRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DailyNotesPreview } from '@/components/landing/DailyNotesPreview';
import { HeroProductTour } from '@/components/landing/HeroProductTour';
import { WorkflowMarquee } from '@/components/landing/WorkflowMarquee';
import { useLandingMotion } from '@/components/landing/useLandingMotion';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { trialCta, trialDurationFr, useTrialOffer } from '@/hooks/useTrialOffer';
import { publicSiteUrl } from '@/lib/publicSite';

import { SignalArt } from '@/components/SignalArt';

if (typeof document !== 'undefined' && document.fonts) {
  void Promise.allSettled([300, 400, 500, 600].map(weight => document.fonts.load(`${weight} 1em "Landing Poppins"`)));
}

const tones = ['tone-mint', 'tone-sun', 'tone-coral', 'tone-violet'];
const motifs = [
  'M1 24h9l5-12 7 26 9-33 7 24 6-14 5 9h15',
  'M8 32a16 16 0 0 1 32 0m-38 0a22 22 0 0 1 44 0m-50 0a28 28 0 0 1 56 0m-62 0a34 34 0 0 1 68 0',
  'M2 18q10-19 20 0t20 0 20 0m-60 10q10-19 20 0t20 0 20 0',
  'M5 31 25 11h22L27 31Zm17 0 20-20h22L44 31Z',
];

export default function Landing() {
  const { language } = useLanguage();
  const fr = language === 'fr';
  const days = useTrialOffer();
  const pricingCta = days ? trialCta(days, fr) : (fr ? 'Créer un compte' : 'Create account');
  const { main, heroVisible } = useLandingMotion(language);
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
  const pricingPlans = [
    {
      type: 'doctor', name: fr ? 'Médecins' : 'Doctors', monthly: 79, annual: 790,
      savings: fr ? 'Économisez 158 $ CAD par an' : 'Save CAD $158 per year',
      items: fr
        ? ['Scribe IA', 'Enregistrement et transcription des consultations', 'Notes structurées à réviser et à finaliser', 'Historique des consultations', 'Vérification professionnelle']
        : ['AI scribe', 'Consultation recording and transcription', 'Structured notes to review and finalize', 'Consultation history', 'Professional verification'],
    },
    {
      type: 'admin_staff', name: fr ? 'Personnel administratif' : 'Admin staff', monthly: 56, annual: 560,
      savings: fr ? 'Deux mois offerts avec le forfait annuel' : 'Two months free with annual billing',
      items: fr
        ? ['Saisie de notes au clavier', 'Conversion des notes en brouillons structurés par IA', 'Horaire et accueil des patients', 'Gestion des notes']
        : ['Typed notes', 'AI conversion to structured drafts', 'Schedule and check-in', 'Notes management'],
    },
  ];
  const price = (amount: number) => fr ? `${amount} $ CAD` : "CAD $" + amount;
  return <PublicShell>
    <Helmet>
      <title>GPTDoc — AI documentation for doctors and admin staff</title>
      <meta name="description" content={fr ? "Les médecins peuvent enregistrer et finaliser leurs notes. Le personnel administratif peut structurer des notes saisies au clavier et gérer les rendez-vous." : "Doctors can record visits and finalize clinical notes. Admin staff can structure typed notes and manage appointments."} />
      <link rel="canonical" href={publicSiteUrl('/')} />
    </Helmet>
    <main ref={main} className="landing-page">
      <section className="landing-hero" data-motion-region>
        <div className="hero-mesh" aria-hidden="true" />
        <div className="hero-layout">
          <div className="hero-copy">
            <p className="hero-kicker"><AudioLines className="size-4" />{fr ? 'Documentation clinique IA' : 'AI clinical documentation'}</p>
            <h1 className="hero-title">
              <span className="block">{fr ? 'Moins de documentation,' : 'Less Documentation,'}</span>
              <span className="hero-emphasis">{fr ? 'Plus de patients' : 'More Patients'}
                <svg viewBox="0 0 240 16" preserveAspectRatio="none" aria-hidden="true"><path pathLength="1" d="M3 10Q78 1 145 6t92 0" /></svg>
              </span>
            </h1>
            <p className="mt-6 max-w-lg text-[1.0625rem] font-light leading-relaxed text-[#d5e7da] lg:text-lg">{fr ? 'GPTDoc aide les médecins en pratique privée, en clinique et à l’hôpital à saisir les visites, préparer les notes et gérer leur journée, sans remplacer leur DME.' : 'GPTDoc helps doctors in private practice, clinics, and hospitals capture visits, prepare notes, and manage the day, without replacing their EMR.'}</p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Button size="lg" variant="bright" asChild><Link to="/auth?mode=signup">{pricingCta}<ArrowRight /></Link></Button>
              <Button size="lg" variant="inverseOutline" asChild><Link to="/how-it-works">{fr ? 'Voir le fonctionnement' : 'See how it works'}</Link></Button>
            </div>
            <p className="mt-4 max-w-md text-xs leading-5 text-[#d5e7da]">{days
              ? (fr ? `Essai gratuit de ${trialDurationFr(days)}, carte requise. Annulez avant la fin de l’essai pour éviter tout prélèvement. Nous visons à examiner la vérification professionnelle sous cinq jours ouvrables.` : `${days}-day free trial, card required. Cancel before day ${days} and you won't be charged. We aim to review professional verification within 5 business days.`)
              : (fr ? 'Abonnement requis. Nous visons à examiner la vérification professionnelle sous cinq jours ouvrables.' : 'Subscription required. We aim to review professional verification within 5 business days.')}</p>
          </div>
          <HeroProductTour inView={heroVisible} />
        </div>
      </section>

      <WorkflowMarquee fr={fr} />

      <section className="site-width section-space">
        <p className="eyebrow text-primary">{fr ? 'Votre travail clinique, réuni' : 'Your clinical work, brought together'}</p>
        <h2 className="display-title mt-3 max-w-3xl">{fr ? 'De la conversation à la note finalisée' : 'From patient conversation to finished note'}</h2>
        <div className="landing-stagger mt-9 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {capabilities.map(([Icon, title, text], i) => (
            <Card key={title} data-reveal="card" data-tilt className={`floating-card capability bg-tone text-tone-foreground ${tones[i]}`}>
              <CardContent className="p-6">
                <div className="capability-art" aria-hidden="true">
                  <span className="icon-chip icon-chip-solid"><Icon className="size-6" /></span>
                  <svg viewBox="0 0 100 45"><path d={motifs[i]} /></svg>
                </div>
                <h3 className="mt-6 text-[1.45rem] font-semibold leading-tight">{title}</h3>
                <p className="mt-3 text-sm leading-6">{text}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section className="border-y bg-card">
        <div className="site-width section-space grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
          <div>
            <p className="eyebrow text-primary">{fr ? 'Mobile et interopérable' : 'Mobile and interoperable'}</p>
            <h2 className="display-title mt-3">{fr ? 'Continuez à travailler, quel que soit votre DME' : 'Keep moving, whatever EMR you use'}</h2>
            <p className="mt-5 max-w-lg leading-7 text-muted-foreground">{fr ? 'Utilisez GPTDoc dans un cabinet privé, entre les services d’un hôpital ou en déplacement. Préparez le travail clinique, puis transférez le résultat vers le système officiel de votre organisation.' : 'Use GPTDoc in private practice, between hospital services, or on the move. Prepare the clinical work, then hand the result to your organization’s official system of record.'}</p>
            <Button className="mt-6" variant="outline" asChild><Link to="/features">{fr ? 'Explorer toutes les fonctions' : 'Explore every feature'}<ArrowRight /></Link></Button>
          </div>
          <div className="landing-stagger grid gap-3 sm:grid-cols-2">
            {workflowCards.map(({ icon: Icon, title }, i) => (
              <div key={title} data-reveal="card" data-tilt className={`floating-card flex items-center gap-3 rounded-2xl border bg-background p-4 sm:flex-col sm:items-start sm:p-5 ${tones[i]}`}>
                <span className="icon-chip"><Icon className="size-5" /></span><p className="font-semibold">{title}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="site-width section-space grid items-center gap-10 lg:grid-cols-[.85fr_1.15fr] lg:gap-16">
        <div data-reveal="intro">
          <p className="eyebrow text-primary">{fr ? 'Une journée clinique claire' : 'A clear clinical day'}</p>
          <h2 className="display-title mt-3">{fr ? 'Voyez les visites et les notes qui nécessitent votre attention' : 'See every visit and note that needs your attention'}</h2>
          <p className="mt-5 leading-7 text-muted-foreground">{fr ? 'Suivez les notes transcrites, celles qui sont prêtes à être révisées et le travail encore en cours depuis une seule vue.' : 'Track transcribed notes, review-ready drafts, and work still in progress from one focused view.'}</p>
        </div>
        <DailyNotesPreview />
      </section>

      <section className="border-y bg-violet-wash/50">
        <div className="site-width section-space">
          <div className="text-center"><h2 className="display-title">{fr ? 'Des tarifs simples' : 'Simple pricing'}</h2><p className="mt-3 text-muted-foreground">{days
            ? (fr ? `Essai gratuit de ${trialDurationFr(days)} sur tous les forfaits. Carte requise. Annulez avant la fin de l’essai pour éviter tout prélèvement.` : `${days}-day free trial on every plan. Card required; cancel before day ${days} and you won't be charged.`)
            : (fr ? 'Facturation en dollars canadiens.' : 'Billed in Canadian dollars.')}</p></div>
          <div className="landing-stagger mx-auto mt-8 grid max-w-4xl gap-5 md:grid-cols-2">
            {pricingPlans.map(({ type, name, monthly, annual, savings, items }, i) => (
              <Card key={type} role="group" aria-labelledby={`pricing-${type}`} data-reveal="card" data-tilt className={`floating-card min-w-0 ${i ? 'annual-plan border-primary/50 bg-mint-wash/70' : ''}`}>
                <CardContent className="flex h-full flex-col p-6 sm:p-8">
                  <h3 id={`pricing-${type}`} className="text-xl font-semibold">{name}</h3>
                  <div className="mt-4 space-y-2">
                    <p><strong className="font-display text-3xl font-semibold tracking-tight">{price(monthly)}</strong> {fr ? '/ mois' : '/ month'}</p>
                    <p><strong className="text-lg">{price(annual)}</strong> {fr ? '/ an' : '/ year'}</p>
                    <p className="annual-saving inline-block rounded-xl bg-mint px-3 py-1 text-sm font-medium text-[#15362d]">{savings}</p>
                  </div>
                  <ul className="my-6 flex-1 space-y-3 border-t pt-5">{items.map(item => <li key={item} className="flex gap-2 text-sm"><Check className="size-5 shrink-0 text-primary" />{item}</li>)}</ul>
                  <Button variant={i ? 'default' : 'outline'} className="h-auto whitespace-normal text-center" asChild><Link to={`/auth?mode=signup&type=${type}`} aria-label={`${pricingCta} · ${name}`}>{pricingCta}<ArrowRight /></Link></Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <section className="site-width section-space">
        <div data-reveal="intro" className="cta-band">
          <SignalArt className="cta-art" />
          <div className="relative max-w-2xl md:w-[62%]">
            <h2 className="display-title">{fr ? 'Prêt à alléger votre prochaine journée clinique?' : 'Ready for a lighter clinical day?'}</h2>
            <p className="mt-4 max-w-lg leading-relaxed text-[#d5e7da]">{days
              ? (fr ? `Choisissez le forfait qui correspond à votre rôle et essayez GPTDoc gratuitement pendant ${trialDurationFr(days)}.` : `Choose the Doctor or Admin staff plan that fits your role and try GPTDoc free for ${days} days.`)
              : (fr ? 'Choisissez le forfait qui correspond à votre rôle pour commencer.' : 'Choose the Doctor or Admin staff plan that fits your role.')}</p>
            <Button variant="bright" className="mt-6" size="lg" asChild><Link to="/auth?mode=signup">{days ? trialCta(days, fr) : (fr ? 'Créer un compte' : 'Create your account')}<ArrowRight /></Link></Button>
          </div>
        </div>
      </section>
    </main>
  </PublicShell>;
}
