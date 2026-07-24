import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { useLanguage } from "@/hooks/useLanguage";
import { LanguageToggle } from "@/components/LanguageToggle";

const Privacy = () => {
  const { language } = useLanguage();
  const isFr = language === "fr";

  return (
    <div className="min-h-screen bg-background">
      <nav className="border-b border-border bg-background/80 backdrop-blur">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center justify-between">
          <Button variant="ghost" size="sm" asChild>
            <Link to="/"><ArrowLeft className="w-4 h-4 mr-2" />{isFr ? "Retour" : "Back"}</Link>
          </Button>
          <LanguageToggle />
        </div>
      </nav>

      <article className="max-w-3xl mx-auto px-4 py-12 prose prose-invert prose-headings:text-foreground prose-p:text-muted-foreground prose-li:text-muted-foreground prose-strong:text-foreground">
        <h1>{isFr ? "Politique de confidentialité" : "Privacy Policy"}</h1>
        <p className="text-sm text-muted-foreground">
          {isFr ? "Dernière mise à jour :" : "Last updated:"} {new Date().toLocaleDateString(isFr ? "fr-FR" : "en-US", { year: "numeric", month: "long", day: "numeric" })}
        </p>

        {isFr ? (
          <>
            <p>DocNotes ("nous", "notre") s'engage à protéger la confidentialité et la sécurité des informations de santé protégées (PHI) et des données personnelles que vous et vos patients nous confiez. Cette politique décrit comment nous collectons, utilisons, stockons et protégeons vos données.</p>

            <h2>1. Données que nous collectons</h2>
            <ul>
              <li><strong>Données de compte :</strong> nom, email, numéro NPI, spécialité, informations de facturation.</li>
              <li><strong>Données cliniques (PHI) :</strong> dossiers patients, notes, transcriptions, résultats de laboratoire, prescriptions.</li>
              <li><strong>Données d'utilisation :</strong> journaux d'accès, adresses IP, appareil et navigateur, à des fins de sécurité et d'audit.</li>
            </ul>

            <h2>2. Comment nous utilisons vos données</h2>
            <ul>
              <li>Fournir et améliorer le service DocNotes.</li>
              <li>Assurer la sécurité, la détection des fraudes et la conformité réglementaire.</li>
              <li>Fournir un support client.</li>
            </ul>
            <p>Nous <strong>n'entraînons jamais</strong> de modèles d'IA sur vos données patient. Les fonctions d'IA sont exécutées via des fournisseurs sans rétention, sous accord de traitement des données (BAA / DPA).</p>

            <h2>3. Base légale (RGPD)</h2>
            <p>Nous traitons les données personnelles sur les bases légales suivantes : exécution du contrat, obligations légales, intérêts légitimes (sécurité), et consentement lorsque requis.</p>

            <h2>4. Conformité HIPAA</h2>
            <p>Pour les clients américains couverts par HIPAA, DocNotes agit en tant qu'associé commercial (Business Associate) et signe un accord d'associé commercial (BAA). Toutes les PHI sont chiffrées au repos (AES-256) et en transit (TLS 1.3), avec RLS et journaux d'audit inviolables.</p>

            <h2>5. Sous-traitants</h2>
            <p>Nous utilisons des sous-traitants de confiance pour l'hébergement (Supabase / AWS), l'analyse et l'IA. Tous les sous-traitants sont liés par des accords de confidentialité et de traitement des données.</p>

            <h2>6. Vos droits</h2>
            <p>Vous disposez des droits d'accès, de rectification, d'effacement, de portabilité et d'opposition. Contactez privacy@docnotes.ai pour exercer ces droits.</p>

            <h2>7. Conservation</h2>
            <p>Les PHI sont conservées conformément aux exigences légales applicables (généralement 6 à 10 ans). Les données de compte sont supprimées 90 jours après la clôture du compte.</p>

            <h2>8. Contact</h2>
            <p>Pour toute question : <strong>privacy@docnotes.ai</strong></p>
          </>
        ) : (
          <>
            <p>DocNotes ("we", "our") is committed to protecting the privacy and security of the Protected Health Information (PHI) and personal data you and your patients entrust to us. This Policy explains what we collect, how we use it, how we store it, and how we protect it.</p>

            <h2>1. Information we collect</h2>
            <ul>
              <li><strong>Account data:</strong> name, email, NPI number, specialty, billing information.</li>
              <li><strong>Clinical data (PHI):</strong> patient records, notes, transcripts, lab results, prescriptions.</li>
              <li><strong>Usage data:</strong> access logs, IP addresses, device and browser metadata for security and audit purposes.</li>
            </ul>

            <h2>2. How we use your information</h2>
            <ul>
              <li>To provide and improve the DocNotes service.</li>
              <li>To ensure security, fraud detection, and regulatory compliance.</li>
              <li>To provide customer support.</li>
            </ul>
            <p>We <strong>never</strong> train AI models on your patient data. AI features run through zero-retention providers operating under a Business Associate Agreement (BAA) or Data Processing Agreement (DPA).</p>

            <h2>3. Legal basis (GDPR)</h2>
            <p>We process personal data on the following legal bases: performance of contract, legal obligations, legitimate interests (security), and consent where required.</p>

            <h2>4. HIPAA compliance</h2>
            <p>For US customers covered by HIPAA, DocNotes acts as a Business Associate and signs a BAA. All PHI is encrypted at rest (AES-256) and in transit (TLS 1.3), with Row-Level Security and tamper-evident audit logs.</p>

            <h2>5. Subprocessors</h2>
            <p>We use trusted subprocessors for hosting (Supabase / AWS), analytics, and AI inference. All subprocessors are bound by confidentiality and data-processing agreements.</p>

            <h2>6. Your rights</h2>
            <p>You have the right to access, rectify, erase, port, and object to processing of your personal data. Contact privacy@docnotes.ai to exercise these rights.</p>

            <h2>7. Data retention</h2>
            <p>PHI is retained per applicable legal requirements (typically 6–10 years). Account data is deleted 90 days after account closure.</p>

            <h2>8. International transfers</h2>
            <p>EU customer data is stored in EU regions by default. Any international transfer relies on Standard Contractual Clauses.</p>

            <h2>9. Contact</h2>
            <p>Questions? Email <strong>privacy@docnotes.ai</strong>.</p>
          </>
        )}
      </article>
    </div>
  );
};

export default Privacy;
