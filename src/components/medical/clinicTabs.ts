import { ClipboardList, FileText, LayoutDashboard, Stethoscope, Users } from "lucide-react";
import { ViewType } from "@/types/medical";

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
 *
 * In its own module rather than beside the component because a file that
 * exports both a component and a constant breaks fast refresh — the whole
 * module reloads instead of the component, so editing this list during
 * development drops the state you were testing against.
 */
export const CLINIC_TABS: ReadonlyArray<{
  id: ViewType;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: "dashboard", label: "Today", icon: LayoutDashboard },
  { id: "daily-schedule", label: "Schedule", icon: ClipboardList },
  { id: "voice-notes", label: "Consult", icon: Stethoscope },
  { id: "patients", label: "Patients", icon: Users },
  { id: "notes", label: "Notes", icon: FileText },
];

/**
 * Whether a tab should read as current.
 *
 * Detail screens belong to the tab they were opened from, so the bar does not
 * go blank the moment a clinician taps into a note or a chart.
 */
export function isClinicTabActive(tab: ViewType, current: ViewType): boolean {
  if (current === tab) return true;
  if (tab === "notes" && current === "note-detail") return true;
  if (tab === "patients" && current === "patient-detail") return true;
  return false;
}
