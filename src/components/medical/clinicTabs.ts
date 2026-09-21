import { Bell, FileText, LayoutDashboard, MessageSquare, Stethoscope } from "lucide-react";
import { ViewType } from "@/types/medical";

/**
 * Phone clinic-day tabs — consultation-first V1 surface.
 * Schedule and Patients are available under More on desktop, not as thumb tabs.
 */
export const CLINIC_TABS: ReadonlyArray<{
  id: ViewType;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: "dashboard", label: "Today", icon: LayoutDashboard },
  { id: "voice-notes", label: "Consult", icon: Stethoscope },
  { id: "notes", label: "Notes", icon: FileText },
  { id: "chat", label: "AI", icon: MessageSquare },
  { id: "notifications", label: "Alerts", icon: Bell },
];

export function isClinicTabActive(tab: ViewType, current: ViewType): boolean {
  if (current === tab) return true;
  if (tab === "notes" && current === "note-detail") return true;
  if (tab === "voice-notes" && current === "voice-notes") return true;
  return false;
}
