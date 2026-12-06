import { useAccountCapabilities } from '@/lib/accountCapabilities';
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
import { Brand } from "@/components/Brand";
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

  const { canOpenView } = useAccountCapabilities();
  const available = (item: V1NavigationItem) =>
    canOpenView(item.id) && isViewEnabled(item.id) && hasViewPermission(item.id, permissions) && viewAvailable(jurisdictionCode, item.id);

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
          "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-semibold transition-colors md:short:min-h-10 md:short:py-1",
          active ? "bg-sidebar-primary text-sidebar-primary-foreground" : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        )}
      >
        <span className={cn("rail-icon", active && "rail-icon-active")} data-view={item.id}><item.icon className="size-[17px]" aria-hidden="true" /></span>
        <span>{item.label}</span>
      </button>
    );
  };

  const SidebarContent = () => (
    <>
      <div className="shrink-0 border-b border-sidebar-border px-5 py-5 md:short:py-3">
        <button
          type="button"
          onClick={() => navigate("dashboard")}
          className="flex items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          aria-label="Go to Today"
        >
          <div>
            <Brand onDark />
            <div className="mt-2 text-xs text-sidebar-foreground md:short:hidden">Clinical documentation</div>
          </div>
        </button>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <nav aria-label="Primary" className="space-y-5 p-3 md:short:space-y-3 md:short:p-2.5">
          {permissionsLoading ? (
            <div className="space-y-2" aria-label="Loading navigation">
              {[0, 1, 2, 3, 4, 5].map((item) => <div key={item} className="h-11 animate-pulse-soft rounded-xl bg-sidebar-accent" />)}
            </div>
          ) : (
            <>
              <ul className="space-y-1">
                {primaryItems.map((item) => <li key={item.id}><NavigationItem item={item} /></li>)}
              </ul>

              {moreItems.length > 0 && (
                <div className="border-t border-sidebar-border pt-4 md:short:pt-3">
                  <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
                    <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold text-sidebar-foreground hover:bg-sidebar-accent md:short:min-h-10 md:short:py-1">
                      <span className="rail-icon"><MoreHorizontal className="size-[17px]" aria-hidden="true" /></span>
                      <span>More</span>
                      {moreOpen ? <ChevronDown className="ml-auto h-4 w-4" /> : <ChevronRight className="ml-auto h-4 w-4" />}
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <ul className="mt-1 space-y-1 border-l border-sidebar-border pl-2">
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
        <nav aria-label="Account" className="shrink-0 border-t border-sidebar-border p-3 md:short:p-2.5">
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
        <SheetContent side="left" className="brand-rail w-[280px] border-sidebar-border bg-sidebar text-sidebar-foreground p-0">
          <SheetTitle className="sr-only">GPTDoc navigation</SheetTitle>
          <SheetDescription className="sr-only">Workspace navigation and account settings.</SheetDescription>
          <div className="flex h-full flex-col"><SidebarContent /></div>
        </SheetContent>
      </Sheet>
      <aside className="brand-rail hidden min-h-0 w-56 shrink-0 flex-col border-r border-sidebar-border md:flex xl:w-64"><SidebarContent /></aside>
    </>
  );
}
