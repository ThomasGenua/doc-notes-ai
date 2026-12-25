import { useRef, useState } from "react";
import { Helmet } from "react-helmet-async";
import { DemoTour } from "@/components/landing/DemoTour";
import { Link, useNavigate } from "react-router-dom";
import { LanguageToggle, LanguageCoverageNotice } from "@/components/LanguageToggle";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useLanguage } from "@/hooks/useLanguage";
import { useDemoMode } from "@/hooks/useDemoMode";
import logoUrl from "@/assets/gptdoc-logo.png";
import doctorTabletUrl from "@/assets/doctor-patient-tablet.webp";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  Shield,
  Users,
  FileText,
  Calendar,
  CheckCircle2,
  ArrowRight,
  Play,
  Menu,
  X,
  ShieldCheck,
  Lock,
  Mic,
  ClipboardCheck,
  Send,
} from "lucide-react";
import { publicSiteUrl } from "@/lib/publicSite";
import { usePublicMarket } from '@/lib/publicRegion';
import { HomepageVisit } from '@/components/public/HomepageVisit';
import { MarketSelector, RegionReferences } from '@/components/public/MarketSelector';
import { ClinicEstimate } from '@/components/public/ClinicEstimate';
import { priceLabel, unconfirmedPrice } from "@/lib/publicPrices";
import { SampleCorrection } from "@/components/public/SampleCorrection";
import { AccountAccessSummary } from '@/components/public/AccountAccessSummary';
import { publicProductCopy, publicOfferCopy } from '@/lib/publicProductCopy';

// Decorative: it always sits next to the visible word "GPTDoc", so a screen
// reader reading "GPTDoc logo GPTDoc" twice helps nobody.
const Logo = ({ size = 40 }: { size?: number }) => (
  <img
    src={logoUrl}
    alt=""
    width={size}
    height={size}
    className="rounded-xl"
    style={{ width: size, height: size }}
  />
);

