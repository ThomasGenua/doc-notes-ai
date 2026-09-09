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
