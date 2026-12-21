import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, CalendarDays, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PublicMeta } from '@/components/public/PublicMeta';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { publicProductCopy } from '@/lib/publicProductCopy';

export default function Features() {
  const { language } = useLanguage();
  const fr = language === 'fr';
  const copy = publicProductCopy(language);
  const groups = [
    { icon: FileText, title: fr ? 'Documentation clinique' : 'Clinical documentation', items: fr
      ? ['Transcription avec consentement lorsque le service IA est configuré', 'Brouillons SOAP, révision et signature', 'Copie et téléchargement des notes signées']
      : ['Consented transcription when the AI service is configured', 'SOAP drafts, review and signing', 'Copy and download signed notes'] },
    { icon: CalendarDays, title: fr ? 'Journée clinique' : 'Clinical day', items: fr
      ? ['Patients et rendez-vous', 'Notes, tâches et suivis', 'Suivi des notes qui restent à signer ou à classer dans votre DME']
      : ['Patients and appointments', 'Notes, tasks and follow-up', 'Track notes still waiting for your signature or EMR filing'] },
    { icon: BookOpen, title: fr ? 'Recherche PubMed' : 'PubMed research', items: fr
      ? ['Ouvrez Recherche dans le menu de l’application', 'Recherche PubMed avec liens vers les sources', 'Lecture critique et bibliothèque personnelle; ne saisissez pas de données patient']
      : ['Open Research in the app navigation', 'PubMed search with source links', 'Evidence appraisal and personal library; do not enter patient data'] },
  ];
  return <PublicShell>
    <PublicMeta
      path="/features"
      title={fr ? 'Fonctionnalités' : 'Features'}
      description={fr
        ? 'Transcription avec consentement, brouillons à réviser et à signer, journée clinique et recherche PubMed : ce qui est inclus, et ce qui ne l’est pas.'
        : 'Consented transcription, draft notes you review and sign, your clinic day and PubMed search: what is included, and what is not.'}
    />
    <main className="px-4 py-20 sm:px-6"><div className="mx-auto max-w-7xl">
      <div className="max-w-3xl">
        <p className="text-sm font-semibold uppercase tracking-[.18em] text-primary">{fr ? 'Fonctionnalités' : 'Features'}</p>
        <h1 className="mt-3 text-4xl font-bold sm:text-5xl">{fr ? 'De la consultation à la note révisée' : 'From conversation to reviewed note'}</h1>
        <p className="mt-5 text-lg text-muted-foreground">{copy.audience} {copy.ai}</p>
      </div>
      <div className="mt-12 grid gap-5 lg:grid-cols-3">{groups.map(({ icon: Icon, title, items }) =>
        <section key={title} className="rounded-2xl border border-border bg-card p-6">
          <div className="flex items-center gap-3"><Icon className="h-5 w-5 shrink-0 text-primary" /><h2 className="text-xl font-semibold">{title}</h2></div>
          <ul className="mt-5 list-disc space-y-3 pl-5 text-sm text-muted-foreground">{items.map(item => <li key={item}>{item}</li>)}</ul>
        </section>,
      )}</div>
      <section className="mt-8 space-y-3 rounded-2xl border border-border p-6 text-muted-foreground">
        <h2 className="text-xl font-semibold text-foreground">{fr ? 'Ce qui n’est pas inclus' : 'What is not included'}</h2>
        <p>{copy.emr}</p><p>{copy.outsideScope}</p>
        <p>{fr ? 'L’interface du parcours de visite — horaire, enregistrement de l’arrivée, révision et signature de la note, réception des documents — est traduite, y compris en français. Le texte des notes, les feuilles de travail et les modèles cliniques restent en anglais par défaut. Des versions françaises des modèles de départ sont incluses, mais elles restent désactivées jusqu’à leur révision par un clinicien nommé; d’autres écrans restent en anglais.' : 'The visit workflow interface — schedule, check-in, note review and signing, document intake — is translated, including French. Note text, worksheets and clinical templates stay in English by default. French starter-note bodies are included but stay switched off until a named clinician has reviewed them; other screens remain in English.'}</p>
        <p>{fr ? 'Le répertoire expérimental, lorsqu’il est activé, recherche les produits de Santé Canada.' : 'The experimental drug directory, where enabled, looks up Health Canada products.'} <span>{fr ? 'Pas de vérification des interactions entre deux médicaments' : 'Not a two-drug interaction checker'}</span>.</p>
      </section>
      <div className="mt-10 flex flex-wrap gap-4">
        <Button size="lg" asChild><Link to="/auth?mode=signup">{fr ? 'Créer un compte' : 'Create an account'}<ArrowRight className="ml-2 h-5 w-5" /></Link></Button>
        <Button variant="outline" size="lg" asChild><Link to="/pricing">{fr ? 'Voir les tarifs et les limites' : 'See pricing and limits'}</Link></Button>
      </div>
    </div></main>
  </PublicShell>;
}
