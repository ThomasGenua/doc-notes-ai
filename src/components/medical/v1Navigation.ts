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
} from "lucide-react";
import { isViewEnabled } from "@/lib/viewReadiness";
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
  { id: "appointment-calendar", label: "Schedule", icon: CalendarDays },
  { id: "voice-notes", label: "Consultations", icon: Stethoscope },
  { id: "notes", label: "Notes", icon: FileText },
  { id: "chat", label: "AI Assistant", icon: MessageSquare },
] as const;

/** Secondary areas under More — not the consultation starting path. */
export const V1_CONTEXTUAL_TOOLS: readonly V1NavigationItem[] = [
  { id: "reports", label: "Reports", icon: BarChart3 },
  { id: "calculators", label: "Clinical Calculators", icon: Calculator },
  { id: "code-lookup", label: "OHIP Code Lookup", icon: FileCode2 },
  { id: "drug-interactions", label: "Drug Checker", icon: Pill },
  { id: "referral-letter", label: "Referral Letters", icon: ReceiptText },
] as const;

export const V1_ACCOUNT_NAVIGATION: readonly V1NavigationItem[] = [
  { id: "subscription", label: "Subscription", icon: ReceiptText },
  { id: "settings", label: "Settings", icon: Settings },
] as const;

const sidebarItems = [...V1_PRIMARY_NAVIGATION, ...V1_CONTEXTUAL_TOOLS, ...V1_ACCOUNT_NAVIGATION];

export const V1_NAVIGATION_IDS = new Set<ViewType>([
  ...sidebarItems.map((item) => item.id),
  // Reachable from the header bell — not listed in the sidebar.
  "notifications",
]);

const viewSlug = (value: string) => value.trim().toLowerCase().replace(/\s+/g, "-");
const viewAliases = new Map<string, ViewType>([
  ...sidebarItems.map(({ label, id }) => [viewSlug(label), id] as const),
  ["consultation", "voice-notes"],
]);

export function normalizeRequestedView(requested: string | null): ViewType {
  const key = viewSlug(requested ?? "");
  const view = viewAliases.get(key) ?? key;
  return isViewEnabled(view) ? view as ViewType : "dashboard";
}

export function isV1NavigationView(view: ViewType): boolean {
  return V1_NAVIGATION_IDS.has(view);
}

export function isV1NavigationItemActive(item: ViewType, current: ViewType): boolean {
  if (item === current) return true;
  if (item === "notes" && current === "note-detail") return true;
  if (item === "appointment-calendar" && (current === "appointment-form" || current === "daily-schedule")) return true;
  if (item === "settings" && current === "security-settings") return true;
  if (item === "chat" && current === "chat") return true;
  return false;
}
