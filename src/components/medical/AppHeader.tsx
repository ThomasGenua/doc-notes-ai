import { FilePlus2, LogOut, Menu, MessageSquarePlus, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useAuth } from "@/hooks/useAuth";

interface AppHeaderProps {
  onOpenNavigation: () => void;
  onNewConsultation: () => void;
  onNewNote: () => void;
}

export function AppHeader({ onOpenNavigation, onNewConsultation, onNewNote }: AppHeaderProps) {
  const { user, signOut } = useAuth();
  const fullName = user?.user_metadata?.full_name || user?.email?.split("@")[0] || "Doctor";
  const initial = fullName.charAt(0).toUpperCase();

  return (
    <header className="z-20 flex min-h-[68px] shrink-0 items-center gap-2 border-b border-border bg-card/95 px-3 backdrop-blur md:px-5">
      <Button
        variant="ghost"
        size="icon"
        className="touch-target shrink-0 md:hidden"
        onClick={onOpenNavigation}
        aria-label="Open menu"
      >
        <Menu className="h-5 w-5" />
      </Button>

      <div className="flex min-w-0 items-center gap-2">
        <Button variant="medical" className="min-h-11 gap-2 px-3 sm:px-4" onClick={onNewConsultation}>
          <MessageSquarePlus className="h-4 w-4 shrink-0" />
          <span className="hidden sm:inline">Start Consultation</span>
          <span className="sm:hidden">Consult</span>
        </Button>
        <Button variant="outline" className="min-h-11 gap-2 px-3 sm:px-4" onClick={onNewNote}>
          <FilePlus2 className="h-4 w-4 shrink-0" />
          <span className="hidden sm:inline">New Note</span>
          <span className="sm:hidden">Note</span>
        </Button>
      </div>

      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        <ThemeToggle className="touch-target shrink-0" />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className="h-11 min-w-11 gap-2 rounded-full px-1.5 sm:rounded-lg sm:pr-3"
              aria-label={`Open profile menu for ${fullName}`}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                {initial}
              </span>
              <span className="hidden max-w-36 truncate text-sm font-medium lg:inline">{fullName}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuLabel className="font-normal">
              <div className="flex items-center gap-3 py-1">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <UserRound className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">{fullName}</p>
                  <p className="truncate text-xs text-muted-foreground">{user?.email}</p>
                </div>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void signOut()} className="gap-2 text-destructive focus:text-destructive">
              <LogOut className="h-4 w-4" />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
