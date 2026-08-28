import { ClipboardList, FileText, LayoutDashboard, Mic, Users } from "lucide-react";
import { ViewType } from "@/types/medical";
import { isViewEnabled } from "@/lib/viewReadiness";
import { cn } from "@/lib/utils";

/**
 * Phone clinic-day tabs.
 *
 * The desktop sidebar is a long list behind a hamburger on small screens,
 * which is the opposite of a phone in the room: the screens the pilot
 * actually ships should be one thumb-reach away. Settings, security and
 * vitals stay in the sheet — they are not the thing being done between
 * every patient, and six tabs would crowd a 390px bar.
 *
 * Listing a view here is not an access control. Index.tsx still refuses
 * anything outside the pilot, and this list is filtered by the same gate so a
 * tab cannot point at a screen the build will not open.
 */
export const CLINIC_TABS: ReadonlyArray<{
  id: ViewType;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "daily-schedule", label: "Schedule", icon: ClipboardList },
  { id: "voice-notes", label: "Voice Notes", icon: Mic },
  { id: "patients", label: "Patients", icon: Users },
  { id: "notes", label: "Notes", icon: FileText },
];

export function isClinicTabActive(tab: ViewType, current: ViewType): boolean {
  if (current === tab) return true;
  if (tab === "notes" && current === "note-detail") return true;
  if (tab === "patients" && current === "patient-detail") return true;
  return false;
}

interface MobileClinicNavProps {
  currentView: ViewType;
  onViewChange: (view: ViewType) => void;
}

export function MobileClinicNav({ currentView, onViewChange }: MobileClinicNavProps) {
  const tabs = CLINIC_TABS.filter((tab) => isViewEnabled(tab.id));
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
