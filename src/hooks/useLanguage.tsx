import { useContext, useState, useEffect, ReactNode } from "react";
import { initialUiLanguage, UI_LANGUAGE_KEY, type Language } from '@/lib/uiLanguage';
import { uiMessage, type UiParams } from '@/lib/uiMessages';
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
    "nav.getstarted": "Request pilot access",

    "hero.badge": "Ontario-first · independent clinicians",
    "hero.title.1": "Ontario-first ambient",
    "hero.title.2": "documentation companion for independent clinicians",
    "hero.subtitle":
      "For independent clinicians. Scribing-focused, solo-clinician, clinical AI off by default. Not a replacement EMR and not operationally certified.",
    "hero.cta.trial": "Request pilot access",
    "hero.cta.demo": "Try the demo",
    "hero.preview.note": "Interactive preview — click a step or press play. No signup required. Demo data only.",

    "trust.title": "What this software actually is",

    "features.title": "The clinic day, not a full EHR",
    "features.subtitle":
      "Record, draft, approve, hand off. Everything else stays behind the view gate until this sequence is qualified.",

    "how.title": "How a visit is supposed to go",
    "how.subtitle": "One clinician, one chart, one handoff back to the certified EMR.",

    "security.badge": "Safety & residency",
    "security.title": "Your patients' data, treated like a chart",
    "security.subtitle":
      "Built for an Ontario family-practice pilot. HIPAA, GDPR and PHIPA certifications are not claimed. Encryption and hosting are deployment facts, not badges.",
    "security.noai.title": "We don't train foundation models on your patient data",
    "security.noai.body":
      "Your PHI is never used to train foundation models. AI features do send the relevant chart content to our inference subprocessor to produce a result, which for Canadian customers involves processing outside Canada unless a Canadian-resident or self-hosted gateway is configured — every such disclosure is recorded in the audit trail before the data is sent. See our privacy policy for the details.",

    "pricing.title": "One honest offer",
    "pricing.subtitle": "A design-partner pilot. Not a product catalogue.",
    "pricing.pilot.name": "Ontario design-partner pilot",
    "pricing.pilot.desc": "Independent clinicians only. Ambient documentation companion.",
    "pricing.pilot.price": "No paid plans",
    "pricing.pilot.cta": "Request pilot access",
    "pricing.free.name": "Pilot",
    "pricing.free.desc": "Design-partner access",
    "pricing.free.cta": "Request pilot access",
    "pricing.pro.name": "Pilot",
    "pricing.pro.desc": "Independent clinicians",
    "pricing.pro.cta": "Request pilot access",
    "pricing.proplus.name": "Pilot",
    "pricing.proplus.desc": "Not a multi-provider product",
    "pricing.proplus.cta": "Request pilot access",
    "pricing.popular": "Current offer",
    "pricing.per": "",

    "faq.title": "Questions we can actually answer",
    "faq.subtitle": "The privacy page is the longer version.",

    "cta.title": "If you are an independent Ontario clinician",
    "cta.subtitle":
      "This is a scribing companion. The clinic EMR stays the chart of record.",
    "cta.trial": "Request pilot access",
    "cta.schedule": "Read the privacy policy",

    "footer.tagline": "Ontario-first ambient documentation companion for independent clinicians.",
    "footer.product": "Product",
    "footer.company": "Company",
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
    "findcare.doctors.needsFilter": "Enter a city, province, or specialty to search.",
    "findcare.doctors.noResults":
      "No listed doctors matched that search yet — this directory is new and only includes physicians who opted in.",
    "findcare.doctors.acceptingBadge": "Accepting new patients",
    "findcare.doctors.notAcceptingBadge": "Not accepting new patients",
    "findcare.doctors.contact": "Contact",
    "findcare.doctors.registryFallback.title": "Or search your provincial registry directly",
    "findcare.doctors.registryFallback.body":
      "Most provinces publish a public register of licensed physicians. The Northwest Territories and Nunavut do not; those links go to the licensing office.",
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
    "nav.getstarted": "Demander l'accès pilote",

    "hero.badge": "Ontario d'abord · cliniciennes et cliniciens indépendants",
    "hero.title.1": "Compagnon de documentation ambiante",
    "hero.title.2": "Ontario d'abord, pour cliniciennes et cliniciens indépendants",
    "hero.subtitle":
      "Pour les cliniciennes et cliniciens indépendants. Axé sur la rédaction, un seul clinicien, IA clinique éteinte par défaut. Pas un DME de remplacement, pas une solution certifiée.",
    "hero.cta.trial": "Demander l'accès pilote",
    "hero.cta.demo": "Essayer la démo",
    "hero.preview.note": "Aperçu interactif — cliquez sur une étape ou lancez la lecture. Aucune inscription. Données de démonstration seulement.",

    "trust.title": "Ce que ce logiciel est vraiment",

    "features.title": "La journée de clinique, pas un DME complet",
    "features.subtitle":
      "Enregistrer, rédiger, approuver, remettre. Le reste reste derrière la grille jusqu'à qualification.",

    "how.title": "Le déroulement d'une visite",
    "how.subtitle": "Un clinicien, un dossier, une remise au DME certifié.",

    "security.badge": "Sécurité et résidence",
    "security.title": "Les données de vos patients, traitées comme un dossier",
    "security.subtitle":
      "Conçu pour un pilote de médecine familiale en Ontario. Les certifications HIPAA, RGPD et PHIPA ne sont pas revendiquées.",
    "security.noai.title": "Nous n'entraînons pas de modèles de fondation sur vos données patient",
    "security.noai.body":
      "Vos données de santé ne servent jamais à entraîner des modèles. Les fonctions d'IA transmettent le contenu du dossier concerné à notre sous-traitant d'inférence, ce qui implique un traitement hors du Canada sauf passerelle canadienne ou auto-hébergée — chaque divulgation est consignée avant l'envoi. Voir notre politique de confidentialité.",

    "pricing.title": "Une seule offre, honnête",
    "pricing.subtitle": "Un pilote auprès de partenaires de conception. Pas un catalogue.",
    "pricing.pilot.name": "Pilote Ontario",
    "pricing.pilot.desc": "Cliniciennes et cliniciens indépendants. Compagnon de documentation ambiante.",
    "pricing.pilot.price": "Pas de forfaits payants",
    "pricing.pilot.cta": "Demander l'accès pilote",
    "pricing.free.name": "Pilote",
    "pricing.free.desc": "Accès partenaire",
    "pricing.free.cta": "Demander l'accès pilote",
    "pricing.pro.name": "Pilote",
    "pricing.pro.desc": "Clinicien indépendant",
    "pricing.pro.cta": "Demander l'accès pilote",
    "pricing.proplus.name": "Pilote",
    "pricing.proplus.desc": "Pas un produit multi-praticiens",
    "pricing.proplus.cta": "Demander l'accès pilote",
    "pricing.popular": "Offre actuelle",
    "pricing.per": "",

    "faq.title": "Questions auxquelles nous pouvons vraiment répondre",
    "faq.subtitle": "La politique de confidentialité est la version longue.",

    "cta.title": "Si vous êtes clinicien indépendant en Ontario",
    "cta.subtitle":
      "C'est un compagnon de rédaction. Le DME du cabinet reste le dossier officiel.",
    "cta.trial": "Demander l'accès pilote",
    "cta.schedule": "Lire la politique de confidentialité",

    "footer.tagline": "Compagnon de documentation ambiante, Ontario d'abord, pour cliniciennes et cliniciens indépendants.",
    "footer.product": "Produit",
    "footer.company": "Entreprise",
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
    "findcare.doctors.needsFilter": "Entrez une ville, une province ou une spécialité pour rechercher.",
    "findcare.doctors.noResults":
      "Aucun médecin inscrit ne correspond à cette recherche — cet annuaire est nouveau et n'inclut que les médecins qui ont choisi d'y figurer.",
    "findcare.doctors.acceptingBadge": "Accepte de nouveaux patients",
    "findcare.doctors.notAcceptingBadge": "N'accepte pas de nouveaux patients",
    "findcare.doctors.contact": "Contact",
    "findcare.doctors.registryFallback.title": "Ou consultez directement votre registre provincial",
    "findcare.doctors.registryFallback.body":
      "La plupart des provinces publient un registre public des médecins autorisés. Les Territoires du Nord-Ouest et le Nunavut n'en publient pas ; ces liens mènent au bureau des permis.",
    "findcare.doctors.registryFallback.selectRegion": "Choisissez une province ou un territoire ci-dessus pour voir son registre",
    "findcare.doctors.healthLine": "Ligne santé non urgente :",
  },
};

export const LanguageProvider = ({ children }: { children: ReactNode }) => {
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

  const setLanguage = (lang: Language) => setLanguageState(lang);
  const t = (key: string) => translations[language]?.[key] ?? translations.en[key] ?? key;
  const ui = (source: string, params?: UiParams) => uiMessage(language, source, params);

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
