import {
  Bell,
  BrainCircuit,
  Calculator,
  CalendarDays,
  FileCode2,
  FileText,
  GraduationCap,
  LayoutDashboard,
  MessageSquareText,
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

/** The complete active V1 product surface. Legacy views remain dispatched and code-split. */
export const V1_PRIMARY_NAVIGATION: readonly V1NavigationItem[] = [
  { id: "dashboard", label: "Today", icon: LayoutDashboard },
  { id: "daily-schedule", label: "Schedule", icon: CalendarDays },
  { id: "patients", label: "Patients", icon: Users },
  { id: "voice-notes", label: "Consultations", icon: Stethoscope },
  { id: "notes", label: "Notes", icon: FileText },
  { id: "notifications", label: "Notifications", icon: Bell },
] as const;

/** Secondary utilities that directly help complete or document a consultation. */
export const V1_CONTEXTUAL_TOOLS: readonly V1NavigationItem[] = [
  { id: "chat", label: "AI Assistant", icon: BrainCircuit },
  { id: "calculators", label: "Clinical Calculators", icon: Calculator },
  { id: "code-lookup", label: "Clinical Code Lookup", icon: FileCode2 },
  { id: "drug-interactions", label: "Drug Checker", icon: Pill },
  { id: "referral-letter", label: "Referral Letters", icon: ReceiptText },
  { id: "patient-education", label: "Patient Education", icon: GraduationCap },
  { id: "med-reconciliation", label: "Medication Reconciliation", icon: MessageSquareText },
] as const;

export const V1_ACCOUNT_NAVIGATION: readonly V1NavigationItem[] = [
  { id: "subscription", label: "Subscription", icon: ReceiptText },
  { id: "settings", label: "Settings", icon: Settings },
] as const;

export const V1_NAVIGATION_IDS = new Set<ViewType>([
  ...V1_PRIMARY_NAVIGATION.map((item) => item.id),
  ...V1_CONTEXTUAL_TOOLS.map((item) => item.id),
  ...V1_ACCOUNT_NAVIGATION.map((item) => item.id),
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
  return false;
}
