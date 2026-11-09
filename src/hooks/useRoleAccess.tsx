import { useState, useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

interface RoleAccess {
  roles: string[];
  permissions: string[];
  loading: boolean;
  /** Non-null when the roles could not be loaded — not the same as having none. */
  error: string | null;
  /**
   * Non-null when a background refresh failed after roles had loaded. The last
   * good permissions stay in force and `error` stays null: the screen in front
   * of the clinician must not be replaced because a token refresh hiccupped.
   */
  revalidationError: string | null;
  /** Retries the fetch, so a blip at boot does not need a full page reload. */
  retry: () => void;
  hasRole: (role: string) => boolean;
  hasPermission: (permission: string) => boolean;
  hasAnyPermission: (...perms: string[]) => boolean;
  isAdmin: boolean;
  isPhysician: boolean;
  isNurse: boolean;
  isMedicalAssistant: boolean;
  isFrontDesk: boolean;
  isBilling: boolean;
}

// Map sidebar/view items to required permissions
/**
 * Which permissions each view requires.
 *
 * Three states, and the difference between two of them was a real gap:
 *
 *   []          open to any signed-in user (the dashboard, the AI assistant)
 *   ["a", "b"]  allowed with ANY of these
 *   ABSENT      denied
 *
 * "Absent" used to mean *allowed*. Eleven views had no entry — including
 * patient-detail, note-detail and the prescription form, which is to say the
 * chart, the note and prescribing — so the permission model simply did not
 * apply to them. Nothing leaked, because the server's row-level policies decide
 * what data comes back and those screens are reached through gated parents; but
 * a table whose default is "allow" is not a permission model, and a view added
 * tomorrow inherited that default silently.
 *
 * It is enforced in two places now, which are different claims: the sidebar
 * hides a LINK, and Index.tsx refuses to RENDER. Only the second is a control —
 * a dashboard widget, the global search or any in-app button sets the current
 * view directly without going near the sidebar.
 *
 * Neither is a security boundary and neither is offered as one. RLS is what
 * stops a user reading another practice's data. This decides what a role is
 * shown, and it now fails closed: a view with no entry here is refused, and
 * viewReadiness.test.ts fails the build if any dispatched view lacks one.
 */
export const VIEW_PERMISSIONS: Record<string, string[]> = {
  // Main nav
  dashboard: [],
  worklist: [],
  notifications: [],
  chat: [],
  research: ["view_notes"],
  appointments: ["view_appointments"],
  "daily-schedule": ["view_appointments"],
  telehealth: ["view_telehealth"],
  "appointment-calendar": ["view_appointments"],
  tasks: ["view_tasks"],
  notes: ["view_notes"],
  "day-closeout": ["view_notes"],
  patients: ["view_patients"],
  "care-gaps": ["view_patients"],
  prescriptions: ["view_prescriptions"],
  "medication-favorites": ["edit_prescriptions"],
  labs: ["view_labs"],
  "lab-orders": ["view_labs"],
  vitals: ["view_vitals"],
  immunizations: ["view_immunizations"],
  documents: ["view_documents"],

  // Tools
  "provider-messages": [],
  // GPTDoc software subscription. Open to any signed-in clinician so they can pay.
  subscription: [],
  "patient-feedback": ["manage_practice"],
  "consent-forms": ["view_patients"],
  "billing-dashboard": ["manage_billing"],
  "batch-eligibility": ["manage_billing"],
  "claims-management": ["manage_billing"],
  "denial-analytics": ["manage_billing"],
  "ar-aging": ["manage_billing"],
  "patient-statements": ["manage_billing"],
  "era-import": ["manage_billing"],
  "payment-posting": ["manage_billing"],
  "edi-export": ["manage_billing"],
  "payer-management": ["manage_billing"],
  "fee-schedules": ["manage_billing"],
  "ohip-claims": ["manage_billing"],
  "eligibility-check": ["manage_billing"],
  superbills: ["manage_billing"],
  claims: ["manage_billing"],
  "staff-schedule": ["manage_staff"],
  "compliance-tracker": ["manage_staff"],
  "reminder-settings": ["manage_reminders"],
  "appointment-reminders": ["manage_reminders"],
  "role-management": ["manage_roles"],
  "risk-stratification": ["view_patients"],
  "quality-measures": ["view_reports"],
  "disease-registry": ["view_patients"],
  "prior-auth": ["view_prescriptions"],
  "med-reconciliation": ["view_prescriptions"],
  "voice-notes": ["edit_notes"],
  "patient-education": ["view_patients"],
  "portal-messages": ["view_patients"],
  "message-templates": ["manage_templates"],
  reports: ["view_reports"],
  practice: ["manage_practice"],
  analytics: ["view_analytics"],
  "data-export": ["view_reports"],
  calculators: [],
  "code-lookup": [],
  "drug-interactions": [],
  "referral-letter": ["view_patients"],
  "work-note": ["view_patients"],
  templates: ["manage_templates"],
  waitlist: ["view_appointments"],
  // Open to every signed-in user, because everything on this screen is about
  // THEIR OWN account: change password, enable two-factor, review active
  // sessions and login history, set encounter-recording retention, delete the
  // account. It operates entirely through supabase.auth on the current session
  // and cannot reach another user.
  //
  // It was gated on admin_settings, which meant a non-admin clinician could not
  // change their own password, could not see who had signed in as them, and
  // could not turn on two-factor authentication. Those are the controls every
  // user of a system holding health records needs most.
  "security-settings": [],
  "audit-log": ["view_audit_log"],
  "break-glass": ["view_audit_log"],
  "denial-workqueue": ["manage_billing"],
  settings: [],
  "growth-charts": ["view_vitals"],
  "check-in-kiosk": ["view_appointments"],
  "provider-productivity": ["view_analytics"],
  inventory: ["manage_practice"],
  "form-builder": ["manage_templates"],
  // Reads clinical notes and the chart to draft answers, so it is gated on
  // reading notes rather than on managing templates: the clinician here is
  // filling a form from records, not authoring the form. The list is OR'd, so
  // one permission is the honest way to express "may read the source material".
  "form-drafting": ["view_notes"],
  "clinical-decision-support": [],
  "order-sets": ["view_prescriptions"],
  "fhir-export": ["view_reports"],
  "referral-tracking": ["view_patients"],
  "claim-scrubber": ["manage_billing"],
  "care-plans": ["view_patients"],
  "mips-dashboard": ["view_analytics"],
  "incident-reports": ["manage_practice"],
  "privacy-records": ["manage_practice"],
  "payment-plans": ["manage_billing"],
  "recall-management": ["view_appointments"],
  "audit-analytics": ["view_audit_log"],
  "medication-timeline": ["view_prescriptions"],
  "disease-flowsheets": ["view_patients"],
  "auto-avs": ["view_notes"],
  "pdf-templates": ["view_notes"],
  "population-health": ["view_analytics"],
  "demographics-analytics": ["view_analytics"],
  "credentialing": ["manage_practice"],
  "multi-location": ["manage_practice"],
  "batch-print": ["view_reports"],
  "hl7-lab-interface": ["view_labs"],
  "ccda-import": ["view_patients"],
  "fhir-subscriptions": ["view_reports"],
  "client-observability": ["view_reports"],
  "letter-templates": ["view_patients"],
  "ocr-chart-import": ["view_patients"],
  "video-visit-room": ["view_telehealth"],
  "proms": ["view_patients"],
  "no-show-risk": ["view_appointments"],
  "clinical-trials": ["view_patients"],
  "care-gap-outreach": ["view_patients"],
  "education-assignments": ["view_patients"],
  "vaccine-lots": ["view_patients"],
  "direct-messaging": ["view_patients"],
  "device-integrations": ["view_vitals"],
  "pharmacogenomics": ["view_prescriptions"],
  "revenue-dashboard": ["manage_billing"],
  "patient-kiosk": ["view_appointments"],
  "sdoh-screenings": ["view_patients"],
  "sdoh-resources": ["view_patients"],
  "behavioral-health": ["view_patients"],
  "bhm-caseload": ["view_patients"],
  "psych-consults": ["view_patients"],
  "rpm-dashboard": ["view_patients"],
  "annual-exam": ["view_patients"],
  econsults: ["view_patients"],
  "group-visits": ["view_patients"],

  // Detail and form screens. Not sidebar entries — they are reached from the
  // list they belong to — but they are dispatched views, so they need a rule of
  // their own rather than inheriting whatever their parent happened to allow.
  "patient-detail": ["view_patients"],
  "note-detail": ["view_notes"],
  "appointment-form": ["view_appointments"],
  "task-form": ["view_tasks"],
  "vitals-form": ["view_vitals"],
  "immunization-form": ["view_immunizations"],
  "lab-form": ["view_labs"],
  // Creating a prescription, not reading one: a role that may see the list
  // should not necessarily be able to write to it. Matches medication-favorites.
  "prescription-form": ["edit_prescriptions"],
  // Reads audit_log rows.
  "compliance-review": ["view_audit_log"],
  // The AI equivalent of client-observability.
  "ai-observability": ["view_reports"],
  // A literature lookup, but one that takes patient context and stores queries
  // against a patient, so it is gated with the chart rather than left open the
  // way clinical-decision-support is.
  evidence: ["view_patients"],
};

/**
 * Whether a set of permissions admits a view.
 *
 * One function so the sidebar and the dispatcher cannot drift into disagreeing
 * about who may see what — which is how a link disappears while the screen
 * behind it still renders, or the reverse.
 *
 * Absent means denied. That is the whole point: the previous rule treated a
 * missing entry as "allowed", so forgetting to add one was indistinguishable
 * from deciding a view was public.
 */
export function hasViewPermission(viewId: string, permissions: readonly string[]): boolean {
  const required = VIEW_PERMISSIONS[viewId];
  if (!required) return false;
  if (required.length === 0) return true;
  return required.some((p) => permissions.includes(p));
}

export function useRoleAccess(): RoleAccess {
  const { user } = useAuth();
  const [roles, setRoles] = useState<string[]>([]);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  /**
   * Set when the roles could not be loaded, as distinct from having none.
   *
   * Both queries below used to discard their error. A network blip on either
   * left `permissions` empty, and an empty permission set is indistinguishable
   * from a real refusal — so a clinician whose role fetch failed at boot was
   * shown "You do not have permission to view this", with nothing to retry and
   * no hint that anything had gone wrong. Reloading fixed it, which is how a
   * fault like this survives: it looks like a policy decision, not an outage.
   *
   * Worse, neither query was inside a try. If the client threw rather than
   * returning an error, `setLoading(false)` never ran and the application sat
   * on its spinner indefinitely.
   */
  const [error, setError] = useState<string | null>(null);
  const [revalidationError, setRevalidationError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const loadedUserId = useRef<string | null>(null);

  useEffect(() => {
    if (!user) {
      loadedUserId.current = null;
      setRoles([]);
      setPermissions([]);
      setError(null);
      setRevalidationError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;

    const fetchAccess = async () => {
      // A token refresh (including another tab opening) still refreshes roles,
      // but must not unmount an active recorder/editor for the same clinician.
      // Initial loads, account changes and failed fetches remain fail-closed;
      // the server enforces authorization throughout background revalidation.
      setLoading(loadedUserId.current !== user.id);
      setError(null);
      try {
        // Fetch user roles
        const { data: userRoles, error: rolesError } = await supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", user.id);
        if (rolesError) throw rolesError;

        const userRoleNames = userRoles?.map(r => r.role) || [];

        // Fetch permissions for those roles
        let nextPermissions: string[];
        if (userRoleNames.length > 0) {
          const { data: rolePerms, error: permsError } = await supabase
            .from("role_permissions")
            .select("permission")
            .in("role", userRoleNames);
          if (permsError) throw permsError;

          nextPermissions = [...new Set(rolePerms?.map(p => p.permission) || [])];
        } else {
          // Default: treat authenticated users as physicians (backward compatibility)
          const { data: rolePerms, error: permsError } = await supabase
            .from("role_permissions")
            .select("permission")
            .eq("role", "physician");
          if (permsError) throw permsError;

          const uniquePerms = [...new Set(rolePerms?.map(p => p.permission) || [])];
          // Add manage_roles and admin_settings for users with no role (owner/initial user)
          nextPermissions = [...uniquePerms, "manage_roles", "admin_settings", "manage_staff", "manage_practice", "view_audit_log"];
        }

        if (cancelled) return;
        // Applied together, so a failure part-way through cannot leave roles
        // from this attempt beside permissions from the last one.
        setRoles(userRoleNames);
        setPermissions(nextPermissions);
        setRevalidationError(null);
        loadedUserId.current = user.id;
      } catch (e) {
        if (cancelled) return;
        // Errors arrive in two shapes here and only one of them is an Error:
        // a thrown client fault is an Error, while a query that resolves with
        // `{ error }` carries a plain object. Reading only Error.message threw
        // away the specific reason on the commoner of the two paths.
        const message =
          e instanceof Error
            ? e.message
            : typeof e === "object" && e !== null && typeof (e as { message?: unknown }).message === "string"
              ? (e as { message: string }).message
              : "Could not load your permissions.";
        // A refresh for the same clinician who already loaded successfully keeps
        // what it had. Clearing it made the shell swap the whole view tree for
        // an error page, unmounting a live recording and cancelling its upload
        // queue — up to thirty seconds of the consultation, gone, over a
        // background request. The server enforces access either way.
        if (loadedUserId.current === user.id) {
          setRevalidationError(message);
          return;
        }
        loadedUserId.current = null;
        // Cleared rather than left stale: showing the previous user's or the
        // previous attempt's permissions would be a worse failure than showing
        // none, and `error` is what the UI reads to say which of the two
        // situations this is.
        setRoles([]);
        setPermissions([]);
        setError(message);
      } finally {
        // In a finally because the spinner it clears is the whole application:
        // Index renders nothing else until roles resolve.
        if (!cancelled) setLoading(false);
      }
    };

    fetchAccess();
    return () => { cancelled = true; };
  }, [user, reloadToken]);

  const hasPermission = (permission: string) => permissions.includes(permission);
  const hasAnyPermission = (...perms: string[]) => perms.some(p => permissions.includes(p));

  return {
    roles,
    permissions,
    loading,
    /** Non-null when the roles could not be loaded — not the same as having none. */
    error,
    revalidationError,
    /** Retries the fetch, so a blip at boot does not need a full page reload. */
    retry: () => setReloadToken((n) => n + 1),
    hasRole: (role: string) => roles.includes(role),
    hasPermission,
    hasAnyPermission,
    isAdmin: roles.includes("admin"),
    isPhysician: roles.includes("physician") || roles.length === 0, // default
    isNurse: roles.includes("nurse"),
    isMedicalAssistant: roles.includes("medical_assistant"),
    isFrontDesk: roles.includes("front_desk"),
    isBilling: roles.includes("billing"),
  };
}
