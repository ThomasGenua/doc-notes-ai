import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Brand } from "@/components/Brand";
import { ArrowLeft } from "lucide-react";
import { useLanguage } from "@/hooks/useLanguage";
import { LanguageToggle } from "@/components/LanguageToggle";
import { publicSiteUrl } from "@/lib/publicSite";

/**
 * The date this policy was actually last revised.
 *
 * It used to be `new Date()`, so every visitor was told the policy had been
 * updated the day they read it. On a privacy policy that is not a cosmetic
 * bug: the date is how a reader — or a regulator — knows whether the terms
 * they agreed to have changed, and a policy that claims to be revised daily
 * while its text sits untouched destroys exactly the signal it exists to give.
 *
 * Update this by hand when the text below changes, and only then.
 */
const LAST_UPDATED = new Date("2026-11-24T00:00:00Z");

/**
 * Where data-subject requests go.
 *
 * Compiled in at build time (VITE_PRIVACY_CONTACT). An undeliverable contact
 * on a privacy policy is a compliance defect: PIPEDA requires a reachable
 * route for access, correction and erasure requests. Override per deployment.
 */
const PRIVACY_CONTACT =
  (import.meta.env.VITE_PRIVACY_CONTACT as string | undefined)?.trim() ||
  "privacy@gptdoc.ai";

