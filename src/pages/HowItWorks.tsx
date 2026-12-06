import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Route } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PublicIntro } from '@/components/public/PublicIntro';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { publicSiteUrl } from '@/lib/publicSite';

export default function HowItWorks() {
  const { language } = useLanguage(); const fr = language === 'fr';
  const steps = fr ? [
    ['Créez votre compte de médecin', 'Choisissez votre pays et ajoutez votre région, votre organisme de réglementation et votre numéro de permis.'],
    ['Préparez votre journée', 'Importez ou ajoutez les patients et rendez-vous dont vous avez besoin, puis ouvrez la visite depuis votre horaire.'],
    ['Saisissez la consultation', 'Dictez ou enregistrez avec consentement. GPTDoc transforme la conversation en transcription et en note structurée.'],
    ['Révisez et approuvez', 'Vous gardez le contrôle clinique: vérifiez le texte, modifiez-le, puis approuvez la version finale.'],
    ['Transférez vers votre DME', 'Copiez ou exportez la note et les documents pour les intégrer au système officiel de votre établissement.'],
  ] : [
    ['Create your doctor account', 'Choose your country and provide your region, regulator, and licence or registration number.'],
    ['Set up the clinical day', 'Import or add the patients and appointments you need, then open each visit from your schedule.'],
    ['Capture the encounter', 'Dictate or record with consent. GPTDoc turns the conversation into a transcript and structured note.'],
    ['Review and approve', 'You remain in clinical control: verify the text, edit it, then approve the final version.'],
    ['Hand off to your EMR', 'Copy or export the note and documents into your organization’s official system of record.'],
  ];
  return (
    <PublicShell>
      <Helmet><title>How it works — GPTDoc</title><link rel="canonical" href={publicSiteUrl('/how-it-works')} /></Helmet>
      <main className="site-width pb-16 pt-5">
        <PublicIntro tone="tone-sun" icon={Route} section={fr ? 'Fonctionnement' : 'How it works'}
          title={fr ? 'Un flux clinique simple, du rendez-vous au DME' : 'A clear clinical workflow, from appointment to EMR'} />
        <ol className="relative mx-auto mt-8 max-w-4xl space-y-4">
          {steps.map(([title, text], i) => (
            <li key={title} className={`flex items-start gap-4 rounded-2xl border bg-card p-5 shadow-card sm:gap-6 sm:p-7 ${['tone-mint','tone-sun','tone-coral','tone-violet','tone-mint'][i]}`}>
              <span className="icon-chip icon-chip-solid font-display text-xl font-semibold">{i + 1}</span>
              <div><h2 className="text-xl font-semibold">{title}</h2><p className="mt-1 leading-7 text-muted-foreground">{text}</p></div>
            </li>
          ))}
        </ol>
        <div className="mx-auto mt-6 flex max-w-4xl flex-wrap items-center justify-between gap-4 rounded-2xl bg-mint-wash p-5 text-mint-ink">
          <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="size-5 shrink-0" />{fr ? 'Votre jugement clinique reste toujours l’étape finale.' : 'Your clinical judgment always remains the final step.'}</p>
          <Button size="lg" asChild><Link to="/auth?mode=signup">{fr ? 'Créer un compte' : 'Create account'}<ArrowRight /></Link></Button>
        </div>
      </main>
    </PublicShell>
  );
}
