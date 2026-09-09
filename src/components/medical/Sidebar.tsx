import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useState, useEffect } from "react";
import { 
  MessageSquare, 
  FileText, 
  Users, 
  Pill, 
  Plus, 
  Stethoscope, 
  LogOut,
  LayoutDashboard,
  Calendar,
  FlaskConical,
  Calculator,
  Activity,
  Search,
  FileCode,
  AlertTriangle,
  FileSignature,
  Settings,
  Moon,
  Sun,
  CheckSquare,
  FolderOpen,
  Syringe,
  Building2,
  Mail,
  Inbox,
  Receipt,
  ClipboardList,
  TrendingUp,
  Mic,
  BarChart3,
  BookOpen,
  Video,
  Bell,
  Shield,
  DollarSign,
  Menu,
  X,
  ChevronDown,
  ChevronRight,
  Star,
  Brain,
  ListChecks,
  Monitor,
  Package,
  PenTool,
  FileSignature as ConsentIcon,
  ShieldAlert,
  ShieldCheck,
  Share2,
  Sparkles,
  MapPin,
  ClipboardCheck,
  MessagesSquare,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ViewType } from "@/types/medical";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/components/ThemeToggle";
import { LanguageToggle } from '@/components/LanguageToggle';
import { useAuth } from "@/hooks/useAuth";
import { useDemoMode } from "@/hooks/useDemoMode";
import { useTheme } from "next-themes";
import { useRoleAccess, hasViewPermission } from "@/hooks/useRoleAccess";
import { isViewEnabled } from "@/lib/viewReadiness";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { CountrySelector } from "@/components/medical/CountrySelector";
import { usePracticeJurisdiction } from "@/hooks/usePracticeJurisdiction";
import { viewAvailable } from "@/lib/jurisdiction";

interface SidebarProps {
  currentView: ViewType;
  onViewChange: (view: ViewType) => void;
  onNewNote: () => void;
  onNewChat: () => void;
}

