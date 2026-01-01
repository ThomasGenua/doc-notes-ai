import { MessageSquare, FileText, Stethoscope, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { ViewType } from "@/types/medical";
import { Button } from "@/components/ui/button";

interface SidebarProps {
  currentView: ViewType;
  onViewChange: (view: ViewType) => void;
  onNewNote: () => void;
  onNewChat: () => void;
}

export function Sidebar({ currentView, onViewChange, onNewNote, onNewChat }: SidebarProps) {
  const navItems = [
    { id: 'chat' as ViewType, label: 'AI Assistant', icon: MessageSquare },
    { id: 'notes' as ViewType, label: 'Patient Notes', icon: FileText },
  ];

  return (
    <aside className="w-64 h-screen bg-sidebar border-r border-sidebar-border flex flex-col">
      {/* Logo */}
      <div className="p-6 border-b border-sidebar-border">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center shadow-glow">
            <Stethoscope className="w-5 h-5 text-primary-foreground" />
          </div>
          <div>
            <h1 className="font-semibold text-sidebar-foreground">MedAssist</h1>
            <p className="text-xs text-muted-foreground">Clinical AI</p>
          </div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="p-4 space-y-2">
        <Button
          variant="medical"
          className="w-full justify-start"
          onClick={onNewChat}
        >
          <Plus className="w-4 h-4" />
          New Consultation
        </Button>
        <Button
          variant="outline"
          className="w-full justify-start"
          onClick={onNewNote}
        >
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
                  currentView === item.id || (currentView === 'note-detail' && item.id === 'notes')
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground hover:bg-sidebar-accent/50"
                )}
              >
                <item.icon className="w-5 h-5" />
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      {/* Footer */}
      <div className="p-4 border-t border-sidebar-border">
        <div className="flex items-center gap-3 px-2">
          <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center">
            <span className="text-sm font-medium text-primary">DR</span>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-sidebar-foreground truncate">Dr. Rodriguez</p>
            <p className="text-xs text-muted-foreground">Internal Medicine</p>
          </div>
        </div>
      </div>
    </aside>
  );
}
