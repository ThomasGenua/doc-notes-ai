import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { ArrowRight, BarChart3, Calculator, CalendarDays, FileText, FlaskConical, Layers3, MessageSquare, Check, ShieldCheck, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PublicIntro } from '@/components/public/PublicIntro';
import { PublicShell } from '@/components/public/PublicShell';
import { useLanguage } from '@/hooks/useLanguage';
import { publicSiteUrl } from '@/lib/publicSite';

export default function Features() {
  const { language } = useLanguage(); const fr = language === 'fr';
  const groups = [
    { icon: FileText, title: fr?'Documentation clinique':'Clinical documentation', items: fr?['Notes vocales et transcription','Brouillons SOAP structurés','Lettres de référence et documents patients','Révision, approbation et clôture de journée']:['Voice notes and transcription','Structured SOAP drafts','Referral letters and patient documents','Review, approval, and end-of-day closeout'] },
    { icon: CalendarDays, title: fr?'Journée et cabinet':'Clinical day and practice', items: fr?['Rendez-vous et calendrier','Horaire, tâches et rappels','Listes de travail intelligentes','Gestion d’équipe et de plusieurs sites']:['Appointments and calendar','Schedule, tasks, and reminders','Smart worklists','Team and multi-location management'] },
    { icon: MessageSquare, title: fr?'Assistance clinique':'Clinical assistance', items: fr?['Assistant IA','Recherche de données probantes','Résumés avant consultation','Plans de soins et éducation du patient']:['AI assistant','Cited evidence search','Pre-visit briefs','Care plans and patient education'] },
    { icon: Calculator, title: fr?'Outils au point de soins':'Point-of-care tools', items: fr?['Calculateurs cliniques et IMC','Vérificateur d’interactions médicamenteuses','Recherche de codes','Courbes de croissance et tendances vitales']:['Clinical calculators and BMI','Drug interaction checker','Code lookup','Growth charts and vital trends'] },
    { icon: FlaskConical, title: fr?'Médicaments et résultats':'Medications and results', items: fr?['Ordonnances et favoris','Résultats et commandes de laboratoire','Réconciliation médicamenteuse','Immunisations et lots de vaccins']:['Prescriptions and favourites','Lab results and orders','Medication reconciliation','Immunizations and vaccine lots'] },
    { icon: Users, title: fr?'Engagement et suivi':'Engagement and follow-up', items: fr?['Messages patients et équipe','Formulaires de consentement','Rappels, listes d’attente et rappels cliniques','Télésanté et formulaires déclarés par le patient']:['Patient and team messaging','Consent forms','Reminders, waitlists, and recalls','Telehealth and patient-reported forms'] },
    { icon: BarChart3, title: fr?'Opérations et analyses':'Operations and analytics', items: fr?['Rapports et tableaux de bord','Qualité et santé de la population','Facturation et suivi des réclamations','Productivité et pistes d’audit']:['Reports and dashboards','Quality and population health','Billing and claims tracking','Productivity and audit trails'] },
    { icon: ShieldCheck, title: fr?'Interopérabilité et sécurité':'Interoperability and security', items: fr?['Exports FHIR et documents cliniques','Import de dossiers et flux de laboratoire','Contrôles de rôle et double authentification','Export de données et journalisation']:['FHIR and clinical-document exports','Chart imports and lab feeds','Role controls and two-factor authentication','Data export and audit logging'] },
  ];
  return (
    <PublicShell>
      <Helmet><title>Features — GPTDoc</title><link rel="canonical" href={publicSiteUrl('/features')} /></Helmet>
      <main className="site-width pb-16 pt-5">
        <PublicIntro tone="tone-mint" icon={Layers3} section={fr ? 'Fonctionnalités' : 'Features'}
          title={fr ? 'Les outils d’une journée clinique moderne' : 'The tools behind a modern clinical day'}
          description={fr ? 'Une vue complète des fonctions disponibles dans l’espace médecin. La disponibilité peut varier selon le forfait et la juridiction.' : 'A complete overview of the doctor workspace. Availability may vary by plan and jurisdiction.'} />
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {groups.map(({ icon: Icon, title, items }, i) => (
            <section key={title} className={`rounded-2xl border bg-card p-5 shadow-card sm:p-6 ${['tone-mint','tone-sun','tone-violet','tone-coral'][i % 4]}`}>
              <div className="flex items-center gap-3"><span className="icon-chip"><Icon className="size-5" /></span><h2 className="text-xl font-semibold">{title}</h2></div>
              <ul className="mt-5 grid gap-3 border-t pt-4 text-sm leading-6 text-muted-foreground sm:grid-cols-2">
                {items.map(item => <li key={item} className="flex gap-2"><Check className="mt-1 size-4 shrink-0 text-primary" />{item}</li>)}
              </ul>
            </section>
          ))}
        </div>
        <Button className="mt-8" size="lg" asChild><Link to="/auth?mode=signup">{fr ? 'Créer un compte' : 'Create an account'}<ArrowRight /></Link></Button>
      </main>
    </PublicShell>
  );
}