const Landing = () => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const { enterDemoMode } = useDemoMode();
  const navigate = useNavigate();
  const { t, language } = useLanguage();
  // A server setting, zero where no free notes are offered; said only once known.
  const market = usePublicMarket();
  const { trialNoteLimit: freeNotes, prices } = market;
  const monthly = priceLabel(language, prices, 'pro_monthly');
  const priceSentence = monthly ? monthly + '.' : unconfirmedPrice(language);
  const clinicPrice = priceLabel(language, prices, 'clinic_monthly');
  const staffPrice = priceLabel(language, prices, 'clinic_staff_monthly');
  const hasClinicPrices = Boolean(clinicPrice || staffPrice);
  const copy = publicProductCopy(language);

  // The full navigation bar needs more room in French, whose labels run about a
  // third longer: at 1366px it fit in English with 105px to spare and had none
  // in French, where the logo touched the first link. Below the width, the menu.
  const nav = language === "fr"
    ? { bar: "hidden 2xl:flex items-center gap-5 2xl:gap-8", tools: "hidden 2xl:flex items-center gap-2", menu: "flex min-w-0 items-center gap-1 pl-2 2xl:hidden", panel: "2xl:hidden" }
    : { bar: "hidden xl:flex items-center gap-5 2xl:gap-8", tools: "hidden xl:flex items-center gap-2", menu: "flex min-w-0 items-center gap-1 pl-2 xl:hidden", panel: "xl:hidden" };

  const handleTryDemo = () => {
    enterDemoMode();
    navigate("/app");
  };

  const features = [
    { icon: FileText, title: language === "fr" ? "Documentation ambiante" : "Ambient documentation", description: language === "fr" ? "Enregistrez avec consentement, révisez la transcription et le brouillon, puis signez la note." : "Record with consent, review the transcript and draft, then sign the note." },
    { icon: Users, references: true, title: language === 'fr' ? 'Recherche clinique' : 'Clinical research',
      description: (language === 'fr' ? {
        CA:'Consultez le Guide canadien d’immunisation et les ressources de Santé Canada.',
        US:'Consultez les recommandations de l’USPSTF et les monographies américaines de DailyMed.',
        GB:'Consultez les recommandations NICE et les avis de pharmacovigilance de la MHRA.',
        international:'Explorez les publications de l’OMS et les revues de Cochrane.',
      } : {
        CA:'Consult the Canadian Immunization Guide and Health Canada drug references.',
        US:'Review USPSTF recommendations and US drug labels from DailyMed.',
        GB:'Review NICE guidance and MHRA drug safety updates.',
        international:'Explore WHO guidance and Cochrane evidence reviews.',
      })[market.region] },
    { icon: Calendar, title: language === "fr" ? "La journée de clinique" : "The clinic day", description: language === "fr" ? "Retrouvez les rendez-vous, les notes à terminer et les notes signées que vous devez encore classer dans le DME." : "Find today's appointments, unfinished notes and signed notes you still need to file in your EMR." },
    { icon: ShieldCheck, title: language === "fr" ? "Aide à la rédaction, pas au diagnostic" : "Documentation, not diagnosis", description: copy.ai },
  ];


  const howItWorks = [
    { icon: Mic, step: "01", title: language === "fr" ? "Enregistrer avec consentement" : "Record with consent", description: language === "fr" ? "Ouvrez le bon patient, confirmez le consentement et enregistrez la conversation. La visite fictive utilise une transcription préécrite, sans microphone." : "Open the correct patient, confirm consent and record the conversation. The sample visit uses a prewritten transcript, with no microphone." },
    { icon: FileText, step: "02", title: language === "fr" ? "Comparer le brouillon à la source" : "Compare draft and source", description: language === "fr" ? "Lisez le brouillon et la transcription côte à côte. Vérifiez les faits et les omissions; un brouillon n’est pas encore une note signée." : "Read the draft alongside the transcript. Check facts and omissions; a draft is not yet a signed note." },
    { icon: ClipboardCheck, step: "03", title: language === "fr" ? "Corriger, réviser et signer" : "Correct, review and sign", description: language === "fr" ? "Modifiez le brouillon et révisez vos corrections avant d’approuver. L’approbation verrouille la note; elle ne la classe pas dans le DME." : "Edit the draft and review your corrections before approving. Approval locks the note; it does not file it in your EMR." },
    { icon: Send, step: "04", title: language === "fr" ? "Classer dans le DME" : "File in your EMR", description: copy.emr },
  ];

  // The "SOC 2 Type II — Independently audited" badge was removed: no such
  // audit has been performed, and a Type II report in particular attests to
  // controls operating over an observation window, which cannot be true of a
  // product that has not yet operated. Claiming a certification you do not
  // hold is the one item on this page that misleads a buyer in a way they
  // cannot check for themselves.
  const trustBadges = [
    { icon: ShieldCheck, label: language === "fr" ? 'Consentement' : 'Patient consent', description: language === "fr" ? "Confirmez le consentement avant l’enregistrement" : "Confirm consent before recording a visit" },
    { icon: Shield, label: language === "fr" ? "Révision avant signature" : "Review before signing", description: language === "fr" ? "Vous vérifiez le brouillon avant de signer et de verrouiller la note" : "You check the draft before signing and locking the note" },
    { icon: Lock, label: language === "fr" ? "Dossiers cloisonnés" : "Access-controlled charts", description: language === "fr" ? "Chaque clinicien ne voit que ses dossiers, appliqué dans la base de données, et chaque accès est consigné dans un journal d'audit chaîné" : "Each clinician sees only their own charts, enforced in the database, and every access goes into a hash-chained audit log" },
  ];

  const faqsEn = [
    { question: "What is GPTDoc?", answer: "An ambient documentation companion for independent clinicians. It records a visit, drafts a note, lets you edit and approve it, and tracks whether that signed note was handed off to the clinic's existing EMR. It is not a replacement EMR, not a diagnostic device, and not operationally certified." },
    { question: "What should our clinic review before using patient data?", answer: "Before using patient data, your clinic must review the applicable provider agreements, hosting, retention and privacy safeguards. The privacy policy explains the processing boundaries; software features alone do not establish compliance." },
    { question: "Does it diagnose or suggest treatment?", answer: copy.ai },
    { question: "Where does the recording go, and does the patient have to consent?", answer: "To transcribe and draft, the visit audio is sent to an AI service. The app will not transcribe or draft until you confirm that the patient consented, and the wording you confirm says whether that service is hosted in Canada or processes data outside Canada. By default it processes outside Canada; a Canadian-resident or self-hosted service can be configured instead. Every such disclosure is written to the audit log before the data is sent. The privacy policy has the detail." },
    { question: "Can I migrate off my current EMR?", answer: "No. The certified EMR stays the system of record. Patient demographics can be imported from CSV. Your existing clinical history stays in your EMR. Signed-note filing through FHIR depends on the connection your clinic has approved." },
    { question: "What does it cost? Is there 24/7 support?", answer: `${priceSentence} ${publicOfferCopy(language, freeNotes)} ${copy.verification} There is no 24/7 support line. See Pricing for the scope and Contact for help.` },
    { question: "Can I use it with several providers in one clinic?", answer: `${copy.clinic}${clinicPrice ? ` ${clinicPrice}.` : ''}` },
    { question: "Can our front desk use it?", answer: `${copy.officeStaff}${staffPrice ? ` ${staffPrice}.` : ''}` },
    { question: "Can I use GPTDoc on mobile devices?", answer: "The scribe is meant to run on a phone in the room. The clinic day — dashboard, today's book, recording, patients, notes, and vitals — works in the mobile browser. This is not a native app, and some denser screens are still easier on a tablet or desktop." },
  ];

  const faqsFr = [
    { question: "Qu'est-ce que GPTDoc ?", answer: "Un compagnon de documentation ambiante destiné aux cliniciennes et cliniciens indépendants. Il enregistre une visite, rédige une note, permet de la réviser et de l'approuver, et suit sa remise au DME existant. Ce n'est pas un DME de remplacement, ni un dispositif de diagnostic, ni une solution certifiée." },
    { question: "Que doit vérifier notre clinique avant d’utiliser des données patient ?", answer: "Avant d’utiliser des données patient, votre clinique doit examiner les accords avec les fournisseurs, l’hébergement, la conservation et les mesures de confidentialité. Les fonctions logicielles seules n’établissent pas la conformité." },
    { question: "Est-ce qu'il diagnostique ou propose un traitement ?", answer: copy.ai },
    { question: "Où va l'enregistrement, et le patient doit-il y consentir ?", answer: "Pour transcrire et rédiger, l'audio de la visite est envoyé à un service d'IA. L'application ne transcrit ni ne rédige tant que vous n'avez pas confirmé le consentement du patient, et le texte que vous confirmez indique si ce service est hébergé au Canada ou traite les données hors du Canada. Par défaut, le traitement se fait hors du Canada; un service résidant au Canada ou auto-hébergé peut être configuré à la place. Chaque divulgation de ce type est consignée dans le journal d'audit avant l'envoi des données. La politique de confidentialité donne le détail." },
    { question: "Puis-je quitter mon DME actuel ?", answer: "Non. Le DME certifié reste le dossier officiel. Les données démographiques peuvent être importées en CSV. Votre historique clinique reste dans votre DME. La transmission de notes signées par FHIR dépend de la connexion approuvée par votre clinique." },
    { question: "Quel est le tarif ? Y a-t-il un support 24/7 ?", answer: `${priceSentence} ${publicOfferCopy(language, freeNotes)} ${copy.verification} Il n’y a pas de ligne 24/7. Consultez Tarifs et Contact pour en savoir plus.` },
    { question: "Puis-je l'utiliser à plusieurs dans un même cabinet ?", answer: `${copy.clinic}${clinicPrice ? ` ${clinicPrice}.` : ''}` },
    { question: "Notre réception peut-elle l'utiliser ?", answer: `${copy.officeStaff}${staffPrice ? ` ${staffPrice}.` : ''}` },
    { question: "GPTDoc fonctionne-t-il sur mobile ?", answer: "Le scribe est conçu pour tourner sur un téléphone dans la salle. La journée de clinique — tableau de bord, agenda du jour, enregistrement, patients, notes et signes vitaux — fonctionne dans le navigateur mobile. Ce n'est pas une application native, et certains écrans plus denses restent plus faciles sur tablette ou ordinateur." },
  ];

  const faqs = language === "fr" ? faqsFr : faqsEn;

  const offerPoints = language === "fr"
    ? [
        "Documentation ambiante pour un clinicien indépendant",
        "Aucune recommandation de diagnostic ou de traitement",
        "Le DME certifié du cabinet reste le dossier officiel",
      ]
    : [
        "Ambient documentation for one independent clinician",
        "No diagnosis or treatment recommendations",
        "The clinic's certified EMR remains the system of record",
      ];

  return (
    <>
      <Helmet>
        <title>GPTDoc — Ambient documentation companion</title>
        <meta name="description" content="Record with consent, review and sign your clinical notes, then copy them into your existing EMR. For independent clinicians." />
        <link rel="canonical" href={publicSiteUrl('/')} />
        <meta property="og:title" content="GPTDoc — Ambient documentation companion" />
        <meta property="og:description" content="Ambient documentation for independent clinicians. The clinic EMR remains the system of record." />
        <meta property="og:url" content={publicSiteUrl('/')} />
        <meta property="og:type" content="website" />
        <meta property="og:image" content={publicSiteUrl('/og-image.png')} />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:image:alt" content="GPTDoc" />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:image" content={publicSiteUrl('/og-image.png')} />
        <meta name="twitter:title" content="GPTDoc — Ambient documentation companion" />
        <meta name="twitter:description" content="Ambient documentation for independent clinicians. Not a replacement EMR." />
      </Helmet>
    <div lang={language === 'fr' ? 'fr' : 'en'} className="min-h-dvh bg-background">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[60] focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-foreground focus:shadow-lg"
      >
        {language === "fr" ? "Passer au contenu" : "Skip to content"}
      </a>
      {/* Navigation */}
      <nav className="fixed top-0 left-0 right-0 z-50 bg-background/90 backdrop-blur-lg border-b border-border pt-safe"
        onKeyDown={event => {
          if (mobileMenuOpen && event.key === 'Escape') {
            setMobileMenuOpen(false);
            menuToggle.current?.focus();
          }
        }}>
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <Link to="/" className="flex shrink-0 items-center gap-2">
              <Logo size={36} />
              <span className="text-xl font-bold text-foreground">GPTDoc</span>
            </Link>
            <div className={nav.bar}>
              <a href="#features" className="whitespace-nowrap text-muted-foreground hover:text-foreground transition-colors">{t("nav.features")}</a>
              <a href="#how-it-works" className="whitespace-nowrap text-muted-foreground hover:text-foreground transition-colors">{t("nav.how")}</a>
              <a href="/pricing" className="whitespace-nowrap text-muted-foreground hover:text-foreground transition-colors">{t("nav.pricing")}</a>
              <a href="#faq" className="whitespace-nowrap text-muted-foreground hover:text-foreground transition-colors">{t("nav.faq")}</a>
              <Link to="/find-care" className="whitespace-nowrap text-muted-foreground hover:text-foreground transition-colors">{t("nav.findcare")}</Link>
            </div>
            <div className={nav.tools}>
              <ThemeToggle />
              <LanguageToggle />
              <Button variant="ghost" asChild>
                <Link to="/auth">{t("nav.signin")}</Link>
              </Button>
              <Button className="bg-primary hover:bg-primary/90 whitespace-nowrap" asChild>
                <a href="/practice">{t("hero.cta.practice")}</a>
              </Button>
            </div>
            <div className={nav.menu}>
              <ThemeToggle />
              <LanguageToggle />
              <button
                ref={menuToggle}
                className="touch-target p-2 rounded-lg hover:bg-muted transition-colors"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                aria-label={language === "fr" ? "Menu principal" : "Main menu"}
                aria-expanded={mobileMenuOpen}
                aria-controls="mobile-menu"
              >
                {mobileMenuOpen ? <X className="w-6 h-6 text-foreground" /> : <Menu className="w-6 h-6 text-foreground" />}
              </button>
            </div>
          </div>
        </div>

        {mobileMenuOpen && (
          <div id="mobile-menu" className={`${nav.panel} max-h-[calc(100dvh-5rem-env(safe-area-inset-top,0px))] overflow-y-auto bg-background border-b border-border`}>
            <div className="px-4 py-4 space-y-3">
              {[
                { href: "#features", label: t("nav.features") },
                { href: "#how-it-works", label: t("nav.how") },
                { href: "/pricing", label: t("nav.pricing") },
                { href: "#faq", label: t("nav.faq") },
              ].map((l) => (
                <a
                  key={l.href}
                  href={l.href}
                  className="block min-h-11 py-3 text-foreground hover:text-primary transition-colors"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  {l.label}
                </a>
              ))}
              <Link
                to="/find-care"
                className="block min-h-11 py-3 text-foreground hover:text-primary transition-colors"
                onClick={() => setMobileMenuOpen(false)}
              >
                {t("nav.findcare")}
              </Link>
              <div className="pt-4 border-t border-border space-y-3">
                <Button className="w-full" asChild>
                  <a href="/practice">{t("hero.cta.practice")}</a>
                </Button>
                <Button variant="ghost" className="w-full" asChild>
                  <Link to="/auth" onClick={() => setMobileMenuOpen(false)}>{t("nav.signin")}</Link>
                </Button>
                <Button variant="outline" className="w-full" asChild>
                  <Link to="/auth?mode=signup" onClick={() => setMobileMenuOpen(false)}>
                    {t("nav.getstarted")}
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </Link>
                </Button>
              </div>
            </div>
          </div>
        )}
      </nav>

      <main id="main" tabIndex={-1} className="outline-none">
      {/* Hero Section — two columns */}
      <section aria-labelledby="hero-title" className="bg-gradient-to-br from-background via-background to-primary/5 px-4 pt-[calc(6rem+env(safe-area-inset-top,0px))] sm:px-6 lg:px-8 lg:pt-[calc(8rem+env(safe-area-inset-top,0px))]">
        <div className="mx-auto grid max-w-7xl items-center gap-8 pb-8 lg:grid-cols-2 lg:gap-14 lg:pb-14">
          {/* Left — text */}
          <div className="mx-auto max-w-xl text-center lg:mx-0 lg:text-left">
            <div className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-primary">
              <Mic className="h-4 w-4" aria-hidden />
              {language === 'fr' ? 'Documentation clinique' : 'Clinical documentation'}
            </div>
            <h1 id="hero-title" className="mb-5 text-balance text-4xl font-bold leading-tight tracking-tight text-foreground sm:text-5xl xl:text-6xl">
              {t("hero.title.1")}{' '}
              <span className="block text-primary">
                {t("hero.title.2")}
              </span>
            </h1>
            <p className="mb-6 text-pretty text-lg leading-relaxed text-muted-foreground sm:text-xl">
              {t("hero.subtitle")}
            </p>
            <div className="flex flex-col items-center justify-center gap-2 sm:flex-row sm:flex-wrap lg:justify-start">
              <Button size="lg" className="w-full px-5 py-6 text-base sm:w-auto sm:text-lg" asChild>
                {/* Full document navigation keeps the practice environment isolated from clinical providers. */}
                <a href="/practice" aria-describedby="sample-visit-limits">
                  <Play className="w-5 h-5 mr-2" aria-hidden="true" />
                  {t("hero.cta.practice")}
                </a>
              </Button>
              <Button size="lg" variant="ghost" className="w-full px-3 text-base sm:w-auto" asChild>
                <Link to="/auth?mode=signup">
                  {t("hero.cta.trial")}
                  <ArrowRight className="w-5 h-5 ml-2" />
                </Link>
              </Button>
            </div>
            <p id="sample-visit-limits" className="mt-3 text-pretty text-sm text-muted-foreground">{t("hero.demo.note")}</p>
            <p className="mt-5 flex items-start gap-2 border-t pt-4 text-left text-sm leading-relaxed text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
              <span>{t("hero.privacy")}{' '}
                <Link to="/privacy" className="text-primary underline underline-offset-4">{t("footer.privacy")}</Link>
              </span>
            </p>
          </div>

          {/* The exact example visitors can try, before any signup or microphone prompt. */}
          <div className="mx-auto w-full max-w-xl rounded-2xl shadow-xl shadow-primary/10">
            <SampleCorrection compare />
          </div>
        </div>
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-8 gap-y-3 border-t py-5 text-sm sm:justify-between">
          <MarketSelector market={market} fr={language === 'fr'} />
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
            <span>{monthly && <span className="mr-2 text-muted-foreground">{t("pricing.pilot.name")}</span>}
              <a href="/pricing" className="font-semibold text-primary underline underline-offset-4">{monthly ?? t("nav.pricing")}</a>
            </span>
            {hasClinicPrices && <a href="#clinic-cost" className="inline-flex items-center gap-1 font-semibold text-primary underline underline-offset-4">
              {language === 'fr' ? 'Estimer les frais de la clinique' : 'Estimate clinic costs'}<ArrowRight className="h-4 w-4" aria-hidden />
            </a>}
          </div>
          <LanguageCoverageNotice className="w-full text-center" />
        </div>
      </section>

      {/* Trust Badges */}
      <section className="py-12 px-4 sm:px-6 lg:px-8 border-y border-border bg-muted/20">
        <div className="max-w-[1600px] mx-auto">
          <div className="text-center mb-8">
            <p className="text-sm font-medium text-muted-foreground uppercase tracking-wider">
              {t("trust.title")}
            </p>
          </div>
          {/* The row of vendor names that used to sit below this — Epic,
              Cerner, Allscripts, athenahealth, eClinicalWorks, NextGen, under
              the heading "Seamlessly integrates with leading EHR systems" —
              described connections that do not exist. The only interoperability
              in this codebase is pasted-HL7 lab import, C-CDA review and FHIR
              file export; there is no connection to any of those vendors. Six
              recognisable logos is exactly the claim a buyer relies on when
              deciding whether they can leave their current system. */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
            {trustBadges.map((badge, index) => (
              <div key={index} className="flex flex-col items-center text-center p-4">
                <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center mb-3">
                  <badge.icon className="w-7 h-7 text-primary" />
                </div>
                <div className="font-semibold text-foreground">{badge.label}</div>
                <div className="text-sm text-muted-foreground">{badge.description}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features + illustration */}
      <section id="features" className="py-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-[1600px] mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">{t("features.title")}</h2>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">{t("features.subtitle")}</p>
          </div>

          <div className="grid lg:grid-cols-5 gap-10 items-center">
            <div className="lg:col-span-2 flex justify-center">
              <img
                src={doctorTabletUrl}
                alt={language === "fr" ? "Illustration d’un médecin et d’un patient regardant une tablette" : "Illustration of a doctor and patient looking at a tablet"}
                loading="lazy"
                width={520}
                height={520}
                className="w-full max-w-md h-auto"
              />
            </div>
            <div className="lg:col-span-3 grid sm:grid-cols-2 gap-6">
              {features.map((feature, index) => (
                <Card key={index} className="group hover:shadow-lg transition-all duration-300 hover:border-primary/50">
                  <CardContent className="p-6">
                    <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center mb-4 group-hover:bg-primary/20 transition-colors">
                      <feature.icon className="w-6 h-6 text-primary" />
                    </div>
                    <h3 className="text-lg font-semibold text-foreground mb-2">{feature.title}</h3>
                    <p className="text-sm text-muted-foreground">{feature.description}</p>
                    {feature.references && <RegionReferences region={market.region} />}
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
          <div className="mt-8 text-center">
            <a className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline underline-offset-4" href="/features">
              {language === 'fr' ? 'Voir les fonctionnalités et leurs limites' : 'Explore features and limits'}
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
            </a>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section id="how-it-works" className="py-20 px-4 sm:px-6 lg:px-8 bg-muted/30">
        <div className="max-w-[1600px] mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">{t("how.title")}</h2>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">{t("how.subtitle")}</p>
          </div>
          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-8">
            {howItWorks.map((step, index) => (
              <div key={index} className="text-center">
                <div className="relative inline-block mb-6">
                  <div className="w-24 h-24 rounded-2xl bg-primary/10 flex items-center justify-center">
                    <step.icon className="w-10 h-10 text-primary" />
                  </div>
                  <div className="absolute -top-2 -right-2 w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-sm font-bold">
                    {step.step}
                  </div>
                </div>
                <h3 className="text-xl font-semibold text-foreground mb-2">{step.title}</h3>
                <p className="text-muted-foreground">{step.description}</p>
              </div>
            ))}
          </div>
          <div className="mt-12 mx-auto grid max-w-5xl grid-cols-1 items-center gap-8 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
            <div>
              <DemoTour />
              <p className="mt-3 text-center text-xs text-muted-foreground">{t("hero.preview.note")}</p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-6 sm:p-8 text-center space-y-4">
              <h3 className="text-xl font-semibold">{t("how.practice")}</h3>
              <p className="text-sm text-muted-foreground">{t("how.practice.note")}</p>
              <Button size="lg" className="h-auto min-h-11 whitespace-normal px-4 py-2 sm:px-8" asChild>
                <a href="/practice">{t("hero.cta.practice")}<ArrowRight className="ml-2 w-4 h-4" aria-hidden="true" /></a>
              </Button>
              <a href="/how-it-works" className="flex min-h-11 items-center justify-center gap-2 text-sm font-medium text-primary underline underline-offset-4">
                {language === 'fr' ? 'Lire les étapes de la visite' : 'Read the step-by-step guide'}
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
              </a>
              <div className="border-t border-border pt-4">
                <p className="text-sm text-muted-foreground">{t("how.demo.note")}</p>
                <Button variant="link" className="h-auto min-h-10 whitespace-normal" onClick={handleTryDemo}>{t("hero.cta.demo")}</Button>
              </div>
            </div>
          </div>
        </div>
      </section>


      {/* The testimonials section that stood here is removed.

          It carried three named physicians — "Dr. Sarah Chen, Family
          Medicine", "Dr. Michael Roberts, Internal Medicine", "Dr. Emily
          Thompson, Pediatrics" — with five-star ratings and specific
          quantified outcomes ("reduced my documentation time by 60%",
          "efficiency improved 40% in the first month"). None of these people
          exist and the product has never had a user, so no such outcome has
          ever been measured.

          Fabricated endorsements are a different order of problem from an
          overstated feature claim: attributing invented clinical praise to
          invented clinicians is prohibited outright under Canada's Competition
          Act (s. 74.02) and the FTC's endorsement rules, independently of
          whether anyone relies on it. Restore this section when there are real
          customers willing to be quoted — the layout is in git history. */}

      {/* One product. A clinic pays for it by the seat, and only once checkout
          confirms what a seat costs: no amount here is written by hand. */}
      <section id="pilot" className="bg-muted/30 px-4 py-12 sm:px-6 lg:px-8">
        <div className="max-w-[1600px] mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">{t("pricing.title")}</h2>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">{t("pricing.subtitle")}</p>
          </div>
          <div className={hasClinicPrices ? "mx-auto grid max-w-5xl gap-6 lg:grid-cols-2" : "max-w-xl mx-auto"}>
            <Card className="border-primary shadow-lg">
              <CardContent className="flex h-full flex-col p-6">
                <h3 className="text-xl font-semibold text-foreground mb-2">{t("pricing.pilot.name")}</h3>
                <p className="text-muted-foreground mb-4">{t("pricing.pilot.desc")}</p>
                <div className="mb-6">
                  <span className="text-xl font-semibold text-foreground">{monthly ?? unconfirmedPrice(language)}</span>
                </div>
                <ul className="space-y-3 mb-6">
                  {offerPoints.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-muted-foreground">
                      <CheckCircle2 className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
                <AccountAccessSummary />
                <Button className="mt-auto w-full bg-primary hover:bg-primary/90" asChild>
                  <Link to="/auth?mode=signup">{t("pricing.pilot.cta")}</Link>
                </Button>
              </CardContent>
            </Card>
            {hasClinicPrices && (
              <Card id="clinic-cost" tabIndex={-1} className="scroll-mt-[calc(5rem+env(safe-area-inset-top,0px))]">
                <CardContent className="flex h-full flex-col p-6">
                  <h3 className="text-xl font-semibold text-foreground mb-2">{language === "fr" ? "Pour votre clinique" : "For your clinic"}</h3>
                  <p className="mb-4 text-muted-foreground">{language === "fr"
                    ? "Chaque clinicien garde ses propres dossiers. Le personnel de bureau peut gérer les horaires autorisés sans voir les notes."
                    : "Each clinician keeps their own charts. Office staff can manage permitted schedules without seeing notes."}</p>
                  <dl className="mb-6 space-y-3">
                    {clinicPrice && (
                      <div>
                        <dt className="text-sm text-muted-foreground">{language === "fr" ? "Cliniciens" : "Clinicians"}</dt>
                        <dd className="text-xl font-semibold text-foreground">{clinicPrice}</dd>
                      </div>
                    )}
                    {staffPrice && (
                      <div>
                        <dt className="text-sm text-muted-foreground">{language === "fr" ? "Personnel de bureau" : "Office staff"}</dt>
                        <dd className="text-xl font-semibold text-foreground">{staffPrice}</dd>
                      </div>
                    )}
                  </dl>
                  <div className="mb-5"><ClinicEstimate language={language} prices={prices} heading="h4" /></div>
                  <Button variant="outline" className="mt-auto h-auto min-h-10 w-full whitespace-normal text-center" asChild>
                    <a href="/pricing">{language === "fr" ? "Voir ce que paierait votre clinique" : "See what your clinic would pay"}</a>
                  </Button>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="py-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">{t("faq.title")}</h2>
            <p className="text-xl text-muted-foreground">{t("faq.subtitle")}</p>
          </div>
          <Accordion type="single" collapsible className="space-y-4">
            {faqs.map((faq, index) => (
              <AccordionItem key={index} value={`item-${index}`} className="bg-card border border-border rounded-lg px-6">
                <AccordionTrigger className="text-left text-foreground hover:no-underline py-4">
                  {faq.question}
                </AccordionTrigger>
                <AccordionContent forceMount className="text-muted-foreground pb-4 data-[state=closed]:hidden">
                  {faq.answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
          <div className="mt-8 text-center">
            <a href="/faq" className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline underline-offset-4">
              {language === 'fr' ? 'Consulter la FAQ sur les comptes et la vérification' : 'Read the account and verification FAQ'}
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
            </a>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="py-20 px-4 sm:px-6 lg:px-8 bg-primary">
        <div className="max-w-4xl mx-auto text-center">
          <h2 className="text-3xl sm:text-4xl font-bold text-primary-foreground mb-4">{t("cta.title")}</h2>
          <p className="text-xl text-primary-foreground mb-8">{t("cta.subtitle")}</p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <Button size="lg" variant="secondary" className="h-auto min-h-12 max-w-full whitespace-normal px-4 py-3 text-lg sm:px-8" asChild>
              <a href="/practice">
                {t("hero.cta.practice")}
                <ArrowRight className="w-5 h-5 ml-2" />
              </a>
            </Button>
            <Button size="lg" variant="outline" className="h-auto min-h-12 max-w-full whitespace-normal px-4 py-3 text-lg sm:px-8 bg-transparent border-primary-foreground/30 text-primary-foreground hover:bg-primary-foreground/10" asChild>
              <Link to="/privacy">{t("cta.schedule")}</Link>
            </Button>
          </div>
        </div>
      </section>

      </main>

      {/* Footer */}
      <footer className="py-12 px-4 sm:px-6 lg:px-8 bg-card border-t border-border">
        <div className="max-w-[1600px] mx-auto">
          <div className="grid md:grid-cols-4 gap-8 mb-8">
            <div>
              <div className="flex items-center gap-2 mb-4">
                <Logo size={36} />
                <span className="text-xl font-bold text-foreground">GPTDoc</span>
              </div>
              <p className="text-muted-foreground">{t("footer.tagline")}</p>
            </div>
            <div>
              <h4 className="font-semibold text-foreground mb-4">{t("footer.product")}</h4>
              <ul className="space-y-2 text-muted-foreground">
                <li><a href="#features" className="hover:text-foreground transition-colors">{t("nav.features")}</a></li>
                <li><a href="#how-it-works" className="hover:text-foreground transition-colors">{t("nav.how")}</a></li>
                <li><a href="/pricing" className="hover:text-foreground transition-colors">{t("nav.pricing")}</a></li>
                <li><a href="#faq" className="hover:text-foreground transition-colors">{t("nav.faq")}</a></li>
                <li><Link to="/find-care" className="hover:text-foreground transition-colors">{t("nav.findcare")}</Link></li>
              </ul>
            </div>
            <div>
              <h4 className="font-semibold text-foreground mb-4">{t("footer.company")}</h4>
              <ul className="space-y-2 text-muted-foreground">
                {/* The contact the privacy policy publishes: no second address to keep in step with it. */}
                <li><Link to="/contact" className="hover:text-foreground transition-colors">{t("footer.contact")}</Link></li>
              </ul>
            </div>
            <div>
              <h4 className="font-semibold text-foreground mb-4">{t("footer.legal")}</h4>
              <ul className="space-y-2 text-muted-foreground">
                <li><Link to="/privacy" className="hover:text-foreground transition-colors">{t("footer.privacy")}</Link></li>
                <li><Link to="/terms" className="hover:text-foreground transition-colors">{t("footer.terms")}</Link></li>
                {market.homepageAnalytics && <li><HomepageVisit french={language === 'fr'} /></li>}
              </ul>
            </div>
          </div>
          <div className="pt-8 border-t border-border flex flex-col md:flex-row items-center justify-between gap-4">
            <p className="text-muted-foreground text-sm">
              © {new Date().getFullYear()} GPTDoc. {t("footer.rights")}
            </p>
            <LanguageToggle />
          </div>
        </div>
      </footer>
    </div>
    </>
  );
};

export default Landing;
