import { CalendarDays, FileText, LayoutDashboard, MessageSquare, Stethoscope } from "lucide-react";
import { ViewType } from "@/types/medical";

/**
 * Phone clinic-day tabs — consultation-first V1 surface with Schedule.
 * Notifications live in the header bell only.
 */
export const CLINIC_TABS: ReadonlyArray<{
  id: ViewType;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: "dashboard", label: "Today", icon: LayoutDashboard },
  { id: "daily-schedule", label: "Schedule", icon: CalendarDays },
  { id: "voice-notes", label: "Consult", icon: Stethoscope },
  { id: "notes", label: "Notes", icon: FileText },
  { id: "chat", label: "AI", icon: MessageSquare },
];

export function isClinicTabActive(tab: ViewType, current: ViewType): boolean {
  if (current === tab) return true;
  if (tab === "notes" && current === "note-detail") return true;
  if (tab === "voice-notes" && current === "voice-notes") return true;
  if (tab === "daily-schedule" && current === "appointment-form") return true;
  if (tab === "patients" && current === "patient-detail") return true;
  if (tab === "chat" && current === "chat") return true;
  return false;
}
