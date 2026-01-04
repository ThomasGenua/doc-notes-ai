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
  DollarSign
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ViewType } from "@/types/medical";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "next-themes";

interface SidebarProps {
  currentView: ViewType;
  onViewChange: (view: ViewType) => void;
  onNewNote: () => void;
  onNewChat: () => void;
}

export function Sidebar({ currentView, onViewChange, onNewNote, onNewChat }: SidebarProps) {
  const { user, signOut } = useAuth();
  const { theme, setTheme } = useTheme();

  const mainNavItems = [
    { id: "dashboard" as ViewType, label: "Dashboard", icon: LayoutDashboard },
    { id: "worklist" as ViewType, label: "Smart Inbox", icon: Inbox },
    { id: "notifications" as ViewType, label: "Notifications", icon: Bell },
    { id: "chat" as ViewType, label: "AI Assistant", icon: MessageSquare },
    { id: "appointments" as ViewType, label: "Appointments", icon: Calendar },
    { id: "daily-schedule" as ViewType, label: "Daily Schedule", icon: ClipboardList },
    { id: "telehealth" as ViewType, label: "Telehealth", icon: Video },
    { id: "appointment-calendar" as ViewType, label: "Calendar", icon: Calendar },
    { id: "tasks" as ViewType, label: "Tasks", icon: CheckSquare },
    { id: "notes" as ViewType, label: "Patient Notes", icon: FileText },
    { id: "patients" as ViewType, label: "Patients", icon: Users },
    { id: "care-gaps" as ViewType, label: "Care Gaps", icon: AlertTriangle },
    { id: "prescriptions" as ViewType, label: "Prescriptions", icon: Pill },
    { id: "medication-favorites" as ViewType, label: "Rx Favorites", icon: Pill },
    { id: "labs" as ViewType, label: "Lab Results", icon: FlaskConical },
    { id: "lab-orders" as ViewType, label: "Lab Orders", icon: FlaskConical },
    { id: "vitals" as ViewType, label: "Vitals", icon: Activity },
    { id: "immunizations" as ViewType, label: "Immunizations", icon: Syringe },
    { id: "documents" as ViewType, label: "Documents", icon: FolderOpen },
  ];

  const toolsNavItems = [
    { id: "risk-stratification" as ViewType, label: "Risk Scores", icon: TrendingUp },
    { id: "quality-measures" as ViewType, label: "Quality Measures", icon: BarChart3 },
    { id: "disease-registry" as ViewType, label: "Disease Registry", icon: Activity },
    { id: "prior-auth" as ViewType, label: "Prior Auth", icon: FileText },
    { id: "med-reconciliation" as ViewType, label: "Med Reconciliation", icon: Pill },
    { id: "voice-notes" as ViewType, label: "Voice Notes", icon: Mic },
    { id: "patient-education" as ViewType, label: "Patient Education", icon: BookOpen },
    { id: "portal-messages" as ViewType, label: "Patient Messages", icon: Mail },
    { id: "message-templates" as ViewType, label: "Message Templates", icon: Mail },
    { id: "superbills" as ViewType, label: "Superbills", icon: Receipt },
    { id: "claims" as ViewType, label: "Claims Tracking", icon: DollarSign },
    { id: "reports" as ViewType, label: "Reports", icon: BarChart3 },
    { id: "practice" as ViewType, label: "Practice", icon: Building2 },
    { id: "analytics" as ViewType, label: "Analytics", icon: Calculator },
    { id: "calculators" as ViewType, label: "Calculators", icon: Calculator },
    { id: "code-lookup" as ViewType, label: "ICD-10 / CPT", icon: FileCode },
    { id: "drug-interactions" as ViewType, label: "Drug Checker", icon: AlertTriangle },
    { id: "referral-letter" as ViewType, label: "Referral Letters", icon: FileSignature },
    { id: "templates" as ViewType, label: "Note Templates", icon: FileText },
    { id: "waitlist" as ViewType, label: "Waitlist", icon: Calendar },
    { id: "security-settings" as ViewType, label: "Security", icon: Shield },
    { id: "audit-log" as ViewType, label: "Audit Log", icon: FileText },
  ];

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

  return (
    <aside className="w-64 bg-card border-r border-border flex flex-col">
      {/* Logo */}
      <div className="p-6 border-b border-border">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center shadow-glow">
            <Stethoscope className="w-5 h-5 text-primary-foreground" />
          </div>
          <div>
            <h1 className="font-semibold text-foreground">MedAssist</h1>
            <p className="text-xs text-muted-foreground">Clinical AI</p>
          </div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="p-4 space-y-2">
        <Button variant="medical" className="w-full justify-start" onClick={onNewChat}>
          <Plus className="w-4 h-4" />
          New Consultation
        </Button>
        <Button variant="outline" className="w-full justify-start" onClick={onNewNote}>
          <Plus className="w-4 h-4" />
          New Note
        </Button>
      </div>

      {/* Main Navigation */}
      <nav className="flex-1 p-4 overflow-y-auto">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2 px-4">Main</p>
        <ul className="space-y-1 mb-4">
          {mainNavItems.map((item) => (
            <li key={item.id}>
              <button
                onClick={() => onViewChange(item.id)}
                className={cn(
                  "w-full flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-all duration-200",
                  isActiveView(item.id)
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                )}
              >
                <item.icon className="w-4 h-4" />
                {item.label}
              </button>
            </li>
          ))}
        </ul>

        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2 px-4">Tools</p>
        <ul className="space-y-1">
          {toolsNavItems.map((item) => (
            <li key={item.id}>
              <button
                onClick={() => onViewChange(item.id)}
                className={cn(
                  "w-full flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-all duration-200",
                  isActiveView(item.id)
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                )}
              >
                <item.icon className="w-4 h-4" />
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      {/* User Footer */}
      <div className="p-4 border-t border-border space-y-3">
        {/* Theme Toggle & Settings */}
        <div className="flex items-center gap-2">
          <Button 
            variant="ghost" 
            size="icon" 
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            className="flex-shrink-0"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </Button>
          <Button 
            variant="ghost" 
            size="sm"
            onClick={() => onViewChange('settings')}
            className={cn(
              "flex-1 justify-start gap-2",
              currentView === 'settings' && "bg-accent"
            )}
          >
            <Settings className="w-4 h-4" />
            Settings
          </Button>
        </div>

        {/* User Info */}
        <div className="flex items-center gap-3 px-2">
          <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center">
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
          <Button variant="ghost" size="icon" onClick={signOut} className="flex-shrink-0">
            <LogOut className="w-4 h-4" />
          </Button>
        </div>
      </div>
    </aside>
  );
}
