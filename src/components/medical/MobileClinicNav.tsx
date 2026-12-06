import { useAccountCapabilities } from '@/lib/accountCapabilities';
import { ViewType } from "@/types/medical";
import { CLINIC_TABS, isClinicTabActive } from "./clinicTabs";
import { isViewEnabled } from "@/lib/viewReadiness";
import { cn } from "@/lib/utils";

interface MobileClinicNavProps {
  currentView: ViewType;
  onViewChange: (view: ViewType) => void;
}

export function MobileClinicNav({ currentView, onViewChange }: MobileClinicNavProps) {
  const { canOpenView } = useAccountCapabilities();
  const tabs = CLINIC_TABS.filter((tab) => canOpenView(tab.id) && isViewEnabled(tab.id));
  if (tabs.length === 0) return null;

  return (
    <nav
      aria-label="Clinic"
      className="md:hidden shrink-0 border-t border-border bg-card pb-safe"
    >
      <ul
        className="grid"
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      >
        {tabs.map((tab) => {
          const active = isClinicTabActive(tab.id, currentView);
          return (
            <li key={tab.id}>
              <button
                type="button"
                onClick={() => onViewChange(tab.id)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "touch-target flex w-full flex-col items-center justify-center gap-0.5 px-1 py-2 text-[11px] font-medium",
                  active ? "text-primary" : "text-muted-foreground",
                )}
              >
                <tab.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="truncate">{tab.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
