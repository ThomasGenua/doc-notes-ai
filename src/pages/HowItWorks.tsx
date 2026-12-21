import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PublicMeta } from '@/components/public/PublicMeta';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { publicProductCopy } from '@/lib/publicProductCopy';

export default function HowItWorks() {
  const { language } = useLanguage(); const fr = language === 'fr';
  const copy = publicProductCopy(language);
  const steps = fr ? [
    ['Créez votre compte de médecin', 'Créez votre compte et vérifiez votre courriel. Complétez ensuite votre profil professionnel, y compris votre numéro de permis, pendant la configuration.'],
    ['Préparez votre journée', 'Importez ou ajoutez les patients et rendez-vous dont vous avez besoin, puis ouvrez la visite depuis votre horaire.'],
    ['Saisissez la consultation', 'Dictez ou enregistrez avec consentement. Lorsque le service IA est configuré, GPTDoc transforme la conversation en transcription et en note structurée.'],
    ['Révisez et signez', 'Enregistrer conserve un brouillon dans GPTDoc. Vérifiez et modifiez le texte, puis signez pour verrouiller la note. La signature ne la classe pas dans votre DME.'],
    ['Classez la note dans votre DME', copy.emr],
  ] : [
    ['Create your doctor account', 'Create your account and verify your email. Then complete your professional profile, including your licence number, during setup.'],
    ['Set up the clinical day', 'Import or add the patients and appointments you need, then open each visit from your schedule.'],
    ['Capture the encounter', 'Dictate or record with consent. When the AI service is configured, GPTDoc turns the conversation into a transcript and structured note.'],
    ['Review and sign', 'Saving keeps a draft in GPTDoc. Verify and edit the text, then sign to lock the note. Signing does not file it in your EMR.'],
    ['File the note in your EMR', copy.emr],
  ];
  return <PublicShell>
    <PublicMeta
      path="/how-it-works"
      title={fr ? 'Fonctionnement' : 'How it works'}
      description={fr
        ? 'D’un rendez-vous à une note signée : préparer la journée, enregistrer avec consentement, réviser, signer, puis classer la note dans votre DME.'
        : 'From an appointment to a signed note: set up the day, record with consent, review, sign, then file the note in your EMR.'}
    />
    <main className="px-4 py-20 sm:px-6"><div className="mx-auto max-w-5xl"><div className="max-w-2xl"><p className="text-sm font-semibold uppercase tracking-[.18em] text-primary">{fr?'Fonctionnement':'How it works'}</p><h1 className="mt-3 text-4xl font-bold sm:text-5xl">{fr?'Du rendez-vous à la note approuvée':'From appointment to approved note'}</h1></div><div className="mt-14 space-y-4">{steps.map(([title,text],i)=><article key={title} className="grid gap-4 rounded-2xl border border-border bg-card p-6 sm:grid-cols-[64px_1fr]"><div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary text-lg font-bold text-primary-foreground">{i+1}</div><div><h2 className="text-xl font-semibold">{title}</h2><p className="mt-2 leading-7 text-muted-foreground">{text}</p></div></article>)}</div><div className="mt-10 rounded-2xl bg-primary/10 p-6"><p className="flex gap-2 font-medium"><CheckCircle2 className="h-5 w-5 text-primary" />{fr?'Votre jugement clinique reste toujours l’étape finale.':'Your clinical judgment always remains the final step.'}</p></div><Button className="mt-10" size="lg" asChild><Link to="/auth?mode=signup">{fr?'Créer un compte':'Create account'}<ArrowRight className="ml-2 h-5 w-5" /></Link></Button></div></main></PublicShell>;
}
