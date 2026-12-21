import { Link } from "react-router-dom";
import { PublicMeta } from "@/components/public/PublicMeta";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { useLanguage } from "@/hooks/useLanguage";
import { LanguageToggle } from "@/components/LanguageToggle";

/**
 * The date these terms were actually last changed.
 *
 * It was `new Date()`: every visitor was told the terms had changed the day they
 * read them, so nobody could tell whether what they agreed to had. Update this
 * by hand when the text below changes, and only then (as in Privacy.tsx).
 */
const LAST_UPDATED = new Date("2026-12-03T00:00:00Z");

const Terms = () => {
  const { language } = useLanguage();
  const isFr = language === "fr";

  return (
    <>
      <PublicMeta
        path="/terms"
        title={isFr ? "Conditions d'utilisation" : "Terms of Service"}
        description={isFr
          ? "Les conditions d'utilisation de GPTDoc pour les cliniciennes, les cliniciens et les cliniques."
          : "GPTDoc terms of service for clinicians and medical practices."}
      />
      <div lang={language === 'fr' ? 'fr' : 'en'} className="min-h-screen bg-background">
      <nav className="border-b border-border bg-background/80 backdrop-blur">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center justify-between">
          <Button variant="ghost" size="sm" asChild>
            <Link to="/"><ArrowLeft className="w-4 h-4 mr-2" />{isFr ? "Retour" : "Back"}</Link>
          </Button>
          <LanguageToggle />
        </div>
      </nav>

      <article className="max-w-3xl mx-auto px-4 py-12 prose dark:prose-invert prose-headings:text-foreground prose-p:text-muted-foreground prose-li:text-muted-foreground prose-strong:text-foreground">
        <h1>{isFr ? "Conditions d'utilisation" : "Terms of Service"}</h1>
        <p className="text-sm text-muted-foreground">
          {isFr ? "Dernière mise à jour :" : "Last updated:"} {LAST_UPDATED.toLocaleDateString(isFr ? "fr-FR" : "en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })}
        </p>

        {isFr ? (
          <>
            <p>Bienvenue sur GPTDoc. En utilisant notre service, vous acceptez les présentes conditions. Veuillez les lire attentivement.</p>

            <h2>1. Acceptation</h2>
            <p>En créant un compte ou en utilisant GPTDoc, vous acceptez d'être lié par ces conditions ainsi que par notre Politique de confidentialité.</p>

            <h2>2. Description du service</h2>
            <p>GPTDoc est un compagnon de documentation destiné d’abord aux cliniciens indépendants autorisés en Ontario. Il prépare des notes et soutient les tâches cliniques sans remplacer le DME officiel de l'organisation.</p>

            <h2>3. Comptes et responsabilité</h2>
            <ul>
              <li>Vous êtes responsable de la confidentialité de vos identifiants.</li>
              <li>Vous devez être un professionnel de santé autorisé ou agir sous la supervision d'un professionnel autorisé.</li>
              <li>Vous êtes responsable de l'exactitude des données saisies.</li>
            </ul>

            <h2>4. Non-substitution au jugement médical</h2>
            <p>GPTDoc rédige la documentation à partir de la visite. Les fonctions d'IA clinique qui diagnostiquent ou proposent un traitement sont éteintes par défaut. Rien ici ne remplace le jugement professionnel du médecin. Toute décision de traitement relève de la responsabilité du prescripteur.</p>

            <h2>5. Facturation et remboursements</h2>
            <p>Consultez les <Link to="/pricing">tarifs en vigueur</Link>. Le prix, la fréquence de facturation, les taxes applicables et les conditions de remboursement sont indiqués avant de confirmer l’abonnement. Un nouveau compte peut se voir offrir un nombre limité de notes gratuites sans carte; le cas échéant, ce nombre est indiqué dans l’application. Il n’y a pas de forfait gratuit permanent.</p>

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
            <p>GPTDoc is an Ontario-first documentation companion for independent licensed clinicians. It prepares notes and supports clinical workflows without replacing the organization's official EMR.</p>

            <h2>3. Accounts and responsibility</h2>
            <ul>
              <li>You are responsible for maintaining the confidentiality of your credentials.</li>
              <li>You must be a licensed healthcare professional or operate under one's supervision.</li>
              <li>You are responsible for the accuracy of the data you enter.</li>
            </ul>

            <h2>4. No substitute for clinical judgment</h2>
            <p>GPTDoc drafts documentation from the encounter. Clinical AI functions that diagnose or suggest treatment are off by default. Nothing here replaces the professional judgment of the physician. All treatment decisions remain the prescriber's responsibility.</p>

            <h2>5. Billing and refunds</h2>
            <p>See <Link to="/pricing">current pricing</Link>. Review the price, billing interval, applicable taxes and refund terms before confirming your subscription. A new account may be offered a limited number of free notes without a card; where offered, the number is shown in the app before you begin. There is no ongoing free plan.</p>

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
