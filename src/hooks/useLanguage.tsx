import { useContext, useState, useEffect, ReactNode } from "react";
import { initialUiLanguage, UI_LANGUAGE_KEY, type Language } from '@/lib/uiLanguage';
import { inEnglish, type UiParams } from '@/lib/uiMessageFormat';
import { LanguageContext } from '@/lib/uiLanguageContext';

export type { Language } from '@/lib/uiLanguage';

type Dict = Record<string, string>;

const translations: Partial<Record<Language, Dict>> & { en: Dict; fr: Dict } = {
  en: {
    "nav.features": "Features",
    "nav.how": "How It Works",
    "nav.pilot": "Pilot",
    "nav.pricing": "Pilot",
    "nav.security": "Safety",
    "nav.faq": "FAQ",
    "nav.signin": "Sign In",
    "nav.getstarted": "Create your account",

    "hero.badge": "Ontario-first · independent clinicians",
    "hero.title.1": "Record the visit.",
    "hero.title.2": "Review and approve the note.",
    "hero.subtitle":
      "An Ontario-first ambient documentation companion for independent clinicians. It drafts the note from the visit; you review and approve it. Clinical AI is off, and your clinic's EMR stays the chart of record. Not a replacement EMR and not operationally certified.",
    "hero.cta.trial": "Create your account",
    "hero.cta.demo": "Try the demo",
    "hero.preview.note": "Illustrative preview with fictional data. “Try the demo” opens the real app with sample patients — no signup.",

    "trust.title": "What GPTDoc is",

    "features.title": "The clinic day, not a full EHR",
    "features.subtitle":
      "Record, draft, approve, hand off. Other tools stay switched off until they are ready.",

    "how.title": "How a visit works",
    "how.subtitle": "Record, review, approve, then manually copy or download your note for your EMR.",

    "security.badge": "Safety & residency",
    "security.title": "Your patients' data, treated like a chart",
    "security.subtitle":
      "Built for an Ontario family-practice pilot. HIPAA, GDPR and PHIPA certifications are not claimed. Encryption and hosting are deployment facts, not badges.",
    "security.noai.title": "How AI processes encounter information",
    "security.noai.body":
      "Transcription and drafting send relevant audio or chart content to an external AI service. The default service is not restricted to Canada. Patient consent is required, and disclosures are recorded before transmission. See the privacy policy for processing details.",

    "pricing.title": "The pilot",
    "pricing.subtitle": "An active subscription is required for clinical access. Professional verification is separate from payment.",
    "pricing.pilot.name": "Ontario design-partner pilot",
    "pricing.pilot.desc": "Independent clinicians only. Ambient documentation companion.",
    "pricing.pilot.price": "CAD $50/month or $500/year",
    "pricing.pilot.cta": "Create your account",

    "faq.title": "Common questions",
    "faq.subtitle": "The privacy page is the longer version.",

    "cta.title": "If you are an independent Ontario clinician",
    "cta.subtitle":
      "This is a scribing companion. The clinic EMR stays the chart of record.",
    "cta.trial": "Create your account",
    "cta.schedule": "Read the privacy policy",

    "footer.tagline": "Ontario-first ambient documentation companion for independent clinicians.",
    "footer.product": "Product",
    "footer.company": "Help",
    "footer.contact": "Contact us",
    "footer.legal": "Legal",
    "footer.privacy": "Privacy Policy",
    "footer.terms": "Terms of Service",
    "footer.hipaa": "Privacy",
    "footer.security": "Safety",
    "footer.rights": "All rights reserved.",

    "nav.findcare": "Find a doctor",

    "findcare.title": "Find a doctor near you",
    "findcare.subtitle":
      "A public directory of clinicians who opted in, plus a link to your provincial registry. No account needed. This does not check symptoms or make a diagnosis.",
    "findcare.emergency.banner":
      "If this is a medical emergency, call 911 (or your local emergency number) now.",
    "findcare.emergency.result.title": "Seek emergency care now",
    "findcare.checker.heading": "1. Describe what you're feeling",
    "findcare.checker.placeholder":
      "Describe your symptoms in your own words — for example, “I've had a sore throat and fever for two days.”",
    "findcare.checker.ageRange": "Age range (optional)",
    "findcare.checker.sex": "Sex (optional)",
    "findcare.checker.duration": "How many days? (optional)",
    "findcare.checker.submit": "Check my symptoms",
    "findcare.checker.checking": "Checking…",
    "findcare.checker.disclaimer":
      "This tool gives general information only. It cannot examine you and cannot diagnose a condition — only a clinician who sees you in person can do that.",
    "findcare.checker.error": "Something went wrong. Please try again in a moment.",
    "findcare.result.possibleConditions": "This could be related to",
    "findcare.result.watchFor": "Seek care sooner if:",
    "findcare.result.advice": "What to do next",
    "findcare.result.findSpecialty": "Find a",
    "findcare.result.near.you": "near you",
    "findcare.urgency.emergency": "Emergency",
    "findcare.urgency.urgent": "See a doctor soon",
    "findcare.urgency.routine": "See a doctor when convenient",
    "findcare.urgency.self_care": "Usually manageable at home",
    "findcare.doctors.heading": "Search the directory",
    "findcare.doctors.city": "City",
    "findcare.doctors.region": "Province / territory",
    "findcare.doctors.specialty": "Specialty",
    "findcare.doctors.acceptingOnly": "Accepting new patients only",
    "findcare.doctors.submit": "Search",
    "findcare.doctors.searching": "Searching…",
    "findcare.doctors.needsFilter": "Enter at least 3 letters of a city or specialty, or choose a province, to search.",
    "findcare.doctors.noResults":
      "No listed doctors matched that search yet — this directory is new and only includes physicians who opted in.",
    "findcare.doctors.acceptingBadge": "Accepting new patients",
    "findcare.doctors.notAcceptingBadge": "Not accepting new patients",
    "findcare.doctors.contact": "Contact",
    "findcare.doctors.registryFallback.title": "Or search your provincial registry directly",
    "findcare.doctors.registryFallback.body":
      "Every province and territory publishes its own complete list of licensed physicians.",
    "findcare.doctors.registryFallback.selectRegion": "Choose a province or territory above to see its registry",
    "findcare.doctors.healthLine": "Non-emergency health line:",
  },
  fr: {
    "nav.features": "Fonctionnalités",
    "nav.how": "Comment ça marche",
    "nav.pilot": "Pilote",
    "nav.pricing": "Pilote",
    "nav.security": "Sécurité",
    "nav.faq": "FAQ",
    "nav.signin": "Se connecter",
    "nav.getstarted": "Créer votre compte",

    "hero.badge": "Ontario d'abord · cliniciennes et cliniciens indépendants",
    "hero.title.1": "Enregistrez la visite.",
    "hero.title.2": "Révisez et approuvez la note.",
    "hero.subtitle":
      "Compagnon de documentation ambiante, d'abord pour l'Ontario, destiné aux cliniciennes et cliniciens indépendants. Il rédige la note à partir de la visite; vous la révisez et l'approuvez. L'IA clinique est éteinte et le DME de votre cabinet reste le dossier officiel. Pas un DME de remplacement, pas une solution certifiée.",
    "hero.cta.trial": "Créer votre compte",
    "hero.cta.demo": "Essayer la démo",
    "hero.preview.note": "Aperçu illustratif avec des données fictives. « Essayer la démo » ouvre la vraie application avec des patients d'exemple, sans inscription.",

    "trust.title": "Ce qu'est GPTDoc",

    "features.title": "La journée de clinique, pas un DME complet",
    "features.subtitle":
      "Enregistrer, rédiger, approuver, remettre. Les autres outils restent désactivés tant qu'ils ne sont pas prêts.",

    "how.title": "Le déroulement d'une visite",
    "how.subtitle": "Enregistrez, révisez, approuvez, puis copiez ou téléchargez la note pour votre DME.",

    "security.badge": "Sécurité et résidence",
    "security.title": "Les données de vos patients, traitées comme un dossier",
    "security.subtitle":
      "Conçu pour un pilote de médecine familiale en Ontario. Les certifications HIPAA, RGPD et PHIPA ne sont pas revendiquées.",
    "security.noai.title": "Le traitement des données par l’IA",
    "security.noai.body":
      "La transcription et la rédaction envoient les données audio ou cliniques nécessaires à un service d’IA externe. Le service par défaut n’est pas limité au Canada. Le consentement du patient est requis et les divulgations sont consignées avant l’envoi. Consultez la politique de confidentialité.",

    "pricing.title": "Le pilote",
    "pricing.subtitle": "Un abonnement actif est requis pour l’accès clinique. La vérification professionnelle est distincte du paiement.",
    "pricing.pilot.name": "Pilote Ontario",
    "pricing.pilot.desc": "Cliniciennes et cliniciens indépendants. Compagnon de documentation ambiante.",
    "pricing.pilot.price": "50 $ CAD/mois ou 500 $ CAD/an",
    "pricing.pilot.cta": "Créer votre compte",

    "faq.title": "Questions fréquentes",
    "faq.subtitle": "La politique de confidentialité est la version longue.",

    "cta.title": "Si vous êtes clinicien indépendant en Ontario",
    "cta.subtitle":
      "C'est un compagnon de rédaction. Le DME du cabinet reste le dossier officiel.",
    "cta.trial": "Créer votre compte",
    "cta.schedule": "Lire la politique de confidentialité",

    "footer.tagline": "Compagnon de documentation ambiante, Ontario d'abord, pour cliniciennes et cliniciens indépendants.",
    "footer.product": "Produit",
    "footer.company": "Aide",
    "footer.contact": "Nous joindre",
    "footer.legal": "Mentions légales",
    "footer.privacy": "Politique de confidentialité",
    "footer.terms": "Conditions d'utilisation",
    "footer.hipaa": "Confidentialité",
    "footer.security": "Sécurité",
    "footer.rights": "Tous droits réservés.",

    "nav.findcare": "Trouver un médecin",

    "findcare.title": "Trouvez un médecin près de chez vous",
    "findcare.subtitle":
      "Un annuaire public des cliniciennes et cliniciens qui ont choisi d’y figurer, plus un lien vers le registre de votre province. Aucun compte requis. Ceci ne vérifie pas les symptômes et ne pose pas de diagnostic.",
    "findcare.emergency.banner":
      "S'il s'agit d'une urgence médicale, appelez le 911 (ou votre numéro d'urgence local) maintenant.",
    "findcare.emergency.result.title": "Consultez les urgences maintenant",
    "findcare.checker.heading": "1. Décrivez ce que vous ressentez",
    "findcare.checker.placeholder":
      "Décrivez vos symptômes dans vos propres mots — par exemple, « J'ai mal à la gorge et de la fièvre depuis deux jours. »",
    "findcare.checker.ageRange": "Tranche d'âge (facultatif)",
    "findcare.checker.sex": "Sexe (facultatif)",
    "findcare.checker.duration": "Depuis combien de jours? (facultatif)",
    "findcare.checker.submit": "Vérifier mes symptômes",
    "findcare.checker.checking": "Vérification…",
    "findcare.checker.disclaimer":
      "Cet outil fournit des renseignements généraux seulement. Il ne peut pas vous examiner ni diagnostiquer une condition — seul un clinicien qui vous voit en personne le peut.",
    "findcare.checker.error": "Une erreur est survenue. Veuillez réessayer dans un instant.",
    "findcare.result.possibleConditions": "Cela pourrait être lié à",
    "findcare.result.watchFor": "Consultez plus tôt si :",
    "findcare.result.advice": "Que faire ensuite",
    "findcare.result.findSpecialty": "Trouver un(e)",
    "findcare.result.near.you": "près de chez vous",
    "findcare.urgency.emergency": "Urgence",
    "findcare.urgency.urgent": "Consultez bientôt",
    "findcare.urgency.routine": "Consultez quand cela vous convient",
    "findcare.urgency.self_care": "Généralement gérable à la maison",
    "findcare.doctors.heading": "Chercher dans l’annuaire",
    "findcare.doctors.city": "Ville",
    "findcare.doctors.region": "Province / territoire",
    "findcare.doctors.specialty": "Spécialité",
    "findcare.doctors.acceptingOnly": "Accepte de nouveaux patients seulement",
    "findcare.doctors.submit": "Rechercher",
    "findcare.doctors.searching": "Recherche…",
    "findcare.doctors.needsFilter": "Entrez au moins 3 lettres d’une ville ou d’une spécialité, ou choisissez une province, pour rechercher.",
    "findcare.doctors.noResults":
      "Aucun médecin inscrit ne correspond à cette recherche — cet annuaire est nouveau et n'inclut que les médecins qui ont choisi d'y figurer.",
    "findcare.doctors.acceptingBadge": "Accepte de nouveaux patients",
    "findcare.doctors.notAcceptingBadge": "N'accepte pas de nouveaux patients",
    "findcare.doctors.contact": "Contact",
    "findcare.doctors.registryFallback.title": "Ou consultez directement votre registre provincial",
    "findcare.doctors.registryFallback.body":
      "Chaque province et territoire publie sa propre liste complète de médecins autorisés.",
    "findcare.doctors.registryFallback.selectRegion": "Choisissez une province ou un territoire ci-dessus pour voir son registre",
    "findcare.doctors.healthLine": "Ligne santé non urgente :",
  },
};

