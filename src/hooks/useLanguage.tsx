import { createContext, useContext, useState, useEffect, ReactNode } from "react";

export type Language = "en" | "fr";

type Dict = Record<string, string>;

const translations: Record<Language, Dict> = {
  en: {
    "nav.features": "Features",
    "nav.how": "How It Works",
    "nav.testimonials": "Testimonials",
    "nav.pricing": "Pricing",
    "nav.security": "Security",
    "nav.faq": "FAQ",
    "nav.signin": "Sign In",
    "nav.getstarted": "Get Started",

    "hero.badge": "Trusted by 10,000+ Healthcare Providers",
    "hero.title.1": "Less documentation,",
    "hero.title.2": "more patients",
    "hero.subtitle":
      "DocNotes cuts doctor documentation time, keeps every patient organized in one place, and safely stores anonymized clinical data — HIPAA and GDPR compliant.",
    "hero.cta.trial": "Start Free Trial",
    "hero.cta.demo": "Try Live Demo",
    "hero.preview.note": "Interactive preview — click a step or press play. No signup required.",

    "trust.title": "Enterprise-Grade Security & Compliance",
    "trust.integrations": "Seamlessly integrates with leading EHR systems",

    "features.title": "Everything You Need to Run Your Practice",
    "features.subtitle":
      "Powerful tools designed by physicians, for physicians. Streamline every aspect of patient care.",

    "how.title": "Get Started in 4 Simple Steps",
    "how.subtitle": "From signup to seeing your first patient — we make the transition seamless.",

    "security.badge": "Safety & Compliance",
    "security.title": "Your patients' data, treated like it's ours",
    "security.subtitle":
      "DocNotes is engineered from the ground up for regulated healthcare — HIPAA in the US, GDPR in the EU, and defense-in-depth everywhere.",
    "security.noai.title": "We don't train AI models on your patient data",
    "security.noai.body":
      "AI features run through zero-retention inference providers under BAA. Your PHI is never used to train foundation models, never shared with third parties, and never leaves your compliance perimeter without your explicit action.",

    "testimonials.title": "Loved by Healthcare Professionals",
    "testimonials.subtitle":
      "Join thousands of providers who've transformed their practice with DocNotes.",

    "pricing.title": "Simple, Transparent Pricing",
    "pricing.subtitle": "Start free, upgrade when you're ready. No hidden fees, no surprises.",
    "pricing.free.name": "Free",
    "pricing.free.desc": "Try the essentials at no cost",
    "pricing.free.cta": "Get Started",
    "pricing.pro.name": "Pro",
    "pricing.pro.desc": "For solo practitioners",
    "pricing.pro.cta": "Start Free Trial",
    "pricing.proplus.name": "Pro+",
    "pricing.proplus.desc": "For growing multi-provider practices",
    "pricing.proplus.cta": "Start Free Trial",
    "pricing.popular": "Most Popular",
    "pricing.per": "/month",

    "faq.title": "Frequently Asked Questions",
    "faq.subtitle": "Got questions? We've got answers.",

    "cta.title": "Ready to Transform Your Practice?",
    "cta.subtitle":
      "Join thousands of healthcare providers who've made the switch. Start your free trial today.",
    "cta.trial": "Start Free Trial",
    "cta.schedule": "Schedule Demo",

    "footer.tagline": "The modern EHR platform designed for the way you practice medicine.",
    "footer.product": "Product",
    "footer.company": "Company",
    "footer.legal": "Legal",
    "footer.privacy": "Privacy Policy",
    "footer.terms": "Terms of Service",
    "footer.hipaa": "HIPAA Compliance",
    "footer.security": "Security",
    "footer.rights": "All rights reserved.",
  },
  fr: {
    "nav.features": "Fonctionnalités",
    "nav.how": "Comment ça marche",
    "nav.testimonials": "Témoignages",
    "nav.pricing": "Tarifs",
    "nav.security": "Sécurité",
    "nav.faq": "FAQ",
    "nav.signin": "Se connecter",
    "nav.getstarted": "Commencer",

    "hero.badge": "Approuvé par plus de 10 000 professionnels de santé",
    "hero.title.1": "Moins de paperasse,",
    "hero.title.2": "plus de patients",
    "hero.subtitle":
      "DocNotes réduit le temps de documentation des médecins, organise chaque patient au même endroit et stocke en toute sécurité des données cliniques anonymisées — conforme HIPAA et RGPD.",
    "hero.cta.trial": "Essai gratuit",
    "hero.cta.demo": "Démo interactive",
    "hero.preview.note": "Aperçu interactif — cliquez sur une étape ou lancez la lecture. Aucune inscription requise.",

    "trust.title": "Sécurité et conformité de niveau entreprise",
    "trust.integrations": "S'intègre avec les principaux systèmes DME",

    "features.title": "Tout ce qu'il faut pour gérer votre pratique",
    "features.subtitle":
      "Des outils puissants conçus par des médecins, pour des médecins. Simplifiez chaque aspect des soins.",

    "how.title": "Démarrez en 4 étapes simples",
    "how.subtitle": "De l'inscription au premier patient — une transition fluide.",

    "security.badge": "Sécurité et conformité",
    "security.title": "Les données de vos patients, traitées comme les nôtres",
    "security.subtitle":
      "DocNotes est conçu pour le secteur médical réglementé — HIPAA aux États-Unis, RGPD en Europe, et défense en profondeur partout.",
    "security.noai.title": "Nous n'entraînons pas de modèles d'IA sur vos données patient",
    "security.noai.body":
      "Les fonctions d'IA passent par des fournisseurs sans rétention sous BAA. Vos données de santé ne sont jamais utilisées pour entraîner des modèles ni partagées avec des tiers.",

    "testimonials.title": "Adopté par les professionnels de santé",
    "testimonials.subtitle":
      "Rejoignez des milliers de professionnels qui ont transformé leur pratique avec DocNotes.",

    "pricing.title": "Tarification simple et transparente",
    "pricing.subtitle": "Commencez gratuitement, évoluez à votre rythme. Aucun frais caché.",
    "pricing.free.name": "Gratuit",
    "pricing.free.desc": "L'essentiel, sans engagement",
    "pricing.free.cta": "Commencer",
    "pricing.pro.name": "Pro",
    "pricing.pro.desc": "Pour les praticiens indépendants",
    "pricing.pro.cta": "Essai gratuit",
    "pricing.proplus.name": "Pro+",
    "pricing.proplus.desc": "Pour les cabinets multi-praticiens",
    "pricing.proplus.cta": "Essai gratuit",
    "pricing.popular": "Le plus populaire",
    "pricing.per": "/mois",

    "faq.title": "Questions fréquentes",
    "faq.subtitle": "Des questions ? Nous avons les réponses.",

    "cta.title": "Prêt à transformer votre pratique ?",
    "cta.subtitle":
      "Rejoignez des milliers de professionnels de santé. Commencez votre essai gratuit aujourd'hui.",
    "cta.trial": "Essai gratuit",
    "cta.schedule": "Planifier une démo",

    "footer.tagline": "La plateforme DME moderne, conçue pour votre façon d'exercer.",
    "footer.product": "Produit",
    "footer.company": "Entreprise",
    "footer.legal": "Mentions légales",
    "footer.privacy": "Politique de confidentialité",
    "footer.terms": "Conditions d'utilisation",
    "footer.hipaa": "Conformité HIPAA",
    "footer.security": "Sécurité",
    "footer.rights": "Tous droits réservés.",
  },
};

type LanguageContextValue = {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: string) => string;
};

const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);

export const LanguageProvider = ({ children }: { children: ReactNode }) => {
  const [language, setLanguageState] = useState<Language>(() => {
    if (typeof window === "undefined") return "en";
    const stored = window.localStorage.getItem("docnotes-lang");
    if (stored === "en" || stored === "fr") return stored;
    return window.navigator.language?.toLowerCase().startsWith("fr") ? "fr" : "en";
  });

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem("docnotes-lang", language);
      document.documentElement.lang = language;
    }
  }, [language]);

  const setLanguage = (lang: Language) => setLanguageState(lang);
  const t = (key: string) => translations[language][key] ?? translations.en[key] ?? key;

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error("useLanguage must be used within LanguageProvider");
  return ctx;
};