const Privacy = () => {
  const { language } = useLanguage();
  const isFr = language === "fr";

  return (
    <>
      <Helmet>
        <title>Privacy Policy — GPTDoc</title>
        <meta name="description" content="GPTDoc privacy policy: how we handle data, your rights, and how to contact us." />
        <link rel="canonical" href={publicSiteUrl('/privacy')} />
        <meta property="og:title" content="Privacy Policy — GPTDoc" />
        <meta property="og:url" content={publicSiteUrl('/privacy')} />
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
        <h1>{isFr ? "Politique de confidentialité" : "Privacy Policy"}</h1>
        <p className="text-sm text-muted-foreground">
          {isFr ? "Dernière mise à jour :" : "Last updated:"} {LAST_UPDATED.toLocaleDateString(isFr ? "fr-FR" : "en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })}
        </p>

        {isFr ? (
          <>
            <p>GPTDoc ("nous", "notre") s'engage à protéger la confidentialité et la sécurité des informations de santé protégées (PHI) et des données personnelles que vous et vos patients nous confiez. Cette politique décrit comment nous collectons, utilisons, stockons et protégeons vos données.</p>

            <h2>1. Données que nous collectons</h2>
            <ul>
              <li><strong>Données de compte :</strong> nom, email, numéro de permis provincial (p. ex. numéro CPSO en Ontario), spécialité, informations de facturation.</li>
              <li><strong>Données cliniques (PHI) :</strong> dossiers patients, notes, transcriptions, résultats de laboratoire, prescriptions.</li>
              <li><strong>Données d'utilisation :</strong> journaux d'accès, adresses IP, appareil et navigateur, à des fins de sécurité et d'audit.</li>
            </ul>

            <p>Nous utilisons Google Analytics uniquement sur les pages publiques de notre site pour compter les visites. L’application clinique n’utilise pas Google Analytics et nous ne transmettons aucun renseignement sur les patients à ce service.</p>

            <h2>2. Comment nous utilisons vos données</h2>
            <ul>
              <li>Fournir et améliorer le service GPTDoc.</li>
              <li>Assurer la sécurité, la détection des fraudes et la conformité réglementaire.</li>
              <li>Fournir un support client.</li>
            </ul>
            <p>Nous utilisons les services d’IA pour transcrire les enregistrements et préparer des brouillons à votre demande. Les données envoyées peuvent comprendre la voix du patient, des renseignements identifiants et les notes ou documents que vous sélectionnez. Ces traitements peuvent avoir lieu à l’extérieur du Canada, comme décrit à la section 9. Le clinicien doit confirmer le consentement du patient avant l’enregistrement et le traitement des données de la consultation.</p>

            <h2>3. Base légale (RGPD)</h2>
            <p>Nous traitons les données personnelles sur les bases légales suivantes : exécution du contrat, obligations légales, intérêts légitimes (sécurité), et consentement lorsque requis.</p>

            <h2>4. HIPAA</h2>
            <p>GPTDoc ne revendique pas de certification HIPAA et ne garantit pas la conformité aux exigences américaines. Communiquez avec nous avant une utilisation soumise à ces exigences.</p>

            <h2>5. Conformité canadienne (LPRPDE et lois provinciales sur les renseignements de santé)</h2>
            <p>Pour les clients canadiens, GPTDoc est conçu pour se conformer à la <em>Loi sur la protection des renseignements personnels et les documents électroniques</em> (LPRPDE) fédérale et, le cas échéant, aux lois provinciales spécifiques aux renseignements de santé (p. ex. la <em>Loi sur la protection des renseignements personnels sur la santé</em> de l'Ontario, la <em>Health Information Act</em> de l'Alberta, ou les lois équivalentes du Manitoba et de la Nouvelle-Écosse).</p>
            <p>Lorsque GPTDoc traite des renseignements personnels sur la santé pour le compte d'un médecin ou d'une clinique, ce dernier demeure le dépositaire des renseignements de santé (ou l'équivalent) responsable de ces renseignements; GPTDoc agit comme fournisseur de services de gestion de l'information / mandataire, lié par contrat à n'utiliser ces renseignements que pour fournir le service.</p>
            <p>Nous appliquons les 10 principes relatifs à l'équité dans le traitement de l'information de la LPRPDE, notamment la responsabilisation, la détermination des fins, la limitation de la collecte/utilisation/conservation, le consentement, l'exactitude, les mesures de sécurité, la transparence, l'accès aux renseignements personnels et la possibilité de contester notre conformité. Notre responsable désigné de la protection de la vie privée au Canada peut être joint à <a href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a>.</p>

            <h2>6. Fournisseurs de services</h2>
            <p>Nous utilisons des services de base de données pour les dossiers cliniques et les comptes, des services de stockage pour les documents téléversés et les enregistrements conservés, et des services d’IA pour la transcription et la rédaction. Les renseignements transmis dépendent de la fonction utilisée. La section 9 explique les traitements internationaux et comment obtenir la liste des fournisseurs et des lieux applicables à votre service.</p>

            <h2>7. Vos droits</h2>
            <p>Vous disposez des droits d'accès, de rectification, d'effacement, de portabilité et d'opposition. Les personnes au Canada peuvent également demander l'accès à leurs renseignements personnels et leur correction en vertu de la LPRPDE et des lois provinciales applicables. Contactez {PRIVACY_CONTACT} pour exercer ces droits.</p>

            <h2>8. Conservation</h2>
            <p>Les PHI sont conservées conformément aux exigences légales de tenue de dossiers applicables pendant que votre compte est actif (généralement 6 à 10 ans, selon votre juridiction et les exigences réglementaires de votre profession). Si vous fermez votre compte, les dossiers cliniques associés sont supprimés de façon permanente de nos systèmes; il incombe aux titulaires de compte de conserver toute copie requise par leurs propres obligations professionnelles de tenue de dossiers avant de fermer leur compte.</p>

            <h2>9. Transferts internationaux de données</h2>
            <p>Le service de transcription par défaut envoie les enregistrements à un fournisseur d’IA externe sans limiter leur traitement au Canada. Les renseignements identifiants de la consultation, y compris la voix du patient et l’enregistrement audio, peuvent donc être traités à l’extérieur du Canada. Les transcriptions, les notes et les documents sélectionnés peuvent aussi être envoyés à un fournisseur d’IA externe pour préparer des brouillons. Le traitement des données n’est donc pas limité au Canada. Le consentement du patient est requis; il ne change pas le lieu de traitement.</p><p>Les dossiers, documents et enregistrements conservés sont stockés dans les systèmes utilisés pour votre service. Le lieu de stockage et les fournisseurs d’IA dépendent du service convenu avec votre clinique. Nous ne garantissons pas ici un stockage ou un traitement exclusivement au Canada. Avant d’envoyer des renseignements de santé, demandez à <a href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a> la liste des fournisseurs et des pays de stockage et de traitement applicables à votre clinique.</p>

            <h2>10. Avis en cas d'atteinte</h2>
            <p>En cas d'atteinte aux mesures de sécurité touchant des renseignements personnels et présentant un risque réel de préjudice grave, nous aviserons les personnes touchées ainsi que le Commissariat à la protection de la vie privée du Canada (et tout autre organisme de réglementation requis), conformément à la LPRPDE et aux lois provinciales applicables, et conserverons un registre de ces atteintes pendant la période exigée par la loi.</p>

            <h2>11. Contact</h2>
            <p>Pour toute question : <a href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a></p>
          </>
        ) : (
          <>
            <p>GPTDoc ("we", "our") is committed to protecting the privacy and security of the Protected Health Information (PHI) and personal data you and your patients entrust to us. This Policy explains what we collect, how we use it, how we store it, and how we protect it.</p>

            <h2>1. Information we collect</h2>
            <ul>
              <li><strong>Account data:</strong> name, email, provincial medical licence number (for example, a CPSO number in Ontario), specialty, billing information.</li>
              <li><strong>Clinical data (PHI):</strong> patient records, notes, transcripts, lab results, prescriptions.</li>
              <li><strong>Usage data:</strong> access logs, IP addresses, device and browser metadata for security and audit purposes.</li>
            </ul>

            <p>We use Google Analytics only on our public website pages to count visits. Google Analytics does not run in the clinical app or receive patient information.</p>

            <h2>2. How we use your information</h2>
            <ul>
              <li>To provide and improve the GPTDoc service.</li>
              <li>To ensure security, fraud detection, and regulatory compliance.</li>
              <li>To provide customer support.</li>
            </ul>
            <p>We use AI services to transcribe recordings and prepare drafts at your request. Information sent for processing can include the patient’s voice, identifying details, and the notes or documents you select. This processing can take place outside Canada, as described in section 9. The clinician must confirm patient consent before recording and processing encounter information.</p>

            <h2>3. Legal basis (GDPR)</h2>
            <p>We process personal data on the following legal bases: performance of contract, legal obligations, legitimate interests (security), and consent where required.</p>

            <h2>4. HIPAA</h2>
            <p>GPTDoc does not claim HIPAA certification or offer a US healthcare compliance guarantee. Contact us before using the service for care subject to US requirements.</p>

            <h2>5. Canadian privacy compliance (PIPEDA and provincial health information laws)</h2>
            <p>For Canadian customers, GPTDoc is designed to comply with the federal <em>Personal Information Protection and Electronic Documents Act</em> (PIPEDA) and, where applicable, provincial health-specific privacy legislation (e.g., Ontario's <em>Personal Health Information Protection Act</em>, Alberta's <em>Health Information Act</em>, and the equivalent statutes in Manitoba and Nova Scotia).</p>
            <p>Where GPTDoc processes personal health information on behalf of a physician or clinic, that physician or clinic remains the health information custodian (or equivalent) responsible for the information; GPTDoc acts as their information management service provider / agent, contractually bound to use the information only to provide the service.</p>
            <p>We follow PIPEDA's 10 fair information principles, including accountability, identifying purposes, limiting collection/use/disclosure/retention, consent, accuracy, safeguards, openness, individual access, and the ability to challenge our compliance. Our designated Canadian Privacy Officer can be reached at <a href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a>.</p>

            <h2>6. Service providers</h2>
            <p>We use database services for clinical records and account information, file-storage services for uploaded documents and retained encounter audio, and AI services for transcription and drafting. The information shared depends on the feature you use. Section 9 explains international processing and how to obtain the providers and locations that apply to your service.</p>

            <h2>7. Your rights</h2>
            <p>You have the right to access, rectify, erase, port, and object to processing of your personal data. Individuals in Canada may also request access to and correction of their personal information under PIPEDA and applicable provincial law. Contact {PRIVACY_CONTACT} to exercise these rights.</p>

            <h2>8. Data retention</h2>
            <p>PHI is retained per applicable legal record-keeping requirements while your account is active (typically 6–10 years, depending on your jurisdiction and profession's regulatory requirements). If you close your account, associated clinical records are permanently deleted from our systems; account owners are responsible for retaining any copies required by their own professional record-keeping obligations before closing an account.</p>

            <h2>9. International data transfers</h2>
            <p>The default transcription service sends recordings to an external AI provider without restricting processing to Canada. Identifiable encounter information, including the patient’s voice and consultation audio, can therefore be processed outside Canada. Transcripts, notes, and selected documents can also be sent to an external AI provider to prepare drafts. Processing is therefore not limited to Canada. Patient consent is required; consent does not change where processing takes place.</p><p>Retained records, documents, and recordings are stored in the systems used to provide your service. Storage locations and AI providers depend on the service agreed with your clinic. We do not promise Canada-only storage or processing here. Before submitting health information, contact <a href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a> for the providers and countries of storage and processing that apply to your clinic.</p>

            <h2>10. Breach notification</h2>
            <p>In the event of a breach of security safeguards involving personal information that creates a real risk of significant harm, we will notify affected individuals and the Office of the Privacy Commissioner of Canada (and any other required regulator) as required by PIPEDA and applicable provincial law, and will maintain records of all such breaches for the legally required period.</p>

            <h2>11. Contact</h2>
            <p>Questions? Email <a href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a>.</p>
          </>
        )}
      </article>
    </div>
    </>
  );
};

export default Privacy;
