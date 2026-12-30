import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { PublicMeta } from "@/components/public/PublicMeta";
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
const LAST_UPDATED = new Date("2026-12-30T00:00:00Z");

/**
 * Where data-subject requests go.
 *
 * Compiled in at build time (VITE_PRIVACY_CONTACT). An undeliverable contact
 * on a privacy policy is a compliance defect: PIPEDA requires a reachable
 * route for access, correction and erasure requests. The compose example
 * sets this to the operator of this repository. Override per deployment.
 */
const PRIVACY_CONTACT =
  (import.meta.env.VITE_PRIVACY_CONTACT as string | undefined)?.trim() ||
  "privacy@gptdoc.ai";

const Privacy = () => {
  const { language } = useLanguage();
  const isFr = language === "fr";
  const { hash } = useLocation();

  // A link from another page to /privacy#contact: the router does not scroll
  // to a fragment on a client-side navigation, and this page is lazy-loaded, so
  // the heading exists by the time this runs.
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);

  return (
    <>
      <PublicMeta
        path="/privacy"
        title={isFr ? "Politique de confidentialité" : "Privacy Policy"}
        description={isFr
          ? "Les renseignements que traite GPTDoc, qui peut les voir, vos droits, et comment nous joindre."
          : "What information GPTDoc handles, who can see it, your rights, and how to contact us."}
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
        <h1>{isFr ? "Politique de confidentialité" : "Privacy Policy"}</h1>
        <p className="text-sm text-muted-foreground">
          {isFr ? "Dernière mise à jour :" : "Last updated:"} {LAST_UPDATED.toLocaleDateString(isFr ? "fr-FR" : "en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })}
        </p>

        {isFr ? (
          <>
            <p>GPTDoc ("nous", "notre") s'engage à protéger la confidentialité et la sécurité des informations de santé protégées (PHI) et des données personnelles que vous et vos patients nous confiez. Cette politique décrit comment nous collectons, utilisons, stockons et protégeons vos données.</p>

            <h2>1. Données que nous collectons</h2>
            <ul>
              <li><strong>Données de compte :</strong> nom, courriel, numéro de permis provincial (numéro CPSO en Ontario), spécialité, informations de facturation.</li>
              <li><strong>Données cliniques (PHI) :</strong> dossiers patients, notes, enregistrements audio et transcriptions des consultations, documents téléversés et le texte qui en est extrait, résultats de laboratoire, prescriptions, lettres et formulaires.</li>
              <li><strong>Données transmises par les patients :</strong> réponses à un questionnaire avant la visite, et leurs corrections, envoyées par le portail patient.</li>
              <li><strong>Au sein d'un cabinet :</strong> lorsqu'une clinicienne ou un clinicien confie une tâche à un collègue, ce collègue voit les consignes écrites pour lui, pas le dossier. Les dates d'absence et le remplaçant choisi, ainsi que les formulaires vierges publiés, sont visibles par les membres du même cabinet.</li>
              <li><strong>Personnel de bureau de la clinique :</strong> lorsqu'une clinicienne ou un clinicien ouvre son horaire au personnel de bureau de sa clinique, ce personnel voit ses rendez-vous (heure, nom du patient, type de visite et statut), les visites de suivi à planifier à sa demande, ainsi que la date de naissance, les coordonnées et le numéro de carte santé de ses patients. Il peut prendre et modifier des rendez-vous, inscrire des patients et corriger leurs coordonnées. Les membres du personnel que la clinique désigne pour la facturation voient aussi la vérification des cartes santé et l'état des demandes de paiement. Le personnel de bureau ne voit pas les notes, les enregistrements, les ordonnances ni les résultats. L'accès est fermé tant que le clinicien ne l'ouvre pas, il peut le refermer à tout moment, et chaque consultation et modification est consignée dans son journal d'audit.</li>
              <li><strong>Données d'utilisation :</strong> journaux d'accès, adresses IP, appareil et navigateur, à des fins de sécurité et d'audit.</li>
            </ul>

            <h2>2. Comment nous utilisons vos données</h2>
            <ul>
              <li>Fournir et améliorer le service GPTDoc.</li>
              <li>Assurer la sécurité, la détection des fraudes et la conformité réglementaire.</li>
              <li>Fournir un support client.</li>
            </ul>
            <p>Les fonctions d’IA transmettent l’audio pour la transcription et le texte pertinent pour la rédaction. Les outils de dossier activés transmettent également les notes et documents sélectionnés par le clinicien, après enregistrement du consentement du patient. Ces demandes produisent les résultats demandés, sans entraîner de modèle dans GPTDoc. Les conditions de conservation et d’utilisation du fournisseur doivent aussi être confirmées pour votre clinique. La section 9 décrit les transferts hors du Canada.</p>

            <h2>3. Base légale (RGPD)</h2>
            <p>Nous traitons les données personnelles sur les bases légales suivantes : exécution du contrat, obligations légales, intérêts légitimes (sécurité), et consentement lorsque requis.</p>

            <h2>4. HIPAA</h2>
            <p>GPTDoc ne revendique pas la conformité HIPAA. Avant une utilisation aux États-Unis, la clinique doit faire examiner les accords requis, y compris un accord d’associé commercial, ainsi que l’hébergement et les mesures de sécurité. Les mesures techniques de protection ne constituent pas une certification.</p>

            <h2>5. Confidentialité au Canada (LPRPDE et lois provinciales sur les renseignements de santé)</h2>
            <p>GPTDoc est conçu pour appuyer les obligations de la <em>Loi sur la protection des renseignements personnels et les documents électroniques</em> (LPRPDE) fédérale et, le cas échéant, des lois provinciales sur les renseignements de santé (p. ex. la <em>Loi sur la protection des renseignements personnels sur la santé</em> [LPRPS] de l'Ontario, la <em>Health Information Act</em> de l'Alberta, ou les lois équivalentes du Manitoba et de la Nouvelle-Écosse) : responsabilisation, limitation de la collecte, consentement, mesures de sécurité, transparence, et accès et correction des renseignements. GPTDoc ne revendique pas une conformité certifiée ou achevée à la LPRPDE ou à la LPRPS.</p>
            <p>La conformité dépend de mesures que ce logiciel ne peut pas mettre en place à lui seul : les contrats de la clinique et de l'exploitant, un hébergement au Canada, un pont vidéo privé configuré, des sauvegardes chiffrées hors machine, et des ententes de traitement signées avec chaque sous-traitant. Les mesures techniques de protection ne constituent pas une certification.</p>
            <p>Lorsque GPTDoc traite des renseignements personnels sur la santé pour le compte d'un médecin ou d'une clinique, ce dernier demeure le dépositaire des renseignements de santé (ou l'équivalent) responsable de ces renseignements; GPTDoc agit comme fournisseur de services de gestion de l'information / mandataire, lié par contrat à n'utiliser ces renseignements que pour fournir le service.</p>
            <p>Nous appliquons les principes d'équité dans le traitement de l'information de la LPRPDE — responsabilisation, détermination des fins, limitation de la collecte/utilisation/conservation, consentement, exactitude, mesures de sécurité, transparence, accès aux renseignements personnels et possibilité de contester notre traitement — comme cadre de travail, et non comme une certification achevée. Notre responsable désigné de la protection de la vie privée au Canada peut être joint à <strong>{PRIVACY_CONTACT}</strong>.</p>

            <h2>6. Sous-traitants</h2>
            <p>Nous faisons appel aux sous-traitants suivants. Un accord de traitement des données doit être en place avec chacun d'eux avant tout traitement de renseignements de santé en production :</p>
            <ul>
              <li><strong>Base de données :</strong> PostgreSQL, pour les comptes et dossiers. Le pays d’hébergement doit être confirmé pour votre clinique avant l’utilisation de données patient.</li>
              <li><strong>Stockage de fichiers :</strong> stockage d'objets compatible S3, pour les documents téléversés et les enregistrements audio des consultations.</li>
              <li><strong>Traitement IA :</strong> les fournisseurs configurés pour la rédaction et la transcription. Par défaut, le logiciel envoie le texte à DeepSeek, qui conserve les données en Chine. Les enregistrements sont envoyés à un fournisseur de transcription distinct. Les deux sont considérés comme un traitement hors du Canada.</li>
              <li><strong>Appels vidéo :</strong> les liens de rendez-vous ouvrent la plateforme choisie par la clinique. GPTDoc ne fournit pas lui-même de service de vidéoconsultation.</li>
            </ul>

            <h2>7. Vos droits</h2>
            <p>Vous disposez des droits d'accès, de rectification, d'effacement, de portabilité et d'opposition. Les personnes au Canada peuvent également demander l'accès à leurs renseignements personnels et leur correction en vertu de la LPRPDE et des lois provinciales applicables. Contactez {PRIVACY_CONTACT} pour exercer ces droits.</p>

            <h2>8. Conservation</h2>
            <p>Les PHI sont conservées conformément aux exigences légales de tenue de dossiers applicables pendant que votre compte est actif (généralement 6 à 10 ans, selon votre juridiction et les exigences réglementaires de votre profession). Si vous fermez votre compte, vos dossiers et tout ce qui y est classé — notes, lettres, demandes de consultation, résumés pré-visite, signes vitaux, ordonnances, demandes et résultats de laboratoire, vaccins, rendez-vous, tâches et relais, rapports d'admission des patients, formulaires, documents et enregistrements — sont supprimés de façon permanente de nos systèmes, ainsi que vos fichiers téléversés. Nous conservons le journal d'audit (qui a consulté ou modifié un dossier), les enregistrements de connexion et l'historique des consentements à l'IA et des fusions de dossiers, dont aucun ne contient le contenu des dossiers. Les données des outils hors pilote (demandes de paiement, plans de soins, feuilles de suivi) ne sont pas supprimées automatiquement; communiquez avec nous pour les faire supprimer. Il incombe aux titulaires de compte de conserver toute copie requise par leurs propres obligations professionnelles de tenue de dossiers avant de fermer leur compte.</p>

            <h2>9. Transferts internationaux de données</h2>
            <p>Les renseignements identifiables de la consultation, y compris la voix enregistrée, sont envoyés aux fournisseurs d’IA pour la transcription et la rédaction lorsque le clinicien utilise ces fonctions. Par défaut, le texte est envoyé à DeepSeek, qui conserve les données en Chine, et les enregistrements sont envoyés à un fournisseur de transcription distinct. Les deux sont considérés comme des fournisseurs hors du Canada. Utiliser ces services implique donc un transfert hors du Canada; une base de données hébergée au Canada ne rend pas ce traitement IA canadien.</p>
            <p>Le service de production refuse le traitement IA tant que sa configuration de traitement des données n’a pas été approuvée par l’exploitant. Le clinicien doit confirmer le consentement du patient. L’avis affiché indique si le traitement est déclaré au Canada ou hors du Canada. Un autre fournisseur peut être configuré, mais une déclaration d’hébergement ne constitue pas une vérification indépendante.</p>
            <p>Les dossiers, documents et enregistrements conservés sont stockés dans les services de base de données et de fichiers configurés pour GPTDoc. Cette politique ne garantit pas que tous ces services se trouvent au Canada. Avant de transmettre des renseignements patient, demandez à <a href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a> la liste des fournisseurs, les pays de traitement et les conditions de conservation applicables à votre clinique.</p>

            <h2>10. Avis en cas d'atteinte</h2>
            <p>En cas d'atteinte aux mesures de sécurité touchant des renseignements personnels et présentant un risque réel de préjudice grave, nous aviserons les personnes touchées ainsi que le Commissariat à la protection de la vie privée du Canada (et tout autre organisme de réglementation requis), conformément à la LPRPDE et aux lois provinciales applicables, et conserverons un registre de ces atteintes pendant la période exigée par la loi.</p>

            <h2 id="contact">11. Contact</h2>
            <p>Pour toute question : <a href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a></p>
          </>
        ) : (
          <>
            <p>GPTDoc ("we", "our") is committed to protecting the privacy and security of the Protected Health Information (PHI) and personal data you and your patients entrust to us. This Policy explains what we collect, how we use it, how we store it, and how we protect it.</p>

            <h2>1. Information we collect</h2>
            <ul>
              <li><strong>Account data:</strong> name, email, provincial licence number (CPSO number in Ontario), specialty, billing information.</li>
              <li><strong>Clinical data (PHI):</strong> patient records, notes, encounter audio and transcripts, uploaded documents and the text read from them, lab results, prescriptions, letters and forms.</li>
              <li><strong>Information patients send:</strong> answers to a pre-visit questionnaire, and corrections to it, submitted through the patient portal.</li>
              <li><strong>Within a practice:</strong> when a clinician hands a task to a colleague, the colleague sees the instructions written for them, not the chart. Away dates and the chosen backup, and blank forms published to the practice, are visible to members of the same practice.</li>
              <li><strong>A clinic's office staff:</strong> when a clinician opens their schedule to their clinic's office staff, those staff see the clinician's visits (time, patient name, visit type and status), the follow-up visits the clinician asks them to book, and the clinician's patients' date of birth, contact details and health card number. They can book and change visits, register patients and correct contact details. Staff the clinic names for billing also see health card checks and the status of claims. Office staff do not see notes, recordings, prescriptions or results. The schedule is closed to them until the clinician opens it, the clinician can close it again at any time, and each look and change is recorded in the clinician's audit log.</li>
              <li><strong>Usage data:</strong> access logs, IP addresses, device and browser metadata for security and audit purposes.</li>
            </ul>

            <h2>2. How we use your information</h2>
            <ul>
              <li>To provide and improve the GPTDoc service.</li>
              <li>To ensure security, fraud detection, and regulatory compliance.</li>
              <li>To provide customer support.</li>
            </ul>
            <p>AI features send encounter audio for transcription and relevant text for drafting. Enabled chart tools also send the notes and documents selected by the clinician, after the patient’s AI-processing consent has been recorded. These requests produce the requested results rather than train a model within GPTDoc. The provider’s own retention and data-use terms must also be confirmed for your clinic. Section 9 explains processing outside Canada.</p>

            <h2>3. Legal basis (GDPR)</h2>
            <p>We process personal data on the following legal bases: performance of contract, legal obligations, legitimate interests (security), and consent where required.</p>

            <h2>4. HIPAA</h2>
            <p>Before use in the United States, the clinic must arrange a review of the required agreements, including a Business Associate Agreement, hosting and security practices. Technical safeguards are not a certification.</p>

            <h2>5. Canadian privacy (PIPEDA and provincial health information laws)</h2>
            <p>GPTDoc is built to support the obligations of the federal <em>Personal Information Protection and Electronic Documents Act</em> (PIPEDA) and, where applicable, provincial health-information legislation (e.g., Ontario's <em>Personal Health Information Protection Act</em> [PHIPA], Alberta's <em>Health Information Act</em>, and the equivalent statutes in Manitoba and Nova Scotia): accountability, limiting collection, consent, safeguards, openness, and individual access and correction. GPTDoc does not claim certified or completed compliance with PIPEDA or PHIPA.</p>
            <p>Compliance depends on measures no one can finish from this software alone: the clinic's and operator's agreements, hosting in Canada, a configured private video bridge, encrypted off-machine backups, and signed data-processing agreements with each subprocessor. Technical safeguards are not a certification.</p>
            <p>Where GPTDoc processes personal health information on behalf of a physician or clinic, that physician or clinic remains the health information custodian (or equivalent) responsible for the information; GPTDoc acts as their information management service provider / agent, contractually bound to use the information only to provide the service.</p>
            <p>We follow PIPEDA's fair information principles — accountability, identifying purposes, limiting collection/use/disclosure/retention, consent, accuracy, safeguards, openness, individual access, and the ability to challenge our handling — as a framework rather than as a completed certification. Our designated Canadian Privacy Officer can be reached at <strong>{PRIVACY_CONTACT}</strong>.</p>

            <h2>6. Subprocessors</h2>
            <p>We use the following subprocessors. A data-processing agreement must be in place with each of them before any production processing of health information:</p>
            <ul>
              <li><strong>Database:</strong> PostgreSQL, for accounts and records. Its hosting country must be confirmed for your clinic before patient data is used.</li>
              <li><strong>File storage:</strong> S3-compatible object storage, for uploaded documents and encounter audio recordings.</li>
              <li><strong>AI processing:</strong> the configured drafting and transcription providers. By default, the software sends text to DeepSeek, which stores data in China. Recordings go to a separate transcription provider. Both are treated as processing outside Canada.</li>
              <li><strong>Video calls:</strong> appointment links open the platform selected by the clinic. GPTDoc does not itself provide a video-visit service.</li>
            </ul>

            <h2>7. Your rights</h2>
            <p>You have the right to access, rectify, erase, port, and object to processing of your personal data. Individuals in Canada may also request access to and correction of their personal information under PIPEDA and applicable provincial law. Contact {PRIVACY_CONTACT} to exercise these rights.</p>

            <h2>8. Data retention</h2>
            <p>Working-audio uploads use short-lived links. An upload already in progress may finish after a recording or account is closed, so deletion includes follow-up cleanup. We temporarily retain opaque upload references, sizes and checksums to find and remove those files; these references do not contain audio, transcripts or patient names. Cleanup retries continue when storage is unavailable. After deletion is confirmed, orphaned references are removed after a seven-day recheck period. References linked to an existing recording remain to prevent stale sessions from reopening it.</p>
            <p>PHI is retained per applicable legal record-keeping requirements while your account is active (typically 6–10 years, depending on your jurisdiction and profession's regulatory requirements). If you close your account, your charts and everything filed in them — notes, letters, referrals, pre-visit briefs, vitals, prescriptions, lab orders and results, immunizations, appointments, tasks and handoffs, patient intake reports, forms, documents and recordings — are permanently deleted from our systems, along with your uploaded files. We keep the audit log (who opened or changed a record), sign-in records and the AI-consent and chart-merge history, none of which contains chart content. Records from tools outside the pilot (billing claims, care plans, flowsheets) are not removed automatically; contact us to have them removed. Account owners are responsible for retaining any copies required by their own professional record-keeping obligations before closing an account.</p>

            <h2>9. International data transfers</h2>
            <p>Calling from the clinic number is optional and off by default. If your clinic enables it, its telephone provider, Twilio, receives the clinic numbers to ring the front desk. If staff confirm the connection, Twilio also receives the patient’s phone number and carries the call audio. GPTDoc does not send the chart or patient name, or request call recording or transcription. The provider and telephone networks may process call data outside Canada; ask your clinic about its provider terms and retention.</p>
            <p>Identifiable encounter information, including the patient’s recorded voice, is sent to AI providers for transcription and drafting when a clinician uses these features. By default, text is sent to DeepSeek, which stores data in China, and recordings are sent to a separate transcription provider. Both are treated as providers outside Canada. Using these services therefore involves a transfer outside Canada; hosting the database in Canada does not make this AI processing Canadian.</p>
            <p>The production service refuses AI processing until the operator has approved its data-processing configuration. The clinician must confirm the patient’s consent, and the displayed notice identifies whether processing is declared to occur in Canada or outside Canada. A different provider can be configured, but a hosting declaration is not independent verification.</p>
            <p>Retained records, documents and recordings are stored in GPTDoc’s configured database and file-storage services. This policy does not guarantee that all those services are located in Canada. Before uploading patient information, contact <a href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a> for the providers, processing countries and retention terms that apply to your clinic.</p>

            <h2>10. Breach notification</h2>
            <p>In the event of a breach of security safeguards involving personal information that creates a real risk of significant harm, we will notify affected individuals and the Office of the Privacy Commissioner of Canada (and any other required regulator) as required by PIPEDA and applicable provincial law, and will maintain records of all such breaches for the legally required period.</p>

            <h2 id="contact">11. Contact</h2>
            <p>Questions? Email <a href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a>.</p>
          </>
        )}
      </article>
    </div>
    </>
  );
};

export default Privacy;
