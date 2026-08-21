import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { useLanguage } from "@/hooks/useLanguage";
import { LanguageToggle } from "@/components/LanguageToggle";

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
const LAST_UPDATED = new Date("2026-08-12T00:00:00Z");

/**
 * Where data-subject requests go.
 *
 * Deliberately not a plausible-looking address. This was "privacy@gptdoc" in
 * six places — no top-level domain, so undeliverable — and an undeliverable
 * contact on a privacy policy is a compliance defect in itself: PIPEDA and the
 * GDPR both require a reachable route for access, correction and erasure
 * requests, and the app has no configured domain to derive one from.
 *
 * Rendered as an obvious blank rather than quietly fixed to something invented,
 * because the right value is a business fact nobody has supplied yet. It must
 * be set before this page is served to anyone.
 */
const PRIVACY_CONTACT = "[privacy contact not yet configured]";

const Privacy = () => {
  const { language } = useLanguage();
  const isFr = language === "fr";

  return (
    <>
      <Helmet>
        <title>Privacy Policy — GPTDoc</title>
        <meta name="description" content="GPTDoc privacy policy: how we handle data, your rights, and how to contact us." />
        <link rel="canonical" href="https://id-preview--42ccaa39-d906-4f75-9f46-99f2dfc8c8c3.lovable.app/privacy" />
        <meta property="og:title" content="Privacy Policy — GPTDoc" />
        <meta property="og:url" content="https://id-preview--42ccaa39-d906-4f75-9f46-99f2dfc8c8c3.lovable.app/privacy" />
      </Helmet>
      <div className="min-h-screen bg-background">
      <nav className="border-b border-border bg-background/80 backdrop-blur">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center justify-between">
          <Button variant="ghost" size="sm" asChild>
            <Link to="/"><ArrowLeft className="w-4 h-4 mr-2" />{isFr ? "Retour" : "Back"}</Link>
          </Button>
          <LanguageToggle />
        </div>
      </nav>

      <article className="max-w-3xl mx-auto px-4 py-12 prose dark:prose-invert prose-headings:text-foreground prose-p:text-muted-foreground prose-li:text-muted-foreground prose-strong:text-foreground">
        <h1>{isFr ? "Politique de confidentialité" : "Privacy Policy"}</h1>
        <p className="text-sm text-muted-foreground">
          {isFr ? "Dernière mise à jour :" : "Last updated:"} {LAST_UPDATED.toLocaleDateString(isFr ? "fr-FR" : "en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })}
        </p>

        {isFr ? (
          <>
            <p>GPTDoc ("nous", "notre") s'engage à protéger la confidentialité et la sécurité des informations de santé protégées (PHI) et des données personnelles que vous et vos patients nous confiez. Cette politique décrit comment nous collectons, utilisons, stockons et protégeons vos données.</p>

            <h2>1. Données que nous collectons</h2>
            <ul>
              <li><strong>Données de compte :</strong> nom, email, numéro NPI, spécialité, informations de facturation.</li>
              <li><strong>Données cliniques (PHI) :</strong> dossiers patients, notes, transcriptions, résultats de laboratoire, prescriptions.</li>
              <li><strong>Données d'utilisation :</strong> journaux d'accès, adresses IP, appareil et navigateur, à des fins de sécurité et d'audit.</li>
            </ul>

            <h2>2. Comment nous utilisons vos données</h2>
            <ul>
              <li>Fournir et améliorer le service GPTDoc.</li>
              <li>Assurer la sécurité, la détection des fraudes et la conformité réglementaire.</li>
              <li>Fournir un support client.</li>
            </ul>
            <p>Nous <strong>n'entraînons jamais</strong> de modèles d'IA sur vos données patient. Les fonctions d'IA sont exécutées via des fournisseurs sans rétention, sous accord de traitement des données (BAA / DPA).</p>

            <h2>3. Base légale (RGPD)</h2>
            <p>Nous traitons les données personnelles sur les bases légales suivantes : exécution du contrat, obligations légales, intérêts légitimes (sécurité), et consentement lorsque requis.</p>

            <h2>4. Conformité HIPAA</h2>
            <p>Pour les clients américains couverts par HIPAA, GPTDoc agit en tant qu'associé commercial (Business Associate) et signe un accord d'associé commercial (BAA). Toutes les PHI sont chiffrées au repos (AES-256) et en transit (TLS 1.3), avec RLS et journaux d'audit inviolables.</p>

            <h2>5. Conformité canadienne (LPRPDE et lois provinciales sur les renseignements de santé)</h2>
            <p>Pour les clients canadiens, GPTDoc est conçu pour se conformer à la <em>Loi sur la protection des renseignements personnels et les documents électroniques</em> (LPRPDE) fédérale et, le cas échéant, aux lois provinciales spécifiques aux renseignements de santé (p. ex. la <em>Loi sur la protection des renseignements personnels sur la santé</em> de l'Ontario, la <em>Health Information Act</em> de l'Alberta, ou les lois équivalentes du Manitoba et de la Nouvelle-Écosse).</p>
            <p>Lorsque GPTDoc traite des renseignements personnels sur la santé pour le compte d'un médecin ou d'une clinique, ce dernier demeure le dépositaire des renseignements de santé (ou l'équivalent) responsable de ces renseignements; GPTDoc agit comme fournisseur de services de gestion de l'information / mandataire, lié par contrat à n'utiliser ces renseignements que pour fournir le service.</p>
            <p>Nous appliquons les 10 principes relatifs à l'équité dans le traitement de l'information de la LPRPDE, notamment la responsabilisation, la détermination des fins, la limitation de la collecte/utilisation/conservation, le consentement, l'exactitude, les mesures de sécurité, la transparence, l'accès aux renseignements personnels et la possibilité de contester notre conformité. Notre responsable désigné de la protection de la vie privée au Canada peut être joint à <strong>{PRIVACY_CONTACT}</strong>.</p>

            <h2>6. Sous-traitants</h2>
            <p>Nous faisons appel aux sous-traitants suivants. Un accord de traitement des données doit être en place avec chacun d'eux avant tout traitement de renseignements de santé en production :</p>
            <ul>
              <li><strong>Base de données :</strong> PostgreSQL auto-hébergé, exploité par GPTDoc. Les données des clients canadiens doivent résider dans une région canadienne (ca-central-1).</li>
              <li><strong>Stockage de fichiers :</strong> stockage d'objets compatible S3, pour les documents téléversés et les enregistrements audio des consultations.</li>
              <li><strong>Inférence IA :</strong> Google (modèles Gemini), via la passerelle IA de Lovable, utilisée pour la documentation clinique, le clavardage, l'OCR, la transcription et les fonctions d'aide à la décision.</li>
              <li><strong>Vidéoconsultation :</strong> Jitsi Meet, pour les rendez-vous vidéo.</li>
            </ul>

            <h2>7. Vos droits</h2>
            <p>Vous disposez des droits d'accès, de rectification, d'effacement, de portabilité et d'opposition. Les personnes au Canada peuvent également demander l'accès à leurs renseignements personnels et leur correction en vertu de la LPRPDE et des lois provinciales applicables. Contactez {PRIVACY_CONTACT} pour exercer ces droits.</p>

            <h2>8. Conservation</h2>
            <p>Les PHI sont conservées conformément aux exigences légales de tenue de dossiers applicables pendant que votre compte est actif (généralement 6 à 10 ans, selon votre juridiction et les exigences réglementaires de votre profession). Si vous fermez votre compte, les dossiers cliniques associés sont supprimés de façon permanente de nos systèmes; il incombe aux titulaires de compte de conserver toute copie requise par leurs propres obligations professionnelles de tenue de dossiers avant de fermer leur compte.</p>

            <h2>9. Transferts internationaux de données</h2>
            <p>Les données des clients de l'UE sont stockées par défaut dans des régions de l'UE. Les données des clients canadiens sont stockées dans la région canadienne de Supabase. Certaines fonctionnalités — notamment la documentation assistée par IA, le clavardage, l'OCR et l'aide à la décision clinique — envoient les données pertinentes à notre sous-traitant IA à des fins de traitement, ce qui peut impliquer un transfert de données à l'extérieur du Canada. Nous nous appuyons sur des garanties contractuelles (y compris des clauses contractuelles types, le cas échéant) avec tous les sous-traitants qui traitent des données à l'extérieur de leur région d'origine.</p>

            <h2>10. Avis en cas d'atteinte</h2>
            <p>En cas d'atteinte aux mesures de sécurité touchant des renseignements personnels et présentant un risque réel de préjudice grave, nous aviserons les personnes touchées ainsi que le Commissariat à la protection de la vie privée du Canada (et tout autre organisme de réglementation requis), conformément à la LPRPDE et aux lois provinciales applicables, et conserverons un registre de ces atteintes pendant la période exigée par la loi.</p>

            <h2>11. Contact</h2>
            <p>Pour toute question : <strong>{PRIVACY_CONTACT}</strong></p>
          </>
        ) : (
          <>
            <p>GPTDoc ("we", "our") is committed to protecting the privacy and security of the Protected Health Information (PHI) and personal data you and your patients entrust to us. This Policy explains what we collect, how we use it, how we store it, and how we protect it.</p>

            <h2>1. Information we collect</h2>
            <ul>
              <li><strong>Account data:</strong> name, email, NPI number, specialty, billing information.</li>
              <li><strong>Clinical data (PHI):</strong> patient records, notes, transcripts, lab results, prescriptions.</li>
              <li><strong>Usage data:</strong> access logs, IP addresses, device and browser metadata for security and audit purposes.</li>
            </ul>

            <h2>2. How we use your information</h2>
            <ul>
              <li>To provide and improve the GPTDoc service.</li>
              <li>To ensure security, fraud detection, and regulatory compliance.</li>
              <li>To provide customer support.</li>
            </ul>
            <p>We <strong>never</strong> train AI models on your patient data. AI features run through zero-retention providers operating under a Business Associate Agreement (BAA) or Data Processing Agreement (DPA).</p>

            <h2>3. Legal basis (GDPR)</h2>
            <p>We process personal data on the following legal bases: performance of contract, legal obligations, legitimate interests (security), and consent where required.</p>

            <h2>4. HIPAA compliance</h2>
            <p>For US customers covered by HIPAA, GPTDoc acts as a Business Associate and signs a BAA. All PHI is encrypted at rest (AES-256) and in transit (TLS 1.3), with Row-Level Security and tamper-evident audit logs.</p>

            <h2>5. Canadian privacy compliance (PIPEDA and provincial health information laws)</h2>
            <p>For Canadian customers, GPTDoc is designed to comply with the federal <em>Personal Information Protection and Electronic Documents Act</em> (PIPEDA) and, where applicable, provincial health-specific privacy legislation (e.g., Ontario's <em>Personal Health Information Protection Act</em>, Alberta's <em>Health Information Act</em>, and the equivalent statutes in Manitoba and Nova Scotia).</p>
            <p>Where GPTDoc processes personal health information on behalf of a physician or clinic, that physician or clinic remains the health information custodian (or equivalent) responsible for the information; GPTDoc acts as their information management service provider / agent, contractually bound to use the information only to provide the service.</p>
            <p>We follow PIPEDA's 10 fair information principles, including accountability, identifying purposes, limiting collection/use/disclosure/retention, consent, accuracy, safeguards, openness, individual access, and the ability to challenge our compliance. Our designated Canadian Privacy Officer can be reached at <strong>{PRIVACY_CONTACT}</strong>.</p>

            <h2>6. Subprocessors</h2>
            <p>We use the following subprocessors. A data-processing agreement must be in place with each of them before any production processing of health information:</p>
            <ul>
              <li><strong>Database:</strong> self-hosted PostgreSQL, operated by GPTDoc. Canadian customer data must reside in a Canadian region (ca-central-1).</li>
              <li><strong>File storage:</strong> S3-compatible object storage, for uploaded documents and encounter audio recordings.</li>
              <li><strong>AI inference:</strong> Google (Gemini models), accessed through Lovable's AI gateway, used for clinical documentation, chat, OCR, transcription, and decision-support features.</li>
              <li><strong>Video visits:</strong> Jitsi Meet, for video appointments.</li>
            </ul>

            <h2>7. Your rights</h2>
            <p>You have the right to access, rectify, erase, port, and object to processing of your personal data. Individuals in Canada may also request access to and correction of their personal information under PIPEDA and applicable provincial law. Contact {PRIVACY_CONTACT} to exercise these rights.</p>

            <h2>8. Data retention</h2>
            <p>PHI is retained per applicable legal record-keeping requirements while your account is active (typically 6–10 years, depending on your jurisdiction and profession's regulatory requirements). If you close your account, associated clinical records are permanently deleted from our systems; account owners are responsible for retaining any copies required by their own professional record-keeping obligations before closing an account.</p>

            <h2>9. International data transfers</h2>
            <p>EU customer data is stored in EU regions by default. Canadian customer data is stored in Supabase's Canadian region. Certain features — specifically AI-assisted documentation, chat, OCR, and clinical decision support — send the relevant data to our AI subprocessor for processing, which may involve a transfer of data outside Canada. We rely on contractual safeguards (including Standard Contractual Clauses where applicable) with all subprocessors that process data outside its region of origin.</p>

            <h2>10. Breach notification</h2>
            <p>In the event of a breach of security safeguards involving personal information that creates a real risk of significant harm, we will notify affected individuals and the Office of the Privacy Commissioner of Canada (and any other required regulator) as required by PIPEDA and applicable provincial law, and will maintain records of all such breaches for the legally required period.</p>

            <h2>11. Contact</h2>
            <p>Questions? Email <strong>{PRIVACY_CONTACT}</strong>.</p>
          </>
        )}
      </article>
    </div>
    </>
  );
};

export default Privacy;