export function Sidebar({ currentView, onViewChange, onNewNote, onNewChat }: SidebarProps) {
  const ui = useUiTranslation();
  const { user, signOut } = useAuth();
  const { isDemoMode } = useDemoMode();
  const { theme, setTheme } = useTheme();
  const { permissions, loading: rolesLoading } = useRoleAccess();
  const [mobileOpen, setMobileOpen] = useState(false);
  const isToolsView = (view: ViewType) => toolsNavItems.some(item => item.id === view);
  const [toolsExpanded, setToolsExpanded] = useState(false);

  // Filter nav items by readiness first, then by user permissions.
  //
  // Readiness comes first because it is not a question about this user: a
  // screen outside the pilot is off for everyone, and listing it only to
  // render "not part of the pilot" when clicked is a worse experience than
  // not listing it.
  //
  // Note that neither of these is an access control. Both hide a LINK;
  // Index.tsx decides what actually renders, and the server's row-level
  // policies decide what data can be read. A missing VIEW_PERMISSIONS entry
  // has always meant "allowed" here, which is why the readiness gate is
  // enforced at dispatch rather than trusted to this function.
  const canAccessView = (viewId: string) => {
    if (!isViewEnabled(viewId)) return false;
    return hasViewPermission(viewId, permissions);
  };

  useEffect(() => {
    if (isToolsView(currentView)) {
      setToolsExpanded(true);
    }
  }, [currentView]);

  const { code: jurisdictionCode } = usePracticeJurisdiction();

  const mainNavItems = [
    { id: "dashboard" as ViewType, label: "Dashboard", icon: LayoutDashboard },
    { id: "worklist" as ViewType, label: "Smart Inbox", icon: Inbox },
    { id: "notifications" as ViewType, label: "Notifications", icon: Bell },
    { id: "chat" as ViewType, label: "AI Assistant", icon: MessageSquare },
    { id: "evidence" as ViewType, label: "Evidence", icon: BookOpen },
    { id: "appointments" as ViewType, label: "Appointments", icon: Calendar },
    { id: "daily-schedule" as ViewType, label: "Daily Schedule", icon: ClipboardList },
    { id: "telehealth" as ViewType, label: "Telehealth", icon: Video },
    { id: "appointment-calendar" as ViewType, label: "Calendar", icon: Calendar },
    { id: "tasks" as ViewType, label: "Tasks", icon: CheckSquare },
    // Main nav, not the Tools drawer: this is the screen the pilot is built
    // on, and it was reachable only through a collapsed drawer — the one
    // screen being sold took the most clicks to find. (The drawer entry is
    // gone; ids are unique across both lists.)
    { id: "voice-notes" as ViewType, label: "Voice Notes", icon: Mic },
    { id: "notes" as ViewType, label: "Patient Notes", icon: FileText },
    { id: "day-closeout" as ViewType, label: "End of Day", icon: ListChecks },
    { id: "patients" as ViewType, label: "Patients", icon: Users },
    { id: "care-gaps" as ViewType, label: "Care Gaps", icon: AlertTriangle },
    { id: "prescriptions" as ViewType, label: "Prescriptions", icon: Pill },
    { id: "medication-favorites" as ViewType, label: "Rx Favorites", icon: Pill },
    { id: "labs" as ViewType, label: "Lab Results", icon: FlaskConical },
    { id: "lab-orders" as ViewType, label: "Lab Orders", icon: FlaskConical },
    { id: "vitals" as ViewType, label: "Vitals", icon: Activity },
    { id: "growth-charts" as ViewType, label: "Growth Charts", icon: TrendingUp },
    { id: "immunizations" as ViewType, label: "Immunizations", icon: Syringe },
    { id: "documents" as ViewType, label: "Documents", icon: FolderOpen },
    // Hidden by the readiness gate in the pilot build, like everything else
    // here that is not marked pilot; this is only a link.
    { id: "form-drafting" as ViewType, label: "Form Drafting", icon: FileText },
  ];

  const toolsNavItems = [
    { id: "provider-messages" as ViewType, label: "Team Messages", icon: MessageSquare },
    { id: "patient-feedback" as ViewType, label: "Patient Feedback", icon: Star },
    { id: "consent-forms" as ViewType, label: "Consent Forms", icon: ConsentIcon },
    { id: "billing-dashboard" as ViewType, label: "Billing", icon: DollarSign },
    { id: "batch-eligibility" as ViewType, label: "Batch Eligibility", icon: Shield },
    { id: "claims-management" as ViewType, label: "Claims", icon: DollarSign },
    { id: "denial-analytics" as ViewType, label: "Denial Analytics", icon: TrendingUp },
    { id: "ar-aging" as ViewType, label: "A/R Aging", icon: DollarSign },
    { id: "patient-statements" as ViewType, label: "Statements", icon: FileText },
    { id: "era-import" as ViewType, label: "ERA Import", icon: Receipt },
    { id: "payment-posting" as ViewType, label: "Payments", icon: DollarSign },
    { id: "edi-export" as ViewType, label: "EDI Export", icon: FileText },
    { id: "payer-management" as ViewType, label: "Payers", icon: Building2 },
    { id: "fee-schedules" as ViewType, label: "Fee Schedules", icon: DollarSign },
    { id: "ohip-claims" as ViewType, label: "OHIP Claims", icon: DollarSign },
    { id: "eligibility-check" as ViewType, label: "Eligibility", icon: Search },
    { id: "superbills" as ViewType, label: "Superbills", icon: Receipt },
    { id: "claims" as ViewType, label: "Claims Tracking", icon: DollarSign },
    { id: "staff-schedule" as ViewType, label: "Staff Schedule", icon: Calendar },
    { id: "compliance-tracker" as ViewType, label: "Compliance", icon: Shield },
    { id: "reminder-settings" as ViewType, label: "Reminders", icon: Bell },
    { id: "appointment-reminders" as ViewType, label: "Reminder Queue", icon: Bell },
    { id: "role-management" as ViewType, label: "Role Management", icon: Shield },
    { id: "risk-stratification" as ViewType, label: "Risk Scores", icon: TrendingUp },
    { id: "quality-measures" as ViewType, label: "Quality Measures", icon: BarChart3 },
    { id: "disease-registry" as ViewType, label: "Disease Registry", icon: Activity },
    { id: "prior-auth" as ViewType, label: "Prior Auth", icon: FileText },
    { id: "med-reconciliation" as ViewType, label: "Med Reconciliation", icon: Pill },
    { id: "patient-education" as ViewType, label: "Patient Education", icon: BookOpen },
    { id: "portal-messages" as ViewType, label: "Patient Messages", icon: Mail },
    { id: "message-templates" as ViewType, label: "Message Templates", icon: Mail },
    { id: "reports" as ViewType, label: "Reports", icon: BarChart3 },
    { id: "practice" as ViewType, label: "Practice", icon: Building2 },
    { id: "analytics" as ViewType, label: "Analytics", icon: Calculator },
    { id: "data-export" as ViewType, label: "Data Export", icon: FolderOpen },
    { id: "calculators" as ViewType, label: "Calculators", icon: Calculator },
    { id: "code-lookup" as ViewType, label: "ICD-10 / CPT", icon: FileCode },
    { id: "drug-interactions" as ViewType, label: "Drug Checker", icon: AlertTriangle },
    { id: "referral-letter" as ViewType, label: "Referral Letters", icon: FileSignature },
    { id: "templates" as ViewType, label: "Note Templates", icon: FileText },
    { id: "waitlist" as ViewType, label: "Waitlist", icon: Calendar },
    { id: "check-in-kiosk" as ViewType, label: "Check-In Kiosk", icon: Monitor },
    { id: "provider-productivity" as ViewType, label: "Productivity", icon: BarChart3 },
    { id: "inventory" as ViewType, label: "Inventory", icon: Package },
    { id: "form-builder" as ViewType, label: "Form Builder", icon: PenTool },
    { id: "clinical-decision-support" as ViewType, label: "CDS Alerts", icon: ShieldAlert },
    { id: "order-sets" as ViewType, label: "Order Sets", icon: ClipboardList },
    { id: "fhir-export" as ViewType, label: "FHIR Export", icon: Share2 },
    { id: "referral-tracking" as ViewType, label: "Referral Tracking", icon: FileSignature },
    { id: "claim-scrubber" as ViewType, label: "Claim Scrubber", icon: Shield },
    { id: "denial-workqueue" as ViewType, label: "Denial Workqueue", icon: AlertTriangle },
    { id: "care-plans" as ViewType, label: "Care Plans", icon: Activity },
    { id: "mips-dashboard" as ViewType, label: "MIPS Dashboard", icon: BarChart3 },
    { id: "incident-reports" as ViewType, label: "Incident Reports", icon: AlertTriangle },
    { id: "payment-plans" as ViewType, label: "Payment Plans", icon: DollarSign },
    { id: "recall-management" as ViewType, label: "Recall System", icon: Bell },
    { id: "audit-analytics" as ViewType, label: "Audit Analytics", icon: BarChart3 },
    { id: "ai-observability" as ViewType, label: "AI Observability", icon: Sparkles },
    { id: "compliance-review" as ViewType, label: "Review Queue", icon: ShieldCheck },
    { id: "medication-timeline" as ViewType, label: "Med Timeline", icon: Pill },
    { id: "disease-flowsheets" as ViewType, label: "Disease Flowsheets", icon: Activity },
    { id: "auto-avs" as ViewType, label: "Auto AVS", icon: FileText },
    { id: "pdf-templates" as ViewType, label: "PDF Templates", icon: BookOpen },
    { id: "population-health" as ViewType, label: "Population Health", icon: Users },
    { id: "demographics-analytics" as ViewType, label: "Demographics", icon: BarChart3 },
    { id: "credentialing" as ViewType, label: "Credentialing", icon: Shield },
    { id: "multi-location" as ViewType, label: "Locations", icon: Building2 },
    { id: "batch-print" as ViewType, label: "Batch Print", icon: FileText },
    { id: "hl7-lab-interface" as ViewType, label: "HL7 Lab Feed", icon: FlaskConical },
    { id: "ccda-import" as ViewType, label: "CCD Import", icon: Share2 },
    { id: "fhir-subscriptions" as ViewType, label: "FHIR Subscriptions", icon: Share2 },
    { id: "client-observability" as ViewType, label: "Client Observability", icon: Activity },
    { id: "letter-templates" as ViewType, label: "Letter Templates", icon: Mail },
    { id: "ocr-chart-import" as ViewType, label: "OCR Chart Import", icon: FileText },
    { id: "video-visit-room" as ViewType, label: "Video Visit Room", icon: Video },
    { id: "proms" as ViewType, label: "PROMs", icon: ClipboardList },
    { id: "no-show-risk" as ViewType, label: "No-Show Risk", icon: TrendingUp },
    { id: "clinical-trials" as ViewType, label: "Trial Matching", icon: FlaskConical },
    { id: "care-gap-outreach" as ViewType, label: "Care Gap Outreach", icon: Users },
    { id: "education-assignments" as ViewType, label: "Education Assignments", icon: BookOpen },
    { id: "vaccine-lots" as ViewType, label: "Vaccine Lots", icon: Syringe },
    { id: "direct-messaging" as ViewType, label: "Direct Messaging", icon: Inbox },
    { id: "device-integrations" as ViewType, label: "Devices & Wearables", icon: Activity },
    { id: "pharmacogenomics" as ViewType, label: "Pharmacogenomics", icon: Brain },
    { id: "behavioral-health" as ViewType, label: "Behavioral Health", icon: Brain },
    { id: "bhm-caseload" as ViewType, label: "BH Care Manager Workqueue", icon: Users },
    { id: "psych-consults" as ViewType, label: "Psychiatric Consults", icon: Brain },
    { id: "rpm-dashboard" as ViewType, label: "RPM Dashboard", icon: Activity },
    { id: "annual-exam" as ViewType, label: "Annual Exams", icon: ClipboardCheck },
    { id: "econsults" as ViewType, label: "E-Consults", icon: MessagesSquare },
    { id: "group-visits" as ViewType, label: "Group Visits", icon: Users },
    { id: "revenue-dashboard" as ViewType, label: "Revenue Dashboard", icon: DollarSign },
    { id: "patient-kiosk" as ViewType, label: "Patient Kiosk", icon: Monitor },
    { id: "sdoh-screenings" as ViewType, label: "SDOH Screenings", icon: ClipboardList },
    { id: "sdoh-resources" as ViewType, label: "Community Resources", icon: MapPin },
    // "SDOH Referrals" removed. It was the only one of these 117 entries with
    // no branch in Index.tsx, so clicking it emptied the main pane with no
    // error and no way to tell that anything had gone wrong. No such view was
    // ever written; screenings and community resources below are the two that
    // exist.
    { id: "security-settings" as ViewType, label: "Security", icon: Shield },
    { id: "audit-log" as ViewType, label: "Audit Log", icon: FileText },
    { id: "break-glass" as ViewType, label: "Break-Glass Log", icon: Shield },
  ];

  // Two independent filters. Roles decide what this person may reach;
  // jurisdiction decides what exists for this practice at all — a Canadian
  // clinic has no EDI 837, no MIPS and no CPT superbills regardless of who is
  // signed in, and showing them invites someone to submit a claim into a
  // revenue cycle that has no relationship with them. See src/lib/jurisdiction.ts.
  const available = (id: ViewType) => canAccessView(id) && viewAvailable(jurisdictionCode, id);

  const filteredMainNavItems = mainNavItems.filter(item => available(item.id));
  const filteredToolsNavItems = toolsNavItems.filter(item => available(item.id));

  const isActiveView = (itemId: ViewType) => {
    if (currentView === itemId) return true;
    if (currentView === "note-detail" && itemId === "notes") return true;
    if (currentView === "patient-detail" && itemId === "patients") return true;
    if (currentView === "prescription-form" && itemId === "prescriptions") return true;
    if (currentView === "appointment-form" && itemId === "appointments") return true;
    if (currentView === "lab-form" && itemId === "labs") return true;
    if (currentView === "vitals-form" && itemId === "vitals") return true;
    if (currentView === "task-form" && itemId === "tasks") return true;
    if (currentView === "immunization-form" && itemId === "immunizations") return true;
    return false;
  };

  const handleNavClick = (view: ViewType) => {
    onViewChange(view);
    setMobileOpen(false);
  };

  const SidebarContent = () => (
    <>
      {/* Logo */}
      <div className="p-4 md:p-6 border-b border-border">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center shadow-glow">
            <Stethoscope className="w-5 h-5 text-primary-foreground" />
          </div>
          <div>
            <h1 className="font-semibold text-foreground">GPTDoc</h1>
            <p className="text-xs text-muted-foreground">Clinical AI</p>
          </div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="p-3 md:p-4 space-y-2">
        <Button variant="medical" className="w-full min-h-11 justify-start" onClick={() => { onNewChat(); setMobileOpen(false); }}>
          <Plus className="w-4 h-4" />{ui("New Consultation")}</Button>
        <Button variant="outline" className="w-full min-h-11 justify-start" onClick={() => { onNewNote(); setMobileOpen(false); }}>
          <Plus className="w-4 h-4" />{ui("New Note")}</Button>
      </div>

      {/* Main Navigation */}
      <ScrollArea className="flex-1 p-3 md:p-4">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2 px-4">{ui("Main")}</p>
        <ul className="space-y-1 mb-4">
          {filteredMainNavItems.map((item) => (
            <li key={item.id}>
              <button
                onClick={() => handleNavClick(item.id)}
                className={cn(
                  "w-full flex items-center gap-3 px-4 min-h-11 py-2.5 rounded-lg text-sm font-medium transition-all duration-200",
                  isActiveView(item.id)
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                )}
              >
                <item.icon className="w-4 h-4 flex-shrink-0" />
                <span className="truncate">{ui(item.label)}</span>
              </button>
            </li>
          ))}
        </ul>

        <Collapsible open={toolsExpanded} onOpenChange={setToolsExpanded}>
          <CollapsibleTrigger className="flex items-center justify-between w-full px-4 py-2 text-xs font-medium text-muted-foreground uppercase tracking-wider hover:text-foreground transition-colors">
            <span>{ui("Tools")}</span>
            {toolsExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className="space-y-1 mt-2">
              {filteredToolsNavItems.map((item) => (
                <li key={item.id}>
                  <button
                    onClick={() => handleNavClick(item.id)}
                    className={cn(
                      "w-full flex items-center gap-3 px-4 min-h-11 py-2.5 rounded-lg text-sm font-medium transition-all duration-200",
                      isActiveView(item.id)
                        ? "bg-accent text-accent-foreground"
                        : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                    )}
                  >
                    <item.icon className="w-4 h-4 flex-shrink-0" />
                    <span className="truncate">{ui(item.label)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      </ScrollArea>

      {/* User Footer */}
      <div className="p-3 md:p-4 border-t border-border space-y-3">
        {/* Theme Toggle & Settings */}
        <div className="flex items-center gap-2 flex-wrap">
          <Button 
            variant="ghost" 
            size="icon" 
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={ui("Toggle theme")}
            className="flex-shrink-0 touch-target"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </Button>
          <Button 
            variant="ghost" 
            size="sm"
            onClick={() => handleNavClick('settings')}
            className={cn(
              "flex-1 min-h-11 justify-start gap-2",
              currentView === 'settings' && "bg-accent"
            )}
          >
            <Settings className="w-4 h-4" />{ui("Settings")}</Button>
          {canAccessView('security-settings') && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => handleNavClick('security-settings')}
              className={cn(
                "flex-1 min-h-11 justify-start gap-2",
                currentView === 'security-settings' && "bg-accent"
              )}
            >
              <Shield className="w-4 h-4" />{ui("Security")}</Button>
          )}
        </div>

        {/* Country Selector */}
        <CountrySelector />
        <LanguageToggle showNotice />

        {/* User Info */}
        <div className="flex items-center gap-3 px-2">
          <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
            <span className="text-sm font-medium text-primary">
              {user?.email?.charAt(0).toUpperCase() || "D"}
            </span>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground truncate">
              {user?.user_metadata?.full_name || user?.email?.split("@")[0] || "Doctor"}
            </p>
            <p className="text-xs text-muted-foreground truncate">{user?.email}</p>
          </div>
          <ThemeToggle className="flex-shrink-0" />
          {/* Icon-only, so it needs a name: without one a screen reader
              announces "button" and there is nothing for a test to select. */}
          <Button
            variant="ghost"
            size="icon"
            onClick={signOut}
            aria-label={ui("Sign out")}
            className="flex-shrink-0 touch-target"
          >
            <LogOut className="w-4 h-4" />
          </Button>
        </div>
      </div>
    </>
  );

  return (
    <>
      {/* Mobile Header. In document flow, not fixed: a second fixed bar
          stacked with the demo banner and the iOS safe area, and the main
          pane's pt-14 never quite matched. */}
      <div
        className={cn(
          "md:hidden shrink-0 bg-card border-b border-border px-3 pb-2 flex items-center justify-between",
          isDemoMode ? "pt-2" : "pt-safe",
        )}
      >
        <div className="flex items-center gap-2">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={ui("Open menu")} className="touch-target">
                <Menu className="w-5 h-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-[280px] p-0">
              <SheetTitle className="sr-only">{ui("Clinic menu")}</SheetTitle>
              <SheetDescription className="sr-only">{ui("Dashboard, notes, patients, settings, and the rest of the clinic.")}</SheetDescription>
              <div className="flex flex-col h-full">
                <SidebarContent />
              </div>
            </SheetContent>
          </Sheet>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center">
              <Stethoscope className="w-4 h-4 text-primary-foreground" />
            </div>
            <span className="font-semibold text-foreground">GPTDoc</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button 
            variant="ghost" 
            size="icon"
            aria-label="Toggle theme"
            className="touch-target"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </Button>
        </div>
      </div>

      {/* Desktop Sidebar */}
      <aside className="hidden md:flex w-64 bg-card border-r border-border flex-col">
        <SidebarContent />
      </aside>
    </>
  );
}
