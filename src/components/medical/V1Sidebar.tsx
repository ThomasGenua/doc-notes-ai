import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, MoreHorizontal } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { hasViewPermission } from "@/hooks/useRoleAccess";
import { viewAvailable, type JurisdictionCode } from "@/lib/jurisdiction";
import { isViewEnabled } from "@/lib/viewReadiness";
import type { ViewType } from "@/types/medical";
import logoUrl from "@/assets/gptdoc-logo.png";
import {
  isV1NavigationItemActive,
  V1_ACCOUNT_NAVIGATION,
  V1_CONTEXTUAL_TOOLS,
  V1_PRIMARY_NAVIGATION,
  type V1NavigationItem,
} from "./v1Navigation";

interface V1SidebarProps {
  currentView: ViewType;
  onViewChange: (view: ViewType) => void;
  mobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
  permissions: readonly string[];
  permissionsLoading: boolean;
  jurisdictionCode: JurisdictionCode;
}

export function V1Sidebar({
  currentView,
  onViewChange,
  mobileOpen,
  onMobileOpenChange,
  permissions,
  permissionsLoading,
  jurisdictionCode,
}: V1SidebarProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  const available = (item: V1NavigationItem) =>
    isViewEnabled(item.id) && hasViewPermission(item.id, permissions) && viewAvailable(jurisdictionCode, item.id);

  const primaryItems = V1_PRIMARY_NAVIGATION.filter(available);
  const moreItems = V1_CONTEXTUAL_TOOLS.filter(available);
  const accountItems = V1_ACCOUNT_NAVIGATION.filter(available);
  const currentViewIsMore = moreItems.some((item) => item.id === currentView);

  useEffect(() => {
    if (currentViewIsMore) setMoreOpen(true);
  }, [currentViewIsMore]);

  const navigate = (view: ViewType) => {
    onViewChange(view);
    onMobileOpenChange(false);
  };

  const NavigationItem = ({ item }: { item: V1NavigationItem }) => {
    const active = isV1NavigationItemActive(item.id, currentView);
    return (
      <button
        type="button"
        onClick={() => navigate(item.id)}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors md:short:min-h-9 md:short:py-1.5",
          active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        )}
      >
        <item.icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
        <span>{item.label}</span>
      </button>
    );
  };

  const SidebarContent = () => (
    <>
      <div className="border-b border-border px-5 py-5 md:short:py-3">
        <button
          type="button"
          onClick={() => navigate("dashboard")}
          className="flex items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          aria-label="Go to Today"
        >
          <div>
            <img src={logoUrl} alt="GPTDoc" className="h-9 w-auto max-w-[150px] object-contain" />
            <div className="mt-1 text-xs text-muted-foreground md:short:hidden">Clinical documentation</div>
          </div>
        </button>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <nav aria-label="Primary" className="space-y-5 p-4 md:short:space-y-3 md:short:p-3">
          {permissionsLoading ? (
            <div className="space-y-2" aria-label="Loading navigation">
              {[0, 1, 2, 3, 4, 5].map((item) => <div key={item} className="h-11 animate-pulse rounded-lg bg-muted" />)}
            </div>
          ) : (
            <>
              <ul className="space-y-1">
                {primaryItems.map((item) => <li key={item.id}><NavigationItem item={item} /></li>)}
              </ul>

              {moreItems.length > 0 && (
                <div className="border-t border-border pt-4 md:short:pt-3">
                  <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
                    <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground md:short:min-h-9 md:short:py-1.5">
                      <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden="true" />
                      <span>More</span>
                      {moreOpen ? <ChevronDown className="ml-auto h-4 w-4" /> : <ChevronRight className="ml-auto h-4 w-4" />}
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <ul className="mt-1 space-y-1 border-l border-border pl-2">
                        {moreItems.map((item) => <li key={item.id}><NavigationItem item={item} /></li>)}
                      </ul>
                    </CollapsibleContent>
                  </Collapsible>
                </div>
              )}

            </>
          )}
        </nav>
      </ScrollArea>

      {/* Outside the scroll area, so Subscription and Settings stay on screen
          on a short laptop window instead of scrolling out of the bottom. */}
      {!permissionsLoading && accountItems.length > 0 && (
        <nav aria-label="Account" className="border-t border-border p-4 md:short:p-3">
          <ul className="space-y-1">
            {accountItems.map((item) => <li key={item.id}><NavigationItem item={item} /></li>)}
          </ul>
        </nav>
      )}
    </>
  );

  return (
    <>
      <Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
        <SheetContent side="left" className="w-[280px] p-0">
          <SheetTitle className="sr-only">GPTDoc navigation</SheetTitle>
          <SheetDescription className="sr-only">Today, schedule, consultations, notes, and account settings.</SheetDescription>
          <div className="flex h-full flex-col"><SidebarContent /></div>
        </SheetContent>
      </Sheet>
      <aside className="hidden w-64 flex-col border-r border-border bg-card md:flex"><SidebarContent /></aside>
    </>
  );
}
