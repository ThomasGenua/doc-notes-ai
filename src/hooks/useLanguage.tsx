import { useCallback, useContext, useState, useEffect, ReactNode } from "react";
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
    "nav.pricing": "Pricing",
    "nav.security": "Safety",
    "nav.faq": "FAQ",
    "nav.signin": "Sign In",
    "nav.getstarted": "Create your account",

    "hero.badge": "Ontario-first · independent clinicians",
    "hero.title.1": "Finish the note",
    "hero.title.2": "while the visit is still fresh.",
    "hero.subtitle":
      "An AI scribe for independent clinicians. Record with consent, review the draft against the transcript, sign it, then copy it into your EMR.",
    "hero.cta.trial": "Create your account",
    "hero.cta.demo": "Try the demo",
    "hero.cta.practice": "Try a sample visit",
    "hero.demo.note": "No signup or microphone needed. Fictional transcript and draft; no live AI, real signatures or EMR transmission.",
    "hero.privacy": "When AI is used for real visits, audio and relevant encounter data are processed outside Canada by default. Review privacy and patient consent before recording.",
    "hero.preview.note": "Illustrative preview with fictional data. Use “Try a sample visit” for a hands-on walkthrough, without signup.",

    "trust.title": "What GPTDoc is",

    "features.title": "From conversation to reviewed note",
    "features.subtitle":
      "Record with consent, review the draft, sign it, then file it in your EMR.",

    "how.title": "How a visit works",
    "how.subtitle": "From the conversation to your existing EMR, you stay in control of the note.",
    "how.practice": "Walk through the sample visit",
    "how.practice.note": "Use the product’s transcript and correction-review tools with a fixed, fictional example. Signing and export are simulated; nothing is filed or sent. The sample clinical text stays in English.",
    "how.demo.note": "Prefer to explore? Open the app with sample patients. Demo changes are not saved.",

    "security.badge": "Safety & residency",
    "security.title": "Your patients' data, treated like a chart",
    "security.subtitle":
      "Built for an Ontario family-practice pilot. HIPAA, GDPR and PHIPA certifications are not claimed. Encryption and hosting are deployment facts, not badges.",
    "security.noai.title": "We don't train foundation models on your patient data",
    "security.noai.body":
      "GPTDoc does not train models on your health information. External processing depends on the provider terms described in our privacy policy. AI features do send the relevant chart content to our inference subprocessor to produce a result, which for Canadian customers involves processing outside Canada unless a Canadian-resident or self-hosted gateway is configured — every such disclosure is recorded in the audit trail before the data is sent. See our privacy policy for the details.",

    "pricing.title": "Pricing",
    "pricing.subtitle": "Check the current price before you subscribe.",
    "pricing.pilot.name": "Professional",
    "pricing.pilot.desc": "Independent clinicians only. Ambient documentation companion.",
    "pricing.pilot.cta": "Create your account",

    "faq.title": "Common questions",
    "faq.subtitle": "The privacy page is the longer version.",

    "cta.title": "See how a visit becomes a reviewed note",
    "cta.subtitle":
      "Start with a fictional visit. Compare the source, review a correction and see why signing and EMR filing are separate steps.",
    "cta.trial": "Create your account",
    "cta.schedule": "Read the privacy policy",

    "footer.tagline": "Ambient documentation companion for independent clinicians.",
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
    "findcare.doctors.clear": "Clear filters",
    "findcare.doctors.anyRegion": "Any province or territory",
    "findcare.doctors.matches": "Matching listings",
    "findcare.doctors.limit": "Showing the first 50 matches. Narrow your search to see more specific results.",
    "findcare.doctors.error": "The directory could not be searched. Try again or use the provincial registry below.",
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
    "nav.pricing": "Tarifs",
    "nav.security": "Sécurité",
    "nav.faq": "FAQ",
    "nav.signin": "Se connecter",
    "nav.getstarted": "Créer votre compte",

    "hero.badge": "Ontario d'abord · cliniciennes et cliniciens indépendants",
    "hero.title.1": "Terminez votre note",
    "hero.title.2": "pendant que la visite est encore fraîche à l’esprit.",
    "hero.subtitle":
      "Un scribe IA pour les cliniciennes et cliniciens indépendants. Enregistrez avec consentement, comparez le brouillon à la transcription, signez la note, puis copiez-la dans votre DME.",
    "hero.cta.trial": "Créer votre compte",
    "hero.cta.demo": "Essayer la démo",
    "hero.cta.practice": "Essayer une visite fictive",
    "hero.demo.note": "Sans inscription ni microphone. Transcription et brouillon fictifs; aucune IA en direct, signature réelle ou transmission au DME.",
    "hero.privacy": "Lorsque l’IA est utilisée pour de vraies visites, l’audio et les données pertinentes de consultation sont traités hors du Canada par défaut. Vérifiez les modalités de confidentialité et le consentement avant d’enregistrer.",
    "hero.preview.note": "Aperçu illustratif avec des données fictives. Choisissez « Essayer une visite fictive » pour un parcours interactif, sans inscription.",

    "trust.title": "Ce qu'est GPTDoc",

    "features.title": "De la conversation à la note révisée",
    "features.subtitle":
      "Enregistrez avec consentement, révisez le brouillon, signez-le, puis classez-le dans votre DME.",

    "how.title": "Le déroulement d'une visite",
    "how.subtitle": "De la conversation à votre DME existant, vous gardez le contrôle de la note.",
    "how.practice": "Parcourir la visite fictive",
    "how.practice.note": "Utilisez les outils de transcription et de révision des corrections du produit avec un exemple fixe et fictif. La signature et l’exportation sont simulées; rien n’est classé ni transmis. Le texte clinique d’exemple reste en anglais.",
    "how.demo.note": "Vous préférez explorer ? Ouvrez l’application avec des patients fictifs. Les modifications de la démo ne sont pas enregistrées.",

    "security.badge": "Sécurité et résidence",
    "security.title": "Les données de vos patients, traitées comme un dossier",
    "security.subtitle":
      "Conçu pour un pilote de médecine familiale en Ontario. Les certifications HIPAA, RGPD et PHIPA ne sont pas revendiquées.",
    "security.noai.title": "Nous n'entraînons pas de modèles de fondation sur vos données patient",
    "security.noai.body":
      "GPTDoc n’entraîne pas de modèles sur vos données de santé. Le traitement externe dépend des conditions du fournisseur décrites dans notre politique de confidentialité. Les fonctions d'IA transmettent le contenu du dossier concerné à notre sous-traitant d'inférence, ce qui implique un traitement hors du Canada sauf passerelle canadienne ou auto-hébergée — chaque divulgation est consignée avant l'envoi. Voir notre politique de confidentialité.",

    "pricing.title": "Tarifs",
    "pricing.subtitle": "Vérifiez le tarif en vigueur avant de vous abonner.",
    "pricing.pilot.name": "Professionnel",
    "pricing.pilot.desc": "Cliniciennes et cliniciens indépendants. Compagnon de documentation ambiante.",
    "pricing.pilot.cta": "Créer votre compte",

    "faq.title": "Questions fréquentes",
    "faq.subtitle": "La politique de confidentialité est la version longue.",

    "cta.title": "Voyez comment une visite devient une note révisée",
    "cta.subtitle":
      "Commencez par une visite fictive. Comparez la source, révisez une correction et découvrez pourquoi la signature et le classement au DME sont des étapes distinctes.",
    "cta.trial": "Créer votre compte",
    "cta.schedule": "Lire la politique de confidentialité",

    "footer.tagline": "Compagnon de documentation ambiante pour cliniciennes et cliniciens indépendants.",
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
    "findcare.doctors.clear": "Effacer les filtres",
    "findcare.doctors.anyRegion": "Toutes les provinces et tous les territoires",
    "findcare.doctors.matches": "Résultats trouvés",
    "findcare.doctors.limit": "Les 50 premiers résultats sont affichés. Précisez votre recherche pour mieux cibler les résultats.",
    "findcare.doctors.error": "La recherche dans l’annuaire a échoué. Réessayez ou consultez le registre provincial ci-dessous.",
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
  const ui = useCallback((source: string, params?: UiParams) => uiMessage(language, source, params), [language]);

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
