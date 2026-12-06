import { useAccountCapabilities } from '@/lib/accountCapabilities';
import { useEffect, useState } from "react";
import { Bell, FilePlus2, LogOut, Menu, MessageSquarePlus, Search, UserRound } from "lucide-react";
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
import { api } from "@/lib/api/client";
import { Badge } from "@/components/ui/badge";
import type { ViewType } from "@/types/medical";

interface HeaderNotification {
  id: string;
  title: string;
  message: string;
  createdAt: Date;
}

interface AppHeaderProps {
  onOpenNavigation: () => void;
  onNewConsultation: () => void;
  onNewNote: () => void;
  onOpenSearch?: () => void;
  onNavigate?: (view: ViewType) => void;
}

export function AppHeader({
  onOpenNavigation,
  onNewConsultation,
  onNewNote,
  onOpenSearch,
  onNavigate,
}: AppHeaderProps) {
  const { scribe, clinicalDecision } = useAccountCapabilities();
  const { user, signOut } = useAuth();
  const fullName = user?.user_metadata?.full_name || user?.email?.split("@")[0] || "Account";
  const initial = fullName.charAt(0).toUpperCase();
  const [recentNotifications, setRecentNotifications] = useState<HeaderNotification[]>([]);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifError, setNotifError] = useState(false);

  useEffect(() => {
    if (!user?.id || !clinicalDecision) return;
    let cancelled = false;
    void (async () => {
      setNotifLoading(true);
      setNotifError(false);
      try {
        const { data, error } = await api
          .from("clinical_alerts")
          .select("id, title, description, created_at, is_dismissed")
          .eq("physician_id", user.id)
          .eq("is_dismissed", false)
          .order("created_at", { ascending: false })
          .limit(3);
        if (cancelled) return;
        if (error) { setNotifError(true); return; }
        setRecentNotifications(
          (data ?? []).map((a) => ({
            id: a.id,
            title: a.title || "GPTDoc update",
            message: a.description || "",
            createdAt: new Date(a.created_at),
          })),
        );
      } catch {
        if (!cancelled) setNotifError(true);
      } finally {
        if (!cancelled) setNotifLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, clinicalDecision]);

  return (
    <header className="clinic-header z-20 flex min-h-[64px] shrink-0 items-center gap-0.5 border-b bg-card px-1 sm:gap-2 sm:px-2 md:px-5">
      <Button
        variant="ghost"
        size="icon"
        className="touch-target shrink-0 md:hidden"
        onClick={onOpenNavigation}
        aria-label="Open menu"
      >
        <Menu className="h-5 w-5" />
      </Button>

      <div className="clinic-header-actions flex shrink-0 items-center gap-1 sm:gap-2">
        {scribe && <Button variant="medical" aria-label="Start Consultation" className="min-h-11 gap-1.5 px-2 sm:gap-2 lg:px-4" onClick={onNewConsultation}>
          <MessageSquarePlus className="h-4 w-4 shrink-0" />
          <span className="clinic-action-full">Start Consultation</span>
          <span className="clinic-action-short">Consult</span>
        </Button>}
        <Button variant="outline" aria-label="New Note" className="min-h-11 gap-1.5 px-2 sm:gap-2 lg:px-4" onClick={onNewNote}>
          <FilePlus2 className="h-4 w-4 shrink-0" />
          <span className="clinic-action-full">New Note</span>
          <span className="clinic-action-short">Note</span>
        </Button>
      </div>

      <div className="ml-4 hidden min-w-0 flex-1 lg:block">
        <Button
          type="button"
          variant="outline"
          className="h-11 w-full max-w-md justify-start gap-2 border-border bg-muted/50 text-muted-foreground"
          onClick={() => onOpenSearch?.()}
          aria-label={scribe ? "Search consultations, notes, and schedule" : "Search notes and schedule"}
        >
          <Search className="h-4 w-4 shrink-0" />
          <span className="truncate">{scribe ? "Search consultations, notes, schedule…" : "Search notes and schedule…"}</span>
          <kbd className="ml-auto hidden rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline">
            Ctrl+K
          </kbd>
        </Button>
      </div>

      <div className="ml-auto flex items-center gap-0.5 sm:gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="touch-target shrink-0 lg:hidden"
          onClick={() => onOpenSearch?.()}
          aria-label="Open search"
        >
          <Search className="h-5 w-5" />
        </Button>

        {clinicalDecision && <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="touch-target relative shrink-0"
              aria-label="Notifications"
            >
              <Bell className="h-5 w-5" />
              {recentNotifications.length > 0 ? (
                <Badge className="absolute -right-0.5 -top-0.5 h-4 min-w-4 justify-center rounded-full px-1 text-[10px]">
                  {recentNotifications.length}
                </Badge>
              ) : null}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-80">
            <DropdownMenuLabel>Notifications</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {notifLoading ? (
              <div className="px-2 py-6 text-center text-sm text-muted-foreground">Loading…</div>
            ) : notifError ? (
              <p role="alert" className="px-2 py-6 text-sm text-destructive">Notifications could not be loaded. Open View all to retry.</p>
            ) : recentNotifications.length === 0 ? (
              <div className="px-2 py-6 text-center text-sm text-muted-foreground">You&apos;re all caught up</div>
            ) : (
              recentNotifications.map((item) => (
                <DropdownMenuItem
                  key={item.id}
                  className="flex cursor-default flex-col items-start gap-0.5 py-2"
                  onSelect={(e) => e.preventDefault()}
                >
                  <span className="text-sm font-medium">{item.title}</span>
                  {item.message ? (
                    <span className="line-clamp-2 text-xs text-muted-foreground">{item.message}</span>
                  ) : null}
                  <span className="text-[10px] text-muted-foreground">{item.createdAt.toLocaleString()}</span>
                </DropdownMenuItem>
              ))
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="justify-center font-medium text-primary"
              onSelect={() => onNavigate?.("notifications")}
            >
              View all
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>}

        <ThemeToggle className="touch-target shrink-0" />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className="h-11 min-w-11 gap-2 rounded-full px-1.5 sm:pr-3"
              aria-label={`Open profile menu for ${fullName}`}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-wash text-sm font-bold text-violet-ink">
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
