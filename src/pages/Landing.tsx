import { useState } from "react";
import { DemoTour } from "@/components/landing/DemoTour";
import { Link, useNavigate } from "react-router-dom";
import { LanguageToggle } from "@/components/LanguageToggle";
import { useLanguage } from "@/hooks/useLanguage";
import logoUrl from "@/assets/docnotes-logo.png";
import doctorTabletUrl from "@/assets/doctor-patient-tablet.png";
import doctorConsultUrl from "@/assets/doctor-consult.png";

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
  Star,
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
    alt="DocNotes logo"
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
    { icon: Shield, title: language === "fr" ? "Conforme HIPAA" : "HIPAA Compliant", description: language === "fr" ? "Sécurité de niveau entreprise avec journaux d'audit complets et RBAC." : "Enterprise-grade security with full audit trails and role-based access control." },
    { icon: BarChart3, title: language === "fr" ? "Tableau de bord analytique" : "Analytics Dashboard", description: language === "fr" ? "Insights temps réel sur performance, résultats patients et revenus." : "Real-time insights into practice performance, patient outcomes, and revenue metrics." },
    { icon: MessageSquare, title: language === "fr" ? "Portail patient" : "Patient Portal", description: language === "fr" ? "Messagerie sécurisée, résultats de labo et prise de RDV pour vos patients." : "Secure messaging, lab results, and appointment booking for your patients." },
  ];

  const testimonials = [
    { name: "Dr. Sarah Chen", role: language === "fr" ? "Médecine familiale" : "Family Medicine", image: "SC", quote: language === "fr" ? "DocNotes a réduit mon temps de documentation de 60 %. Enfin plus de temps pour mes patients." : "DocNotes reduced my documentation time by 60%. I finally have time for what matters - my patients.", rating: 5 },
    { name: "Dr. Michael Roberts", role: language === "fr" ? "Médecine interne" : "Internal Medicine", image: "MR", quote: language === "fr" ? "Les suggestions IA sont d'une précision remarquable. Comme avoir un brillant collègue à ses côtés." : "The AI suggestions are incredibly accurate. It's like having a brilliant colleague always by your side.", rating: 5 },
    { name: "Dr. Emily Thompson", role: language === "fr" ? "Pédiatrie" : "Pediatrics", image: "ET", quote: language === "fr" ? "Notre efficacité s'est améliorée de 40 % dès le premier mois." : "Our practice efficiency improved 40% in the first month. The patient portal alone is worth it.", rating: 5 },
  ];

  const howItWorks = [
    { icon: UserPlus, step: "01", title: language === "fr" ? "Inscription en quelques minutes" : "Sign Up in Minutes", description: language === "fr" ? "Créez votre compte et configurez votre cabinet. Sans carte de crédit." : "Create your account and configure your practice settings. No credit card required for the free trial." },
    { icon: Cloud, step: "02", title: language === "fr" ? "Importez vos données" : "Import Your Data", description: language === "fr" ? "Migrez vos dossiers patients depuis votre DME existant en toute sécurité." : "Seamlessly migrate patient records from your existing EHR with our secure import tools." },
    { icon: ClipboardCheck, step: "03", title: language === "fr" ? "Personnalisez votre flux" : "Customize Your Workflow", description: language === "fr" ? "Modèles, plannings et préférences adaptés à votre spécialité." : "Set up templates, schedules, and preferences tailored to your specialty and practice style." },
    { icon: Rocket, step: "04", title: language === "fr" ? "Lancez-vous" : "Go Live", description: language === "fr" ? "Consultez vos patients avec l'aide de l'IA dès le premier jour." : "Start seeing patients with AI-powered documentation and clinical decision support from day one." },
  ];

  const trustBadges = [
    { icon: ShieldCheck, label: "HIPAA", description: "BAA available" },
    { icon: Shield, label: "GDPR", description: "EU data rights" },
    { icon: Lock, label: "SOC 2 Type II", description: "Independently audited" },
    { icon: Cloud, label: "AES-256 + TLS 1.3", description: "End-to-end encrypted" },
  ];

  const integrations = ["Epic", "Cerner", "Allscripts", "athenahealth", "eClinicalWorks", "NextGen"];

  const faqsEn = [
    { question: "How long does it take to get started?", answer: "Most practices are up and running within 24-48 hours. Our onboarding team provides white-glove support to ensure a smooth transition, including data migration from your existing EHR system." },
    { question: "Is DocNotes HIPAA and GDPR compliant?", answer: "Yes to both. DocNotes signs BAAs for HIPAA-covered US customers and Data Processing Agreements for GDPR in the EU. Data is encrypted with AES-256 at rest and TLS 1.3 in transit, access is enforced with Row Level Security and role-based permissions, and every PHI action is written to a hash-chained, tamper-evident audit log." },
    { question: "Can I migrate data from my current EHR?", answer: "Yes. We support data migration from all major EHR systems including Epic, Cerner, Allscripts, and more. Our team handles the entire migration to ensure no data is lost." },
    { question: "What kind of support do you offer?", answer: "We offer email support on Free, priority support on Pro, and 24/7 dedicated support on Pro+." },
    { question: "Is there a free plan?", answer: "Yes. The Free tier lets you try core documentation and scheduling with a limited patient count. Upgrade to Pro or Pro+ anytime." },
    { question: "Can I use DocNotes on mobile devices?", answer: "DocNotes is fully responsive and works on any device — phone, tablet, or desktop." },
  ];

  const faqsFr = [
    { question: "Combien de temps pour démarrer ?", answer: "La plupart des cabinets sont opérationnels en 24 à 48 heures. Notre équipe d'onboarding assure une transition fluide, migration des données comprise." },
    { question: "DocNotes est-il conforme HIPAA et RGPD ?", answer: "Oui aux deux. Nous signons des BAA aux États-Unis et des accords de sous-traitance RGPD en Europe. Les données sont chiffrées en AES-256 au repos et TLS 1.3 en transit, avec RLS et journaux d'audit inviolables." },
    { question: "Puis-je migrer depuis mon DME actuel ?", answer: "Oui — Epic, Cerner, Allscripts et bien d'autres. Notre équipe s'occupe de tout." },
    { question: "Quel support proposez-vous ?", answer: "Support par email en Gratuit, support prioritaire en Pro, support dédié 24/7 en Pro+." },
    { question: "Y a-t-il une offre gratuite ?", answer: "Oui, la formule Gratuite permet d'essayer la documentation et la planification avec un nombre limité de patients." },
    { question: "DocNotes fonctionne-t-il sur mobile ?", answer: "Oui, entièrement responsive sur téléphone, tablette et ordinateur." },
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
    <div className="min-h-screen bg-background dark">
      {/* Navigation */}
      <nav className="fixed top-0 left-0 right-0 z-50 bg-background/80 backdrop-blur-lg border-b border-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <Link to="/" className="flex items-center gap-2">
              <Logo size={36} />
              <span className="text-xl font-bold text-foreground">DocNotes</span>
            </Link>
            <div className="hidden md:flex items-center gap-8">
              <a href="#features" className="text-muted-foreground hover:text-foreground transition-colors">{t("nav.features")}</a>
              <a href="#how-it-works" className="text-muted-foreground hover:text-foreground transition-colors">{t("nav.how")}</a>
              <a href="#pricing" className="text-muted-foreground hover:text-foreground transition-colors">{t("nav.pricing")}</a>
              <a href="#security" className="text-muted-foreground hover:text-foreground transition-colors">{t("nav.security")}</a>
              <a href="#faq" className="text-muted-foreground hover:text-foreground transition-colors">{t("nav.faq")}</a>
            </div>
            <div className="hidden md:flex items-center gap-2">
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
                { href: "#security", label: t("nav.security") },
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

        <div className="max-w-7xl mx-auto grid lg:grid-cols-2 gap-12 items-center">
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
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-8">
            <p className="text-sm font-medium text-muted-foreground uppercase tracking-wider">
              {t("trust.title")}
            </p>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 mb-10">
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
          <div className="border-t border-border pt-8">
            <p className="text-center text-sm text-muted-foreground mb-4">
              {t("trust.integrations")}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-6 md:gap-10">
              {integrations.map((name, index) => (
                <div key={index} className="px-4 py-2 text-lg font-semibold text-muted-foreground/60 hover:text-muted-foreground transition-colors">
                  {name}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Features + illustration */}
      <section id="features" className="py-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">{t("features.title")}</h2>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">{t("features.subtitle")}</p>
          </div>

          <div className="grid lg:grid-cols-5 gap-10 items-center mb-16">
            <div className="lg:col-span-2 flex justify-center">
              <img
                src={doctorTabletUrl}
                alt={language === "fr" ? "Médecin utilisant DocNotes sur tablette avec un patient" : "Doctor showing DocNotes on a tablet to a patient"}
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
        <div className="max-w-7xl mx-auto">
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

      {/* Security & Compliance */}
      <section id="security" className="py-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <div className="grid lg:grid-cols-2 gap-12 items-center mb-12">
            <div>
              <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary/10 text-primary text-sm font-medium mb-4">
                <ShieldCheck className="w-4 h-4" />
                {t("security.badge")}
              </div>
              <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">{t("security.title")}</h2>
              <p className="text-xl text-muted-foreground">{t("security.subtitle")}</p>
            </div>
            <div className="flex justify-center">
              <img
                src={doctorConsultUrl}
                alt={language === "fr" ? "Médecin et patient consultant les données sur tablette" : "Doctor and patient reviewing data on a tablet"}
                loading="lazy"
                width={520}
                height={520}
                className="w-full max-w-md h-auto"
              />
            </div>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6 mb-10">
            {[
              { icon: ShieldCheck, title: "HIPAA Compliant", body: "Signed BAAs, minimum-necessary access, break-glass logging, and an immutable, hash-chained audit trail on every PHI action." },
              { icon: Shield, title: "GDPR Ready", body: "EU data residency options, Data Processing Agreements, plus one-click patient data export and right-to-erasure workflows." },
              { icon: Lock, title: "Encryption everywhere", body: "AES-256 at rest, TLS 1.3 in transit, per-tenant key isolation, and field-level encryption for the most sensitive attributes." },
              { icon: Users, title: "Role-based access", body: "Physician, nurse, front-desk, biller, and admin roles enforced at the database with Row Level Security — not just in the UI." },
              { icon: FileText, title: "Full audit trail", body: "Every view, edit, export, and login is logged with actor, timestamp, and cryptographic chain — tamper-evident by design." },
              { icon: Cloud, title: "Backups & resilience", body: "Point-in-time recovery, geo-redundant backups, and 99.9% uptime SLA. Disaster recovery tested quarterly." },
            ].map((item, i) => (
              <Card key={i} className="bg-card">
                <CardContent className="p-6">
                  <div className="w-11 h-11 rounded-xl bg-primary/10 flex items-center justify-center mb-4">
                    <item.icon className="w-5 h-5 text-primary" />
                  </div>
                  <h3 className="font-semibold text-foreground mb-2">{item.title}</h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">{item.body}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          <div className="rounded-2xl border border-border bg-muted/20 p-6 sm:p-8">
            <div className="grid md:grid-cols-2 gap-6 items-center">
              <div>
                <h3 className="text-xl font-semibold text-foreground mb-2">{t("security.noai.title")}</h3>
                <p className="text-muted-foreground text-sm leading-relaxed">{t("security.noai.body")}</p>
              </div>
              <div className="flex flex-wrap gap-2 md:justify-end">
                {["HIPAA", "GDPR", "SOC 2 Type II", "HITECH", "AES-256", "TLS 1.3", "Zero-retention AI"].map((tag) => (
                  <span key={tag} className="px-3 py-1.5 rounded-full text-xs font-medium bg-background border border-border text-foreground">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Testimonials */}
      <section id="testimonials" className="py-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">{t("testimonials.title")}</h2>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">{t("testimonials.subtitle")}</p>
          </div>
          <div className="grid md:grid-cols-3 gap-8">
            {testimonials.map((testimonial, index) => (
              <Card key={index} className="bg-card">
                <CardContent className="p-6">
                  <div className="flex items-center gap-1 mb-4">
                    {[...Array(testimonial.rating)].map((_, i) => (
                      <Star key={i} className="w-5 h-5 fill-warning text-warning" />
                    ))}
                  </div>
                  <p className="text-foreground mb-6 italic">"{testimonial.quote}"</p>
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center text-primary font-semibold">
                      {testimonial.image}
                    </div>
                    <div>
                      <div className="font-semibold text-foreground">{testimonial.name}</div>
                      <div className="text-sm text-muted-foreground">{testimonial.role}</div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="py-20 px-4 sm:px-6 lg:px-8 bg-muted/30">
        <div className="max-w-7xl mx-auto">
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
        <div className="max-w-7xl mx-auto">
          <div className="grid md:grid-cols-4 gap-8 mb-8">
            <div>
              <div className="flex items-center gap-2 mb-4">
                <Logo size={36} />
                <span className="text-xl font-bold text-foreground">DocNotes</span>
              </div>
              <p className="text-muted-foreground">{t("footer.tagline")}</p>
            </div>
            <div>
              <h4 className="font-semibold text-foreground mb-4">{t("footer.product")}</h4>
              <ul className="space-y-2 text-muted-foreground">
                <li><a href="#features" className="hover:text-foreground transition-colors">{t("nav.features")}</a></li>
                <li><a href="#pricing" className="hover:text-foreground transition-colors">{t("nav.pricing")}</a></li>
                <li><a href="#security" className="hover:text-foreground transition-colors">{t("nav.security")}</a></li>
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
                <li><a href="#security" className="hover:text-foreground transition-colors">{t("footer.hipaa")}</a></li>
                <li><a href="#security" className="hover:text-foreground transition-colors">{t("footer.security")}</a></li>
              </ul>
            </div>
          </div>
          <div className="pt-8 border-t border-border flex flex-col md:flex-row items-center justify-between gap-4">
            <p className="text-muted-foreground text-sm">
              © {new Date().getFullYear()} DocNotes. {t("footer.rights")}
            </p>
            <LanguageToggle />
          </div>
        </div>
      </footer>
    </div>
  );
};

export default Landing;
