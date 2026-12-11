import { useAccountCapabilities } from '@/lib/accountCapabilities';
import { useEffect, useState, type ReactElement } from "react";
import { ChevronDown, ChevronRight, MoreHorizontal, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Portal as TooltipPortal } from "@radix-ui/react-tooltip";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { hasViewPermission } from "@/hooks/useRoleAccess";
import { viewAvailable, type JurisdictionCode } from "@/lib/jurisdiction";
import { isViewEnabled } from "@/lib/viewReadiness";
import type { ViewType } from "@/types/medical";
import { Brand } from "@/components/Brand";
import { desktopSidebarWidth, readSidebarCollapsed, writeSidebarCollapsed } from "./sidebarLayout";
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

function SidebarTooltip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip delayDuration={250}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipPortal>
        <TooltipContent side="right" sideOffset={8}>{label}</TooltipContent>
      </TooltipPortal>
    </Tooltip>
  );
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
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);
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

  const changeCollapsed = (next: boolean) => {
    setCollapsed(next);
    writeSidebarCollapsed(next);
  };

  const renderItem = (item: V1NavigationItem, iconOnly: boolean) => {
    const active = isV1NavigationItemActive(item.id, currentView);
    const button = (
      <button
        type="button"
        onClick={() => navigate(item.id)}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-h-11 w-full items-center rounded-xl py-2 text-left text-sm font-medium transition-colors md:short:min-h-10 md:short:py-1",
          iconOnly ? "justify-center" : "gap-3 px-3",
          active ? "bg-sidebar-primary text-sidebar-primary-foreground" : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        )}
      >
        <span className={cn("rail-icon", active && "rail-icon-active")} data-view={item.id}><item.icon className="size-[17px]" aria-hidden="true" /></span>
        <span className={iconOnly ? "sr-only" : undefined}>{item.label}</span>
      </button>
    );
    return <li key={item.id}>{iconOnly ? <SidebarTooltip label={item.label}>{button}</SidebarTooltip> : button}</li>;
  };

  const renderContent = (layout: "desktop" | "mobile") => {
    const desktop = layout === "desktop";
    const iconOnly = desktop && collapsed;
    const toggleLabel = iconOnly ? "Expand side menu" : "Collapse side menu";
    const activeGroup = iconOnly && currentViewIsMore;
    const moreTrigger = (
      <CollapsibleTrigger
        aria-current={activeGroup ? "true" : undefined}
        className={cn(
          "flex min-h-11 w-full items-center rounded-xl py-2 text-sm font-medium md:short:min-h-10 md:short:py-1",
          iconOnly ? "justify-center" : "gap-3 px-3",
          activeGroup ? "bg-sidebar-primary text-sidebar-primary-foreground" : "text-sidebar-foreground hover:bg-sidebar-accent",
        )}
      >
        <span className={cn("rail-icon", activeGroup && "rail-icon-active")}><MoreHorizontal className="size-[17px]" aria-hidden="true" /></span>
        <span className={iconOnly ? "sr-only" : undefined}>More</span>
        {!iconOnly && (moreOpen ? <ChevronDown className="ml-auto h-4 w-4" /> : <ChevronRight className="ml-auto h-4 w-4" />)}
      </CollapsibleTrigger>
    );

    return <>
      <div className={cn("flex shrink-0 items-center border-b border-sidebar-border py-5 md:short:py-3", iconOnly ? "justify-center" : "justify-between gap-2 px-5")}>
        {!iconOnly && (
          <button
            type="button"
            onClick={() => navigate("dashboard")}
            className="flex min-w-0 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            aria-label="Go to Today"
          >
            <div>
              <Brand onDark />
              <div className="mt-2 text-xs text-sidebar-foreground md:short:hidden">Clinical documentation</div>
            </div>
          </button>
        )}
        {desktop && (
          <SidebarTooltip label={toggleLabel}>
            <button
              type="button"
              aria-label={toggleLabel}
              aria-expanded={!collapsed}
              aria-controls="desktop-side-menu"
              onClick={() => changeCollapsed(!collapsed)}
              className="grid size-11 shrink-0 place-items-center rounded-xl text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
            >
              {iconOnly ? <PanelLeftOpen className="size-5" aria-hidden="true" /> : <PanelLeftClose className="size-5" aria-hidden="true" />}
            </button>
          </SidebarTooltip>
        )}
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
                {primaryItems.map((item) => renderItem(item, iconOnly))}
              </ul>

              {moreItems.length > 0 && (
                <div className="border-t border-sidebar-border pt-4 md:short:pt-3">
                  <Collapsible open={!iconOnly && moreOpen} onOpenChange={(open) => {
                    if (iconOnly) changeCollapsed(false);
                    setMoreOpen(open);
                  }}>
                    {desktop ? <SidebarTooltip label="More">{moreTrigger}</SidebarTooltip> : moreTrigger}
                    <CollapsibleContent>
                      <ul className="mt-1 space-y-1 border-l border-sidebar-border pl-2">
                        {moreItems.map((item) => renderItem(item, false))}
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
            {accountItems.map((item) => renderItem(item, iconOnly))}
          </ul>
        </nav>
      )}
    </>;
  };

  return (
    <>
      <Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
        <SheetContent side="left" className="brand-rail w-[280px] border-sidebar-border bg-sidebar text-sidebar-foreground p-0">
          <SheetTitle className="sr-only">GPTDoc navigation</SheetTitle>
          <SheetDescription className="sr-only">Workspace navigation and account settings.</SheetDescription>
          <div className="flex h-full flex-col">{renderContent("mobile")}</div>
        </SheetContent>
      </Sheet>
      <aside
        id="desktop-side-menu"
        className={cn(
          "brand-rail hidden min-h-0 shrink-0 flex-col overflow-hidden border-r border-sidebar-border transition-[width] duration-200 ease-in-out motion-reduce:transition-none md:flex",
          desktopSidebarWidth(collapsed),
        )}
      >
        {renderContent("desktop")}
      </aside>
    </>
  );
}