export const LanguageProvider = ({ children }: { children: ReactNode }) => {
  const [catalog, setCatalog] = useState<typeof import('@/lib/uiMessages') | null>(null);
  const [language, setLanguageState] = useState<Language>(() => {
    if (typeof window === "undefined") return "en";
    let storage: Storage | null = null;
    try { storage = window.localStorage; } catch { /* Disabled storage. */ }
    return initialUiLanguage(storage, window.navigator.languages ?? [window.navigator.language]);
  });

  useEffect(() => {
    if (typeof window !== "undefined") {
      try { window.localStorage.setItem(UI_LANGUAGE_KEY, language); } catch { /* In-memory switching still works. */ }
      document.documentElement.lang = language;
    }
  }, [language]);

  useEffect(() => {
    if (language === 'en' || catalog) return;
    let active = true;
    void import('@/lib/uiMessages').then(messages => { if (active) setCatalog(messages); }).catch(() => {
      // Keep source English usable if a translation chunk cannot be downloaded.
    });
    return () => { active = false; };
  }, [language, catalog]);

  const setLanguage = (lang: Language) => setLanguageState(lang);
  const t = (key: string) => translations[language]?.[key] ?? translations.en[key] ?? key;
  const ui = (source: string, params?: UiParams) => language === 'en' || !catalog
    ? inEnglish(source, params) : catalog.uiMessage(language, source, params);

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t, ui }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error("useLanguage must be used within LanguageProvider");
  return ctx;
};
