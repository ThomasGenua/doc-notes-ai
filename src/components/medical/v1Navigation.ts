import {
  BarChart3,
  Calculator,
  CalendarDays,
  FileCode2,
  FileText,
  LayoutDashboard,
  MessageSquare,
  Pill,
  ReceiptText,
  Settings,
  Stethoscope,
  Users,
} from "lucide-react";
import type { ViewType } from "@/types/medical";

export interface V1NavigationItem {
  id: ViewType;
  label: string;
  icon: typeof LayoutDashboard;
}

/**
 * Active V1 primary journey — consultation-first with Schedule reinstated.
 * Notifications live in the header bell only (not the sidebar).
 */
export const V1_PRIMARY_NAVIGATION: readonly V1NavigationItem[] = [
  { id: "dashboard", label: "Today", icon: LayoutDashboard },
  { id: "daily-schedule", label: "Schedule", icon: CalendarDays },
  { id: "voice-notes", label: "Consultations", icon: Stethoscope },
  { id: "notes", label: "Notes", icon: FileText },
  { id: "chat", label: "AI Assistant", icon: MessageSquare },
] as const;

/** Secondary areas under More — not the consultation starting path. */
export const V1_CONTEXTUAL_TOOLS: readonly V1NavigationItem[] = [
  { id: "reports", label: "Reports", icon: BarChart3 },
  { id: "patients", label: "Patients (optional)", icon: Users },
  { id: "calculators", label: "Clinical Calculators", icon: Calculator },
  { id: "code-lookup", label: "Clinical Code Lookup", icon: FileCode2 },
  { id: "drug-interactions", label: "Drug Checker", icon: Pill },
  { id: "referral-letter", label: "Referral Letters", icon: ReceiptText },
] as const;

export const V1_ACCOUNT_NAVIGATION: readonly V1NavigationItem[] = [
  { id: "subscription", label: "Subscription", icon: ReceiptText },
  { id: "settings", label: "Settings", icon: Settings },
] as const;

export const V1_NAVIGATION_IDS = new Set<ViewType>([
  ...V1_PRIMARY_NAVIGATION.map((item) => item.id),
  ...V1_CONTEXTUAL_TOOLS.map((item) => item.id),
  ...V1_ACCOUNT_NAVIGATION.map((item) => item.id),
  // Reachable from the header bell — not listed in the sidebar.
  "notifications",
]);

export function isV1NavigationView(view: ViewType): boolean {
  return V1_NAVIGATION_IDS.has(view);
}

export function isV1NavigationItemActive(item: ViewType, current: ViewType): boolean {
  if (item === current) return true;
  if (item === "notes" && current === "note-detail") return true;
  if (item === "patients" && current === "patient-detail") return true;
  if (item === "daily-schedule" && current === "appointment-form") return true;
  if (item === "settings" && current === "security-settings") return true;
  if (item === "chat" && current === "chat") return true;
  return false;
}
