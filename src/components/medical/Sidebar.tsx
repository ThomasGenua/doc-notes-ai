import { MessageSquare, FileText, Users, Pill, Plus, Stethoscope, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ViewType } from "@/types/medical";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";

interface SidebarProps {
  currentView: ViewType;
  onViewChange: (view: ViewType) => void;
  onNewNote: () => void;
  onNewChat: () => void;
}

export function Sidebar({ currentView, onViewChange, onNewNote, onNewChat }: SidebarProps) {
  const { user, signOut } = useAuth();

  const navItems = [
    { id: "chat" as ViewType, label: "AI Assistant", icon: MessageSquare },
    { id: "notes" as ViewType, label: "Patient Notes", icon: FileText },
    { id: "patients" as ViewType, label: "Patients", icon: Users },
    { id: "prescriptions" as ViewType, label: "Prescriptions", icon: Pill },
  ];

  const isActiveView = (itemId: ViewType) => {
    if (currentView === itemId) return true;
    if (currentView === "note-detail" && itemId === "notes") return true;
    if (currentView === "patient-detail" && itemId === "patients") return true;
    if (currentView === "prescription-form" && itemId === "prescriptions") return true;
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

      {/* Navigation */}
      <nav className="flex-1 p-4">
        <ul className="space-y-1">
          {navItems.map((item) => (
            <li key={item.id}>
              <button
                onClick={() => onViewChange(item.id)}
                className={cn(
                  "w-full flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-all duration-200",
                  isActiveView(item.id)
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                )}
              >
                <item.icon className="w-5 h-5" />
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      {/* User Footer */}
      <div className="p-4 border-t border-border">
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
