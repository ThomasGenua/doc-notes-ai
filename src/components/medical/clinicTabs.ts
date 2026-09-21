import { FileText, LayoutDashboard, MessageSquare, Stethoscope } from "lucide-react";
import { ViewType } from "@/types/medical";

/**
 * Phone clinic-day tabs — consultation-first V1 surface.
 * Schedule, Patients, and Notifications live under More on desktop.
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
];

export function isClinicTabActive(tab: ViewType, current: ViewType): boolean {
  if (current === tab) return true;
  if (tab === "notes" && current === "note-detail") return true;
  if (tab === "voice-notes" && current === "voice-notes") return true;
  if (tab === "chat" && current === "chat") return true;
  return false;
}