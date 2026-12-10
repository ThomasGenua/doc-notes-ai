import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Brand } from "@/components/Brand";
import { ArrowLeft } from "lucide-react";
import { useLanguage } from "@/hooks/useLanguage";
import { LanguageToggle } from "@/components/LanguageToggle";
import { trialTerms, useTrialOffer } from '@/hooks/useTrialOffer';
import { publicSiteUrl } from "@/lib/publicSite";

const Terms = () => {
  const { language } = useLanguage();
  const isFr = language === "fr";
  const days = useTrialOffer();

  return (
    <>
      <Helmet>
        <title>Terms of Service — GPTDoc</title>
        <meta name="description" content="GPTDoc terms of service for physicians and medical practices." />
        <link rel="canonical" href={publicSiteUrl('/terms')} />
        <meta property="og:title" content="Terms of Service — GPTDoc" />
        <meta property="og:url" content={publicSiteUrl('/terms')} />
      </Helmet>
      <div className="auth-canvas min-h-dvh pb-10">
      <nav className="border-b border-border bg-background/80 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-3">
          <Button variant="ghost" size="sm" asChild>
            <Link to="/"><ArrowLeft className="w-4 h-4 mr-2" />{isFr ? "Retour" : "Back"}</Link>
          </Button>
          <Brand className="text-2xl" />
          <LanguageToggle />
        </div>
      </nav>

      <article className="legal-article prose mx-auto mt-5 w-[calc(100%-2rem)] max-w-3xl px-5 py-8 sm:mt-8 sm:px-12 sm:py-10 dark:prose-invert prose-headings:text-foreground prose-p:text-muted-foreground prose-li:text-muted-foreground prose-strong:text-foreground">
        <h1>{isFr ? "Conditions d'utilisation" : "Terms of Service"}</h1>
        <p className="text-sm text-muted-foreground">
          {isFr ? "Dernière mise à jour :" : "Last updated:"} {new Date().toLocaleDateString(isFr ? "fr-FR" : "en-US", { year: "numeric", month: "long", day: "numeric" })}
        </p>

        {isFr ? (
          <>
            <p>Bienvenue sur GPTDoc. En utilisant notre service, vous acceptez les présentes conditions. Veuillez les lire attentivement.</p>

            <h2>1. Acceptation</h2>
            <p>En créant un compte ou en utilisant GPTDoc, vous acceptez d'être lié par ces conditions ainsi que par notre Politique de confidentialité.</p>

            <h2>2. Description du service</h2>
            <p>GPTDoc est un espace de travail clinique destiné aux médecins autorisés et au personnel administratif médical au Canada, au Royaume-Uni et aux États-Unis, en pratique privée, en clinique et à l'hôpital. Il prépare des notes et soutient les tâches cliniques sans remplacer le DME officiel de l'organisation.</p>

            <h2>3. Comptes et responsabilité</h2>
            <ul>
              <li>Vous êtes responsable de la confidentialité de vos identifiants.</li>
              <li>Vous devez être un professionnel de santé autorisé ou agir sous la supervision d'un professionnel autorisé.</li>
              <li>Vous êtes responsable de l'exactitude des données saisies.</li>
            </ul>

            <h2>4. Non-substitution au jugement médical</h2>
            <p>GPTDoc rédige la documentation à partir de la visite. Les fonctions d'IA clinique qui diagnostiquent ou proposent un traitement sont éteintes par défaut. Rien ici ne remplace le jugement professionnel du médecin. Toute décision de traitement relève de la responsabilité du prescripteur.</p>

            <h2>5. Facturation et remboursements</h2>
            <p>Chaque compte dispose d’un abonnement individuel facturé par Stripe. Les médecins paient 79 $ CAD par mois ou 790 $ CAD par an. Le personnel administratif paie 56 $ CAD par mois ou 560 $ CAD par an. Tous les abonnements sont facturés en dollars canadiens. {days ? trialTerms(days, true) : 'Si votre abonnement comprend un essai, annulez avant la date de fin indiquée lors du paiement pour éviter le renouvellement automatique.'} Les conditions affichées au moment de l'abonnement, y compris les taxes applicables et les modalités de remboursement, s'appliquent.</p>

            <h2>6. Utilisation acceptable</h2>
            <ul>
              <li>Interdit : téléverser des données pour lesquelles vous n'avez pas de base légale ou de consentement.</li>
              <li>Interdit : tenter de compromettre la sécurité, revendre le service, ou l'utiliser à des fins illicites.</li>
            </ul>

            <h2>7. Propriété intellectuelle</h2>
            <p>Vous conservez la propriété de vos données. GPTDoc conserve tous les droits sur la plateforme, le code et les modèles.</p>

            <h2>8. Résiliation</h2>
            <p>Nous pouvons suspendre ou résilier votre compte en cas de violation matérielle de ces conditions. À la résiliation, vous pouvez exporter vos données pendant 30 jours.</p>

            <h2>9. Limitation de responsabilité</h2>
            <p>Dans la mesure permise par la loi, notre responsabilité est limitée aux montants payés au cours des 12 mois précédents.</p>

            <h2>10. Loi applicable</h2>
            <p>Ces conditions sont régies par les lois de l'Ontario et les lois fédérales du Canada qui s'y appliquent, sans préjudice des droits impératifs des consommateurs, ni des obligations professionnelles de tenue de dossiers auxquelles les professionnels de la santé canadiens sont assujettis.</p>

            <h2>11. Contact</h2>
            <p><strong>legal@gptdoc.ai</strong></p>
          </>
        ) : (
          <>
            <p>Welcome to GPTDoc. By using our service, you agree to these Terms. Please read them carefully.</p>

            <h2>1. Acceptance</h2>
            <p>By creating an account or using GPTDoc, you agree to be bound by these Terms and our Privacy Policy.</p>

            <h2>2. Service description</h2>
            <p>GPTDoc is a clinical workspace for licensed doctors and medical office staff in Canada, the United Kingdom, and the United States in private practice, clinics, and hospitals. It prepares notes and supports clinical workflows without replacing the organization's official EMR.</p>

            <h2>3. Accounts and responsibility</h2>
            <ul>
              <li>You are responsible for maintaining the confidentiality of your credentials.</li>
              <li>You must be a licensed healthcare professional or operate under one's supervision.</li>
              <li>You are responsible for the accuracy of the data you enter.</li>
            </ul>

            <h2>4. No substitute for clinical judgment</h2>
            <p>GPTDoc drafts documentation from the encounter. Clinical AI functions that diagnose or suggest treatment are off by default. Nothing here replaces the professional judgment of the physician. All treatment decisions remain the prescriber's responsibility.</p>

            <h2>5. Billing and refunds</h2>
            <p>Each account has an individual subscription billed through Stripe. Doctors pay CAD $79 per month or CAD $790 per year. Admin staff pay CAD $56 per month or CAD $560 per year. All subscription prices are billed in Canadian dollars. {days ? trialTerms(days, false) : 'If your subscription includes a trial, cancel before the end date shown at checkout to avoid automatic billing.'} The terms shown when you subscribe, including any applicable taxes and refund terms, apply to your purchase.</p>

            <h2>6. Acceptable use</h2>
            <ul>
              <li>Prohibited: uploading data for which you have no legal basis or consent.</li>
              <li>Prohibited: attempting to compromise security, reselling the service, or unlawful use.</li>
            </ul>

            <h2>7. Intellectual property</h2>
            <p>You retain ownership of your data. GPTDoc retains all rights in the platform, code, and models.</p>

            <h2>8. Termination</h2>
            <p>We may suspend or terminate your account for material breach of these Terms. Upon termination, you may export your data for 30 days.</p>

            <h2>9. Limitation of liability</h2>
            <p>To the maximum extent permitted by law, our aggregate liability is limited to amounts paid in the preceding 12 months.</p>

            <h2>10. Governing law</h2>
            <p>These Terms are governed by the laws of Ontario and the federal laws of Canada applicable there, without prejudice to mandatory consumer rights, or to the professional record-keeping obligations Canadian healthcare professionals are subject to.</p>

            <h2>11. Contact</h2>
            <p><strong>legal@gptdoc.ai</strong></p>
          </>
        )}
      </article>
    </div>
    </>
  );
};

export default Terms;
