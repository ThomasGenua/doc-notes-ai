import { useState } from "react";
import { Helmet } from "react-helmet-async";
import { DemoTour } from "@/components/landing/DemoTour";
import { Link, useNavigate } from "react-router-dom";
import { LanguageToggle } from "@/components/LanguageToggle";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useLanguage } from "@/hooks/useLanguage";
import logoUrl from "@/assets/gptdoc-logo.png";
import doctorTabletUrl from "@/assets/doctor-patient-tablet.png";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  Heart,
  Shield,
  Users,
  FileText,
  Brain,
  Calendar,
  MessageSquare,
  BarChart3,
  CheckCircle2,
  ArrowRight,
  Play,
  Menu,
  X,
  ShieldCheck,
  Lock,
  Cloud,
  UserPlus,
  ClipboardCheck,
  Rocket,
} from "lucide-react";
import { useDemoMode } from "@/hooks/useDemoMode";

const Logo = ({ size = 40 }: { size?: number }) => (
  <img
    src={logoUrl}
    alt="GPTDoc logo"
    width={size}
    height={size}
    className="rounded-xl"
    style={{ width: size, height: size }}
  />
);

const Landing = () => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { enterDemoMode } = useDemoMode();
  const navigate = useNavigate();
  const { t, language } = useLanguage();

  const handleTryDemo = () => {
    enterDemoMode();
    navigate("/app");
  };

  const features = [
    { icon: FileText, title: language === "fr" ? "Notes cliniques intelligentes" : "Smart Clinical Notes", description: language === "fr" ? "Documentation IA qui s'écrit toute seule. Plus de temps pour vos patients." : "AI-powered documentation that writes itself. Spend more time with patients, less on paperwork." },
    { icon: Brain, title: language === "fr" ? "Diagnostic assisté par IA" : "AI Diagnostics", description: language === "fr" ? "Diagnostics différentiels, interactions médicamenteuses et suggestions de traitement." : "Get differential diagnoses, drug interactions, and treatment suggestions powered by medical AI." },
    { icon: Calendar, title: language === "fr" ? "Planning intelligent" : "Intelligent Scheduling", description: language === "fr" ? "Gestion de RDV avec rappels automatisés et liste d'attente optimisée." : "Smart appointment management with automated reminders and waitlist optimization." },
    { icon: ShieldCheck, title: language === "fr" ? "Sécurité & conformité" : "Safety & Compliance", description: language === "fr" ? "Chiffrement AES-256, RLS, et journal d'audit inviolable des modifications cliniques." : "AES-256 encryption, Row Level Security, and a tamper-evident audit log of clinical changes." },
  ];


  const howItWorks = [
    { icon: UserPlus, step: "01", title: language === "fr" ? "Inscription en quelques minutes" : "Sign Up in Minutes", description: language === "fr" ? "Créez votre compte et configurez votre cabinet. Sans carte de crédit." : "Create your account and configure your practice settings. No credit card required for the free trial." },
    { icon: Cloud, step: "02", title: language === "fr" ? "Importez vos données" : "Import Your Data", description: language === "fr" ? "Migrez vos dossiers patients depuis votre DME existant en toute sécurité." : "Seamlessly migrate patient records from your existing EHR with our secure import tools." },
    { icon: ClipboardCheck, step: "03", title: language === "fr" ? "Personnalisez votre flux" : "Customize Your Workflow", description: language === "fr" ? "Modèles, plannings et préférences adaptés à votre spécialité." : "Set up templates, schedules, and preferences tailored to your specialty and practice style." },
    { icon: Rocket, step: "04", title: language === "fr" ? "Lancez-vous" : "Go Live", description: language === "fr" ? "Consultez vos patients avec l'aide de l'IA dès le premier jour." : "Start seeing patients with AI-powered documentation and clinical decision support from day one." },
  ];

  // The "SOC 2 Type II — Independently audited" badge was removed: no such
  // audit has been performed, and a Type II report in particular attests to
  // controls operating over an observation window, which cannot be true of a
  // product that has not yet operated. Claiming a certification you do not
  // hold is the one item on this page that misleads a buyer in a way they
  // cannot check for themselves.
  const trustBadges = [
    { icon: ShieldCheck, label: "HIPAA", description: "BAA available" },
    { icon: Shield, label: "GDPR", description: "EU data rights" },
    { icon: Cloud, label: "AES-256 + TLS 1.3", description: "Encrypted in transit and at rest" },
  ];

  const faqsEn = [
    // Dropped the "24-48 hours" figure (never measured, no customer has been
    // onboarded) and the promise of migration support, which contradicted the
    // migration answer below it.
    { question: "How long does it take to get started?", answer: "You can create an account and start documenting the same day. Setting up your practice details and preferences takes a few minutes; get in touch if you'd like help with the transition." },
    // "every PHI action" was not true: changes to clinical records are captured
    // by a hash-chained trigger, but reads are not recorded at all, and reading
    // a chart is the access a privacy complaint is usually about. Narrowed to
    // what the audit trail actually covers.
    { question: "Is GPTDoc HIPAA and GDPR compliant?", answer: "GPTDoc signs BAAs for HIPAA-covered US customers and Data Processing Agreements for GDPR in the EU. Data is encrypted with AES-256 at rest and TLS 1.3 in transit, and access is enforced with Row Level Security and role-based permissions. Changes to clinical records are written to a hash-chained, tamper-evident audit log." },
    // Was "all major EHR systems including Epic, Cerner, Allscripts... our team
    // handles the entire migration". What exists is a CSV importer for patient
    // demographics. Promising a full-fidelity migration to a clinic that is
    // about to leave its current EHR is the costliest possible thing to be
    // wrong about.
    { question: "Can I migrate data from my current EHR?", answer: "Patient demographics can be imported from a CSV export. Bringing across clinical history — notes, medications, labs and immunizations — is not yet supported, so talk to us about your current system before switching." },
    { question: "What kind of support do you offer?", answer: "We offer email support on Free, priority support on Pro, and 24/7 dedicated support on Pro+." },
    { question: "Is there a free plan?", answer: "Yes. The Free tier lets you try core documentation and scheduling with a limited patient count. Upgrade to Pro or Pro+ anytime." },
    { question: "Can I use GPTDoc on mobile devices?", answer: "GPTDoc is fully responsive and works on any device — phone, tablet, or desktop." },
  ];

  const faqsFr = [
    { question: "Combien de temps pour démarrer ?", answer: "Vous pouvez créer un compte et commencer à documenter le jour même. La configuration de votre cabinet prend quelques minutes ; écrivez-nous si vous souhaitez de l'aide pour la transition." },
    { question: "GPTDoc est-il conforme HIPAA et RGPD ?", answer: "Nous signons des BAA aux États-Unis et des accords de sous-traitance RGPD en Europe. Les données sont chiffrées en AES-256 au repos et TLS 1.3 en transit, avec RLS et permissions par rôle. Les modifications des dossiers cliniques sont inscrites dans un journal d'audit inviolable à chaînage de hachage." },
    { question: "Puis-je migrer depuis mon DME actuel ?", answer: "Les données démographiques des patients peuvent être importées depuis un export CSV. La reprise de l'historique clinique — notes, médicaments, analyses, vaccins — n'est pas encore prise en charge : parlez-nous de votre système actuel avant de changer." },
    { question: "Quel support proposez-vous ?", answer: "Support par email en Gratuit, support prioritaire en Pro, support dédié 24/7 en Pro+." },
    { question: "Y a-t-il une offre gratuite ?", answer: "Oui, la formule Gratuite permet d'essayer la documentation et la planification avec un nombre limité de patients." },
    { question: "GPTDoc fonctionne-t-il sur mobile ?", answer: "Oui, entièrement responsive sur téléphone, tablette et ordinateur." },
  ];

  const faqs = language === "fr" ? faqsFr : faqsEn;

  const plans = [
    {
      name: t("pricing.free.name"),
      desc: t("pricing.free.desc"),
      price: language === "fr" ? "0 $" : "$0",
      per: t("pricing.per"),
      features: language === "fr"
        ? ["Jusqu'à 25 patients", "Notes cliniques de base", "Portail patient (lecture seule)", "Support par email"]
        : ["Up to 25 patients", "Basic clinical notes", "Read-only patient portal", "Email support"],
      cta: t("pricing.free.cta"),
      highlight: false,
      variant: "outline" as const,
    },
    {
      name: t("pricing.pro.name"),
      desc: t("pricing.pro.desc"),
      price: "$44",
      per: t("pricing.per"),
      features: language === "fr"
        ? ["Patients illimités", "Documentation IA (dictée vocale)", "Diagnostic différentiel & CDS", "Portail patient complet", "Support prioritaire"]
        : ["Unlimited patients", "AI documentation (voice dictation)", "Differential diagnosis & CDS", "Full patient portal", "Priority support"],
      cta: t("pricing.pro.cta"),
      highlight: true,
      variant: "default" as const,
    },
    {
      name: t("pricing.proplus.name"),
      desc: t("pricing.proplus.desc"),
      price: "$65",
      per: t("pricing.per"),
      features: language === "fr"
        ? ["Tout dans Pro", "Multi-praticiens & multi-sites", "Analyses avancées & RCM", "Télésanté & RPM", "Support dédié 24/7"]
        : ["Everything in Pro", "Multi-provider & multi-office", "Advanced analytics & RCM", "Telehealth & RPM", "24/7 dedicated support"],
      cta: t("pricing.proplus.cta"),
      highlight: false,
      variant: "outline" as const,
    },
  ];

  return (
    <>
      <Helmet>
        <title>GPTDoc — AI EHR that cuts documentation time</title>
        <meta name="description" content="AI-assisted EHR with documentation, scheduling, billing, and a patient portal. Built with row-level access control and an audit log." />
        <link rel="canonical" href="https://id-preview--42ccaa39-d906-4f75-9f46-99f2dfc8c8c3.lovable.app/" />
        <meta property="og:title" content="GPTDoc — AI EHR that cuts documentation time" />
        <meta property="og:description" content="AI-assisted EHR with documentation, scheduling, billing, and a patient portal." />
        <meta property="og:url" content="https://id-preview--42ccaa39-d906-4f75-9f46-99f2dfc8c8c3.lovable.app/" />
        <meta property="og:type" content="website" />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="GPTDoc — AI EHR that cuts documentation time" />
        <meta name="twitter:description" content="AI-assisted EHR with documentation, scheduling, billing, and a patient portal." />
      </Helmet>
    <div className="min-h-screen bg-background">
      {/* Navigation */}
      <nav className="fixed top-0 left-0 right-0 z-50 bg-background/80 backdrop-blur-lg border-b border-border">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <Link to="/" className="flex items-center gap-2">
              <Logo size={36} />
              <span className="text-xl font-bold text-foreground">GPTDoc</span>
            </Link>
            <div className="hidden md:flex items-center gap-8">
              <a href="#features" className="text-muted-foreground hover:text-foreground transition-colors">{t("nav.features")}</a>
              <a href="#how-it-works" className="text-muted-foreground hover:text-foreground transition-colors">{t("nav.how")}</a>
              <a href="#pricing" className="text-muted-foreground hover:text-foreground transition-colors">{t("nav.pricing")}</a>
              <a href="#faq" className="text-muted-foreground hover:text-foreground transition-colors">{t("nav.faq")}</a>
            </div>
            <div className="hidden md:flex items-center gap-2">
              <ThemeToggle />
              <LanguageToggle />
              <Button variant="ghost" asChild>
                <Link to="/auth">{t("nav.signin")}</Link>
              </Button>
              <Button className="bg-primary hover:bg-primary/90" asChild>
                <Link to="/auth">
                  {t("nav.getstarted")}
                  <ArrowRight className="w-4 h-4 ml-2" />
                </Link>
              </Button>
            </div>
            <div className="flex items-center gap-1 md:hidden">
              <ThemeToggle />
              <LanguageToggle />
              <button
                className="p-2 rounded-lg hover:bg-muted transition-colors"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                aria-label="Menu"
              >
                {mobileMenuOpen ? <X className="w-6 h-6 text-foreground" /> : <Menu className="w-6 h-6 text-foreground" />}
              </button>
            </div>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden bg-background border-b border-border">
            <div className="px-4 py-4 space-y-3">
              {[
                { href: "#features", label: t("nav.features") },
                { href: "#how-it-works", label: t("nav.how") },
                { href: "#pricing", label: t("nav.pricing") },
                { href: "#faq", label: t("nav.faq") },
              ].map((l) => (
                <a
                  key={l.href}
                  href={l.href}
                  className="block py-2 text-foreground hover:text-primary transition-colors"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  {l.label}
                </a>
              ))}
              <div className="pt-4 border-t border-border space-y-3">
                <Button variant="outline" className="w-full" onClick={() => { setMobileMenuOpen(false); handleTryDemo(); }}>
                  <Play className="w-4 h-4 mr-2" />
                  {t("hero.cta.demo")}
                </Button>
                <Button variant="ghost" className="w-full" asChild>
                  <Link to="/auth" onClick={() => setMobileMenuOpen(false)}>{t("nav.signin")}</Link>
                </Button>
                <Button className="w-full bg-primary hover:bg-primary/90" asChild>
                  <Link to="/auth" onClick={() => setMobileMenuOpen(false)}>
                    {t("nav.getstarted")}
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </Link>
                </Button>
              </div>
            </div>
          </div>
        )}
      </nav>

      {/* Hero Section — two columns */}
      <section className="pt-28 pb-16 px-4 sm:px-6 lg:px-8 relative overflow-hidden">
        <div className="absolute inset-0 -z-10">
          <div className="absolute top-0 right-0 w-[600px] h-[600px] bg-primary/10 rounded-full blur-3xl" />
          <div className="absolute bottom-0 left-0 w-[400px] h-[400px] bg-primary/10 rounded-full blur-3xl" />
        </div>

        <div className="max-w-[1600px] mx-auto grid lg:grid-cols-2 gap-12 items-center">
          {/* Left — text */}
          <div className="text-center lg:text-left">
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary/10 text-primary text-sm font-medium mb-6">
              <Heart className="w-4 h-4" />
              {t("hero.badge")}
            </div>
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold text-foreground leading-tight mb-6">
              {t("hero.title.1")}
              <span className="block text-transparent bg-clip-text bg-gradient-to-r from-primary to-primary/60">
                {t("hero.title.2")}
              </span>
            </h1>
            <p className="text-xl text-muted-foreground mb-8 max-w-xl mx-auto lg:mx-0">
              {t("hero.subtitle")}
            </p>
            <div className="flex flex-col sm:flex-row items-center lg:items-start justify-center lg:justify-start gap-4">
              <Button size="lg" className="text-lg px-8 py-6 bg-primary hover:bg-primary/90 w-full sm:w-auto" asChild>
                <Link to="/auth">
                  {t("hero.cta.trial")}
                  <ArrowRight className="w-5 h-5 ml-2" />
                </Link>
              </Button>
              <Button size="lg" variant="outline" className="text-lg px-8 py-6 w-full sm:w-auto" onClick={handleTryDemo}>
                <Play className="w-5 h-5 mr-2" />
                {t("hero.cta.demo")}
              </Button>
            </div>
          </div>

          {/* Right — interactive dashboard demo */}
          <div className="relative">
            <div className="absolute -inset-6 bg-gradient-to-tr from-primary/20 via-transparent to-primary/20 blur-3xl -z-10" />
            <DemoTour />
            <p className="mt-3 text-center text-xs text-muted-foreground">
              {t("hero.preview.note")}
            </p>
          </div>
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

          <div className="grid lg:grid-cols-5 gap-10 items-center mb-16">
            <div className="lg:col-span-2 flex justify-center">
              <img
                src={doctorTabletUrl}
                alt={language === "fr" ? "Médecin utilisant GPTDoc sur tablette avec un patient" : "Doctor showing GPTDoc on a tablet to a patient"}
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
                  </CardContent>
                </Card>
              ))}
            </div>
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

      {/* Pricing */}
      <section id="pricing" className="py-20 px-4 sm:px-6 lg:px-8 bg-muted/30">
        <div className="max-w-[1600px] mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">{t("pricing.title")}</h2>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">{t("pricing.subtitle")}</p>
          </div>
          <div className="grid md:grid-cols-3 gap-8 max-w-5xl mx-auto">
            {plans.map((plan, idx) => (
              <Card key={idx} className={`relative ${plan.highlight ? "border-primary shadow-lg md:scale-105" : ""}`}>
                {plan.highlight && (
                  <div className="absolute -top-4 left-1/2 -translate-x-1/2 px-4 py-1 bg-primary text-primary-foreground text-sm font-medium rounded-full">
                    {t("pricing.popular")}
                  </div>
                )}
                <CardContent className="p-6">
                  <h3 className="text-xl font-semibold text-foreground mb-2">{plan.name}</h3>
                  <p className="text-muted-foreground mb-4">{plan.desc}</p>
                  <div className="mb-6">
                    <span className="text-4xl font-bold text-foreground">{plan.price}</span>
                    <span className="text-muted-foreground">{plan.per}</span>
                  </div>
                  <ul className="space-y-3 mb-6">
                    {plan.features.map((item, i) => (
                      <li key={i} className="flex items-start gap-2 text-muted-foreground">
                        <CheckCircle2 className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                  <Button
                    variant={plan.variant}
                    className={`w-full ${plan.highlight ? "bg-primary hover:bg-primary/90" : ""}`}
                    asChild
                  >
                    <Link to="/auth">{plan.cta}</Link>
                  </Button>
                </CardContent>
              </Card>
            ))}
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
                <AccordionContent className="text-muted-foreground pb-4">
                  {faq.answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>

      {/* CTA */}
      <section className="py-20 px-4 sm:px-6 lg:px-8 bg-primary">
        <div className="max-w-4xl mx-auto text-center">
          <h2 className="text-3xl sm:text-4xl font-bold text-primary-foreground mb-4">{t("cta.title")}</h2>
          <p className="text-xl text-primary-foreground/80 mb-8">{t("cta.subtitle")}</p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <Button size="lg" variant="secondary" className="text-lg px-8 py-6" asChild>
              <Link to="/auth">
                {t("cta.trial")}
                <ArrowRight className="w-5 h-5 ml-2" />
              </Link>
            </Button>
            <Button size="lg" variant="outline" className="text-lg px-8 py-6 bg-transparent border-primary-foreground/30 text-primary-foreground hover:bg-primary-foreground/10">
              {t("cta.schedule")}
            </Button>
          </div>
        </div>
      </section>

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
                <li><a href="#pricing" className="hover:text-foreground transition-colors">{t("nav.pricing")}</a></li>
              </ul>
            </div>
            <div>
              <h4 className="font-semibold text-foreground mb-4">{t("footer.company")}</h4>
              <ul className="space-y-2 text-muted-foreground">
                <li><a href="#" className="hover:text-foreground transition-colors">About</a></li>
                <li><a href="#" className="hover:text-foreground transition-colors">Contact</a></li>
              </ul>
            </div>
            <div>
              <h4 className="font-semibold text-foreground mb-4">{t("footer.legal")}</h4>
              <ul className="space-y-2 text-muted-foreground">
                <li><Link to="/privacy" className="hover:text-foreground transition-colors">{t("footer.privacy")}</Link></li>
                <li><Link to="/terms" className="hover:text-foreground transition-colors">{t("footer.terms")}</Link></li>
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
