import { useState } from "react";
import { DemoTour } from "@/components/landing/DemoTour";
import { Link, useNavigate } from "react-router-dom";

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
  Clock,
  Users,
  FileText,
  Brain,
  Stethoscope,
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
  Zap,
  UserPlus,
  ClipboardCheck,
  Rocket,
} from "lucide-react";
import { useDemoMode } from "@/hooks/useDemoMode";

const Landing = () => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { enterDemoMode } = useDemoMode();
  const navigate = useNavigate();

  const handleTryDemo = () => {
    enterDemoMode();
    navigate('/app');
  };

  const features = [
    {
      icon: FileText,
      title: "Smart Clinical Notes",
      description: "AI-powered documentation that writes itself. Spend more time with patients, less on paperwork.",
    },
    {
      icon: Brain,
      title: "AI Diagnostics",
      description: "Get differential diagnoses, drug interactions, and treatment suggestions powered by medical AI.",
    },
    {
      icon: Calendar,
      title: "Intelligent Scheduling",
      description: "Smart appointment management with automated reminders and waitlist optimization.",
    },
    {
      icon: Shield,
      title: "HIPAA Compliant",
      description: "Enterprise-grade security with full audit trails and role-based access control.",
    },
    {
      icon: BarChart3,
      title: "Analytics Dashboard",
      description: "Real-time insights into practice performance, patient outcomes, and revenue metrics.",
    },
    {
      icon: MessageSquare,
      title: "Patient Portal",
      description: "Secure messaging, lab results, and appointment booking for your patients.",
    },
  ];

  const testimonials = [
    {
      name: "Dr. Sarah Chen",
      role: "Family Medicine",
      image: "SC",
      quote: "docnotes.ai reduced my documentation time by 60%. I finally have time for what matters - my patients.",
      rating: 5,
    },
    {
      name: "Dr. Michael Roberts",
      role: "Internal Medicine",
      image: "MR",
      quote: "The AI suggestions are incredibly accurate. It's like having a brilliant colleague always by your side.",
      rating: 5,
    },
    {
      name: "Dr. Emily Thompson",
      role: "Pediatrics",
      image: "ET",
      quote: "Our practice efficiency improved 40% in the first month. The patient portal alone is worth it.",
      rating: 5,
    },
  ];

  const stats = [
    { value: "10,000+", label: "Healthcare Providers" },
    { value: "5M+", label: "Patients Served" },
    { value: "60%", label: "Time Saved on Documentation" },
    { value: "99.9%", label: "Uptime Guaranteed" },
  ];

  const howItWorks = [
    {
      icon: UserPlus,
      step: "01",
      title: "Sign Up in Minutes",
      description: "Create your account and configure your practice settings. No credit card required for the free trial.",
    },
    {
      icon: Cloud,
      step: "02",
      title: "Import Your Data",
      description: "Seamlessly migrate patient records from your existing EHR with our secure import tools.",
    },
    {
      icon: ClipboardCheck,
      step: "03",
      title: "Customize Your Workflow",
      description: "Set up templates, schedules, and preferences tailored to your specialty and practice style.",
    },
    {
      icon: Rocket,
      step: "04",
      title: "Go Live",
      description: "Start seeing patients with AI-powered documentation and clinical decision support from day one.",
    },
  ];

  const trustBadges = [
    { icon: ShieldCheck, label: "HIPAA Compliant", description: "BAA available" },
    { icon: Shield, label: "GDPR Ready", description: "EU data rights" },
    { icon: Lock, label: "SOC 2 Type II", description: "Independently audited" },
    { icon: Cloud, label: "AES-256 + TLS 1.3", description: "End-to-end encrypted" },
  ];


  const integrations = [
    "Epic", "Cerner", "Allscripts", "athenahealth", "eClinicalWorks", "NextGen"
  ];

  const faqs = [
    {
      question: "How long does it take to get started?",
      answer: "Most practices are up and running within 24-48 hours. Our onboarding team provides white-glove support to ensure a smooth transition, including data migration from your existing EHR system.",
    },
    {
      question: "Is docnotes.ai HIPAA and GDPR compliant?",
      answer: "Yes to both. docnotes.ai signs BAAs for HIPAA-covered US customers and Data Processing Agreements for GDPR in the EU. Data is encrypted with AES-256 at rest and TLS 1.3 in transit, access is enforced with Row Level Security and role-based permissions, and every PHI action is written to a hash-chained, tamper-evident audit log. We're SOC 2 Type II audited and never train AI models on your patient data.",
    },

    {
      question: "Can I migrate data from my current EHR?",
      answer: "Yes! We support data migration from all major EHR systems including Epic, Cerner, Allscripts, and more. Our team handles the entire migration process to ensure no data is lost.",
    },
    {
      question: "What kind of support do you offer?",
      answer: "We offer 24/7 phone and email support for all plans. Professional and Enterprise plans include dedicated account managers and priority response times under 1 hour.",
    },
    {
      question: "Is there a free trial?",
      answer: "Yes! We offer a 14-day free trial with full access to all Professional plan features. No credit card required to start. You can cancel anytime during the trial with no obligation.",
    },
    {
      question: "Can I use docnotes.ai on mobile devices?",
      answer: "docnotes.ai is fully responsive and works on any device. We also offer native iOS and Android apps for on-the-go access to patient records, scheduling, and secure messaging.",
    },
  ];

  return (
    <div className="min-h-screen bg-background">
      {/* Navigation */}
      <nav className="fixed top-0 left-0 right-0 z-50 bg-background/80 backdrop-blur-lg border-b border-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center gap-2">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-primary to-primary/60 flex items-center justify-center">
                <Stethoscope className="w-6 h-6 text-primary-foreground" />
              </div>
              <span className="text-xl font-bold text-foreground">docnotes.ai</span>
            </div>
            <div className="hidden md:flex items-center gap-8">
              <a href="#features" className="text-muted-foreground hover:text-foreground transition-colors">Features</a>
              <a href="#how-it-works" className="text-muted-foreground hover:text-foreground transition-colors">How It Works</a>
              <a href="#testimonials" className="text-muted-foreground hover:text-foreground transition-colors">Testimonials</a>
              <a href="#pricing" className="text-muted-foreground hover:text-foreground transition-colors">Pricing</a>
              <a href="#security" className="text-muted-foreground hover:text-foreground transition-colors">Security</a>
              <a href="#faq" className="text-muted-foreground hover:text-foreground transition-colors">FAQ</a>

            </div>
            <div className="hidden md:flex items-center gap-3">
              <Button variant="ghost" asChild>
                <Link to="/auth">Sign In</Link>
              </Button>
              <Button className="bg-primary hover:bg-primary/90" asChild>
                <Link to="/auth">
                  Get Started
                  <ArrowRight className="w-4 h-4 ml-2" />
                </Link>
              </Button>
            </div>
            {/* Mobile menu button */}
            <button
              className="md:hidden p-2 rounded-lg hover:bg-muted transition-colors"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            >
              {mobileMenuOpen ? (
                <X className="w-6 h-6 text-foreground" />
              ) : (
                <Menu className="w-6 h-6 text-foreground" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile menu */}
        {mobileMenuOpen && (
          <div className="md:hidden bg-background border-b border-border">
            <div className="px-4 py-4 space-y-3">
              <a 
                href="#features" 
                className="block py-2 text-foreground hover:text-primary transition-colors"
                onClick={() => setMobileMenuOpen(false)}
              >
                Features
              </a>
              <a 
                href="#how-it-works" 
                className="block py-2 text-foreground hover:text-primary transition-colors"
                onClick={() => setMobileMenuOpen(false)}
              >
                How It Works
              </a>
              <a 
                href="#testimonials" 
                className="block py-2 text-foreground hover:text-primary transition-colors"
                onClick={() => setMobileMenuOpen(false)}
              >
                Testimonials
              </a>
              <a 
                href="#pricing" 
                className="block py-2 text-foreground hover:text-primary transition-colors"
                onClick={() => setMobileMenuOpen(false)}
              >
                Pricing
              </a>
              <a 
                href="#faq" 
                className="block py-2 text-foreground hover:text-primary transition-colors"
                onClick={() => setMobileMenuOpen(false)}
              >
                FAQ
              </a>
              <div className="pt-4 border-t border-border space-y-3">
                <Button 
                  variant="outline" 
                  className="w-full"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleTryDemo();
                  }}
                >
                  <Play className="w-4 h-4 mr-2" />
                  Try Live Demo
                </Button>
                <Button variant="ghost" className="w-full" asChild>
                  <Link to="/auth" onClick={() => setMobileMenuOpen(false)}>Sign In</Link>
                </Button>
                <Button className="w-full bg-primary hover:bg-primary/90" asChild>
                  <Link to="/auth" onClick={() => setMobileMenuOpen(false)}>
                    Get Started
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </Link>
                </Button>
              </div>
            </div>
          </div>
        )}
      </nav>

      {/* Hero Section */}
      <section className="pt-32 pb-20 px-4 sm:px-6 lg:px-8 relative overflow-hidden">
        {/* Background decoration */}
        <div className="absolute inset-0 -z-10">
          <div className="absolute top-0 right-0 w-[600px] h-[600px] bg-primary/5 rounded-full blur-3xl" />
          <div className="absolute bottom-0 left-0 w-[400px] h-[400px] bg-primary/10 rounded-full blur-3xl" />
        </div>
        
        <div className="max-w-7xl mx-auto">
          <div className="text-center max-w-4xl mx-auto">
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary/10 text-primary text-sm font-medium mb-6">
              <Heart className="w-4 h-4" />
              Trusted by 10,000+ Healthcare Providers
            </div>
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold text-foreground leading-tight mb-6">
              Less documentation,
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-primary to-primary/60"> more patients </span>
            </h1>
            <p className="text-xl text-muted-foreground mb-8 max-w-2xl mx-auto">
              docnotes.ai cuts doctor documentation time, keeps every patient organized in one place, and safely stores anonymized clinical data — HIPAA and GDPR compliant.
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
              <Button size="lg" className="text-lg px-8 py-6 bg-primary hover:bg-primary/90" asChild>
                <Link to="/auth">
                  Start Free Trial
                  <ArrowRight className="w-5 h-5 ml-2" />
                </Link>
              </Button>
              <Button 
                size="lg" 
                variant="outline" 
                className="text-lg px-8 py-6"
                onClick={handleTryDemo}
              >
                <Play className="w-5 h-5 mr-2" />
                Try Live Demo
              </Button>
            </div>
          </div>

          {/* Live Demo Tour */}
          <div className="mt-12 sm:mt-16 relative">
            <div className="absolute -inset-4 bg-gradient-to-tr from-primary/10 via-transparent to-primary/10 blur-2xl -z-10" />
            <DemoTour />
            <p className="mt-4 text-center text-xs text-muted-foreground">
              Interactive preview — click a step or press play. No signup required.
            </p>
          </div>
        </div>
      </section>


      {/* Trust Badges Section */}
      <section className="py-12 px-4 sm:px-6 lg:px-8 border-y border-border bg-muted/20">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-8">
            <p className="text-sm font-medium text-muted-foreground uppercase tracking-wider">
              Enterprise-Grade Security & Compliance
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
              Seamlessly integrates with leading EHR systems
            </p>
            <div className="flex flex-wrap items-center justify-center gap-6 md:gap-10">
              {integrations.map((name, index) => (
                <div 
                  key={index} 
                  className="px-4 py-2 text-lg font-semibold text-muted-foreground/60 hover:text-muted-foreground transition-colors"
                >
                  {name}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Stats Section */}
      <section className="py-16 px-4 sm:px-6 lg:px-8 bg-muted/30">
        <div className="max-w-7xl mx-auto">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-8">
            {stats.map((stat, index) => (
              <div key={index} className="text-center">
                <div className="text-3xl sm:text-4xl font-bold text-primary mb-2">{stat.value}</div>
                <div className="text-muted-foreground">{stat.label}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section id="features" className="py-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">
              Everything You Need to Run Your Practice
            </h2>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">
              Powerful tools designed by physicians, for physicians. Streamline every aspect of patient care.
            </p>
          </div>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">
            {features.map((feature, index) => (
              <Card key={index} className="group hover:shadow-lg transition-all duration-300 hover:border-primary/50">
                <CardContent className="p-6">
                  <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center mb-4 group-hover:bg-primary/20 transition-colors">
                    <feature.icon className="w-6 h-6 text-primary" />
                  </div>
                  <h3 className="text-xl font-semibold text-foreground mb-2">{feature.title}</h3>
                  <p className="text-muted-foreground">{feature.description}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* How It Works Section */}
      <section id="how-it-works" className="py-20 px-4 sm:px-6 lg:px-8 bg-muted/30">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">
              Get Started in 4 Simple Steps
            </h2>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">
              From signup to seeing your first patient — we make the transition seamless.
            </p>
          </div>
          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-8">
            {howItWorks.map((step, index) => (
              <div key={index} className="relative">
                {index < howItWorks.length - 1 && (
                  <div className="hidden lg:block absolute top-12 left-full w-full h-0.5 bg-gradient-to-r from-primary/50 to-transparent -translate-x-4" />
                )}
                <div className="text-center">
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
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Security & Compliance Section */}
      <section id="security" className="py-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-12">
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary/10 text-primary text-sm font-medium mb-4">
              <ShieldCheck className="w-4 h-4" />
              Safety & Compliance
            </div>
            <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">
              Your patients' data, treated like it's ours
            </h2>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">
              docnotes.ai is engineered from the ground up for regulated healthcare —
              HIPAA in the US, GDPR in the EU, and defense-in-depth everywhere.
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6 mb-10">
            {[
              {
                icon: ShieldCheck,
                title: "HIPAA Compliant",
                body: "Signed BAAs, minimum-necessary access, break-glass logging, and an immutable, hash-chained audit trail on every PHI action.",
              },
              {
                icon: Shield,
                title: "GDPR Ready",
                body: "EU data residency options, Data Processing Agreements, plus one-click patient data export and right-to-erasure workflows.",
              },
              {
                icon: Lock,
                title: "Encryption everywhere",
                body: "AES-256 at rest, TLS 1.3 in transit, per-tenant key isolation, and field-level encryption for the most sensitive attributes.",
              },
              {
                icon: Users,
                title: "Role-based access",
                body: "Physician, nurse, front-desk, biller, and admin roles enforced at the database with Row Level Security — not just in the UI.",
              },
              {
                icon: FileText,
                title: "Full audit trail",
                body: "Every view, edit, export, and login is logged with actor, timestamp, and cryptographic chain — tamper-evident by design.",
              },
              {
                icon: Cloud,
                title: "Backups & resilience",
                body: "Point-in-time recovery, geo-redundant backups, and 99.9% uptime SLA. Disaster recovery tested quarterly.",
              },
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
                <h3 className="text-xl font-semibold text-foreground mb-2">
                  We don't train AI models on your patient data
                </h3>
                <p className="text-muted-foreground text-sm leading-relaxed">
                  AI features run through zero-retention inference providers under
                  BAA. Your PHI is never used to train foundation models, never
                  shared with third parties, and never leaves your compliance
                  perimeter without your explicit action.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 md:justify-end">
                {["HIPAA", "GDPR", "SOC 2 Type II", "HITECH", "AES-256", "TLS 1.3", "Zero-retention AI"].map((t) => (
                  <span
                    key={t}
                    className="px-3 py-1.5 rounded-full text-xs font-medium bg-background border border-border text-foreground"
                  >
                    {t}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Testimonials Section */}
      <section id="testimonials" className="py-20 px-4 sm:px-6 lg:px-8">

        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">
              Loved by Healthcare Professionals
            </h2>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">
              Join thousands of providers who've transformed their practice with docnotes.ai.
            </p>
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

      {/* Pricing Section */}
      <section id="pricing" className="py-20 px-4 sm:px-6 lg:px-8 bg-muted/30">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">
              Simple, Transparent Pricing
            </h2>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">
              Start free, scale as you grow. No hidden fees, no surprises.
            </p>
          </div>
          <div className="grid md:grid-cols-3 gap-8 max-w-5xl mx-auto">
            {/* Starter Plan */}
            <Card className="relative">
              <CardContent className="p-6">
                <h3 className="text-xl font-semibold text-foreground mb-2">Starter</h3>
                <p className="text-muted-foreground mb-4">Perfect for solo practitioners</p>
                <div className="mb-6">
                  <span className="text-4xl font-bold text-foreground">$99</span>
                  <span className="text-muted-foreground">/month</span>
                </div>
                <ul className="space-y-3 mb-6">
                  {["Up to 500 patients", "Smart documentation", "Basic analytics", "Email support"].map((item, i) => (
                    <li key={i} className="flex items-center gap-2 text-muted-foreground">
                      <CheckCircle2 className="w-5 h-5 text-primary" />
                      {item}
                    </li>
                  ))}
                </ul>
                <Button variant="outline" className="w-full" asChild>
                  <Link to="/auth">Get Started</Link>
                </Button>
              </CardContent>
            </Card>

            {/* Professional Plan */}
            <Card className="relative border-primary shadow-lg scale-105">
              <div className="absolute -top-4 left-1/2 -translate-x-1/2 px-4 py-1 bg-primary text-primary-foreground text-sm font-medium rounded-full">
                Most Popular
              </div>
              <CardContent className="p-6">
                <h3 className="text-xl font-semibold text-foreground mb-2">Professional</h3>
                <p className="text-muted-foreground mb-4">For growing practices</p>
                <div className="mb-6">
                  <span className="text-4xl font-bold text-foreground">$199</span>
                  <span className="text-muted-foreground">/month</span>
                </div>
                <ul className="space-y-3 mb-6">
                  {["Unlimited patients", "AI diagnostics", "Patient portal", "Priority support", "Advanced analytics"].map((item, i) => (
                    <li key={i} className="flex items-center gap-2 text-muted-foreground">
                      <CheckCircle2 className="w-5 h-5 text-primary" />
                      {item}
                    </li>
                  ))}
                </ul>
                <Button className="w-full bg-primary hover:bg-primary/90" asChild>
                  <Link to="/auth">Get Started</Link>
                </Button>
              </CardContent>
            </Card>

            {/* Enterprise Plan */}
            <Card className="relative">
              <CardContent className="p-6">
                <h3 className="text-xl font-semibold text-foreground mb-2">Enterprise</h3>
                <p className="text-muted-foreground mb-4">For large organizations</p>
                <div className="mb-6">
                  <span className="text-4xl font-bold text-foreground">Custom</span>
                </div>
                <ul className="space-y-3 mb-6">
                  {["Multi-location support", "Custom integrations", "Dedicated support", "SLA guarantee", "On-premise option"].map((item, i) => (
                    <li key={i} className="flex items-center gap-2 text-muted-foreground">
                      <CheckCircle2 className="w-5 h-5 text-primary" />
                      {item}
                    </li>
                  ))}
                </ul>
                <Button variant="outline" className="w-full" asChild>
                  <Link to="/auth">Contact Sales</Link>
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </section>

      {/* FAQ Section */}
      <section id="faq" className="py-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-foreground mb-4">
              Frequently Asked Questions
            </h2>
            <p className="text-xl text-muted-foreground">
              Got questions? We've got answers.
            </p>
          </div>
          <Accordion type="single" collapsible className="space-y-4">
            {faqs.map((faq, index) => (
              <AccordionItem 
                key={index} 
                value={`item-${index}`}
                className="bg-card border border-border rounded-lg px-6"
              >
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

      {/* CTA Section */}
      <section className="py-20 px-4 sm:px-6 lg:px-8 bg-primary">
        <div className="max-w-4xl mx-auto text-center">
          <h2 className="text-3xl sm:text-4xl font-bold text-primary-foreground mb-4">
            Ready to Transform Your Practice?
          </h2>
          <p className="text-xl text-primary-foreground/80 mb-8">
            Join thousands of healthcare providers who've made the switch. Start your free trial today.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <Button size="lg" variant="secondary" className="text-lg px-8 py-6" asChild>
              <Link to="/auth">
                Start Free Trial
                <ArrowRight className="w-5 h-5 ml-2" />
              </Link>
            </Button>
            <Button size="lg" variant="outline" className="text-lg px-8 py-6 bg-transparent border-primary-foreground/30 text-primary-foreground hover:bg-primary-foreground/10">
              Schedule Demo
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
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-primary to-primary/60 flex items-center justify-center">
                  <Stethoscope className="w-6 h-6 text-primary-foreground" />
                </div>
                <span className="text-xl font-bold text-foreground">docnotes.ai</span>
              </div>
              <p className="text-muted-foreground">
                The modern EHR platform designed for the way you practice medicine.
              </p>
            </div>
            <div>
              <h4 className="font-semibold text-foreground mb-4">Product</h4>
              <ul className="space-y-2 text-muted-foreground">
                <li><a href="#features" className="hover:text-foreground transition-colors">Features</a></li>
                <li><a href="#pricing" className="hover:text-foreground transition-colors">Pricing</a></li>
                <li><a href="#" className="hover:text-foreground transition-colors">Integrations</a></li>
                <li><a href="#" className="hover:text-foreground transition-colors">API</a></li>
              </ul>
            </div>
            <div>
              <h4 className="font-semibold text-foreground mb-4">Company</h4>
              <ul className="space-y-2 text-muted-foreground">
                <li><a href="#" className="hover:text-foreground transition-colors">About</a></li>
                <li><a href="#" className="hover:text-foreground transition-colors">Blog</a></li>
                <li><a href="#" className="hover:text-foreground transition-colors">Careers</a></li>
                <li><a href="#" className="hover:text-foreground transition-colors">Contact</a></li>
              </ul>
            </div>
            <div>
              <h4 className="font-semibold text-foreground mb-4">Legal</h4>
              <ul className="space-y-2 text-muted-foreground">
                <li><a href="#" className="hover:text-foreground transition-colors">Privacy Policy</a></li>
                <li><a href="#" className="hover:text-foreground transition-colors">Terms of Service</a></li>
                <li><a href="#" className="hover:text-foreground transition-colors">HIPAA Compliance</a></li>
                <li><a href="#" className="hover:text-foreground transition-colors">Security</a></li>
              </ul>
            </div>
          </div>
          <div className="pt-8 border-t border-border flex flex-col md:flex-row items-center justify-between gap-4">
            <p className="text-muted-foreground text-sm">
              © 2024 docnotes.ai. All rights reserved.
            </p>
            <div className="flex items-center gap-4">
              <a href="#" className="text-muted-foreground hover:text-foreground transition-colors">
                <Users className="w-5 h-5" />
              </a>
              <a href="#" className="text-muted-foreground hover:text-foreground transition-colors">
                <MessageSquare className="w-5 h-5" />
              </a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default Landing;
