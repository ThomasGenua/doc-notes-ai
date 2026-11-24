// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { PILOT_VIEWS } from "@/lib/viewReadiness";
import { planStatusStore } from "@/lib/planStatusStore";
import type { BillingStatus } from "@/lib/api/client";

afterEach(cleanup);

/**
 * Desktop sidebar decongestion.
 *
 * The clinician-facing complaint this fixes: the flat main list carried every
 * screen the readiness gate allows through today's build — roughly a hundred
 * items — with nothing behind a click to reduce that. The Tools drawer
 * already existed as somewhere to put the rest; what it lacked was a reason
 * for anything to actually be in the main list rather than in it, and a way
 * to find one item in it without scrolling past the others.
 *
 * The fix is not "trim this list to a number that feels right" — that
 * judgment call is exactly what src/lib/viewReadiness.ts already makes,
 * deliberately and with evidence, for a different reason (which screens this
 * build is willing to open at all). This test pins the main list to that same
 * source of truth so the two cannot drift apart: a view promoted to `pilot`
 * status without a deliberate decision to add it to the sidebar would fail
 * here, not silently appear or silently stay missing.
 *
 * A real user is signed in and every permission is granted, so the only
 * filters left in play are the ones this change touches: readiness, and (for
 * the sidebar-specific bits) which array a view lives in.
 */

const ALL_PERMISSIONS = [
  "view_appointments",
  "view_telehealth",
  "view_tasks",
  "view_notes",
  "view_patients",
  "view_prescriptions",
  "edit_prescriptions",
  "view_labs",
  "view_vitals",
  "view_immunizations",
  "view_documents",
  "manage_practice",
  "manage_billing",
  "manage_staff",
  "manage_reminders",
  "manage_roles",
  "view_reports",
  "manage_templates",
  "view_audit_log",
  "view_analytics",
  "edit_notes",
];

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "phys-1", email: "dr@example.ca" }, signOut: vi.fn() }),
}));
vi.mock("@/hooks/useDemoMode", () => ({ useDemoMode: () => ({ isDemoMode: false }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "light", setTheme: vi.fn() }) }));
vi.mock("@/hooks/useRoleAccess", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useRoleAccess")>("@/hooks/useRoleAccess");
  return {
    ...actual,
    useRoleAccess: () => ({ roles: ["physician"], permissions: ALL_PERMISSIONS, loading: false, error: null }),
  };
});
vi.mock("@/hooks/usePracticeJurisdiction", () => ({
  usePracticeJurisdiction: () => ({
    code: "CA",
    jurisdiction: { code: "CA", label: "Canada", diagnosisSystem: "ICD-10-CA", procedureSystem: "Provincial fee schedule" },
    loading: false,
  }),
}));
// Footer widgets outside the scope of this suite; both need a context
// provider (country, language) this render tree does not install.
vi.mock("@/components/medical/CountrySelector", () => ({ CountrySelector: () => null }));
vi.mock("@/components/LanguageToggle", () => ({ LanguageToggle: () => null }));

const { Sidebar } = await import("./Sidebar");

// Detail/form views reached only via flow, never a top-level sidebar link —
// excluded the same way MobileClinicNav's CLINIC_TABS excludes them.
const NOT_TOP_LEVEL_NAV = new Set(["note-detail", "patient-detail", "vitals-form"]);
// Already their own footer buttons ("Settings"/"Security"), not list items.
const OWN_FOOTER_BUTTON = new Set(["settings", "security-settings"]);

// Pilot screens reached from the Tools drawer rather than the always-visible
// list: what follows the note, not part of the day's core loop.
const IN_TOOLS_DRAWER = new Set(["referral-letter", "work-note", "reports", "annual-exam", "econsults", "group-visits"]);

const expectedMainNav = PILOT_VIEWS.filter(
  (id) => !NOT_TOP_LEVEL_NAV.has(id) && !OWN_FOOTER_BUTTON.has(id) && !IN_TOOLS_DRAWER.has(id),
).sort();

function renderSidebar(currentView = "dashboard") {
  render(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    <Sidebar currentView={currentView as any} onViewChange={() => {}} onNewNote={() => {}} onNewChat={() => {}} />,
  );
}

/** The `<ul>` of main-nav links — not `.closest("div")`, which also wraps the Tools drawer. */
function mainNavList(): HTMLElement {
  return screen.getByText("Main").nextElementSibling as HTMLElement;
}

describe("Sidebar main navigation", () => {
  it("shows exactly the pilot-status top-level views, nothing else", () => {
    renderSidebar();
    const shown = within(mainNavList())
      .getAllByRole("button")
      .map((b) => b.textContent)
      .filter((t): t is string => Boolean(t));

    // Every pilot view expected is present...
      for (const label of ["Dashboard", "Daily Schedule", "Patients", "Consultations", "Clinical Notes", "Vitals", "End of Day"]) {
      expect(shown).toContain(label);
    }
    // ...and it is exactly seven links, not the ~24-item list this replaces.
    expect(shown.length).toBe(7);
  });

  it("keeps the main list in lockstep with viewReadiness's pilot set", () => {
    // If this fails, someone changed VIEW_READINESS's pilot entries or the
    // sidebar's main list without changing the other — the two are meant to
    // be the same list read two different ways.
    expect(expectedMainNav).toEqual(
      ["dashboard", "daily-schedule", "day-closeout", "notes", "patients", "vitals", "voice-notes"].sort(),
    );
  });

  it("offers the pilot screens that live in Tools, in the build a clinic receives", () => {
    // No VITE_ENABLE_ALL_VIEWS: the pilot gate is on. Opened through the app's
    // own path (the current view being one of the tools).
    renderSidebar("referral-letter");
    expect(screen.getByRole("button", { name: "Referral Letters" })).toBeTruthy();
    // ...and it did not add to the always-visible list.
    expect(within(mainNavList()).queryByRole("button", { name: "Referral Letters" })).toBeNull();
    expect(within(mainNavList()).getAllByRole("button")).toHaveLength(7);
  });

  it("offers the approved practice modules from Tools in the pilot build", () => {
    for (const [view, name] of [
      ["annual-exam", "Annual Exams"],
      ["econsults", "E-Consults"],
      ["group-visits", "Group Visits"],
    ] as const) {
      cleanup();
      renderSidebar(view);
      expect(screen.getByRole("button", { name })).toBeTruthy();
      expect(within(mainNavList()).queryByRole("button", { name })).toBeNull();
    }
  });

  it("offers the work and school note from Tools too", () => {
    renderSidebar("work-note");
    expect(screen.getByRole("button", { name: "Work & School Notes" })).toBeTruthy();
    expect(within(mainNavList()).queryByRole("button", { name: "Work & School Notes" })).toBeNull();
  });

  it("does not put a non-pilot view in the main list", () => {
    renderSidebar();
    const main = mainNavList();
    // A screen that is very much in this app but is not pilot-status — it
    // belongs behind Tools now, not on the always-visible list.
    expect(within(main).queryByRole("button", { name: "Billing" })).toBeNull();
    expect(within(main).queryByRole("button", { name: "Appointments" })).toBeNull();
    expect(within(main).queryByRole("button", { name: "AI Assistant" })).toBeNull();
  });
});

describe("Tools drawer search", () => {
  // The readiness gate applies inside Tools exactly as it does to the main
  // list, so most of these 115 entries are invisible in the pilot build
  // regardless of this change — VITE_ENABLE_ALL_VIEWS is the dev/demo/QA
  // build these tests exercise, the one where "a hundred options" is real.
  afterEach(() => vi.unstubAllEnvs());

  /** Opens Tools through the app's own code path (the currentView effect) rather than fighting Radix's mount-animation machinery under jsdom. */
  function renderWithToolsOpen(currentView = "billing-dashboard") {
    vi.stubEnv("VITE_ENABLE_ALL_VIEWS", "1");
    renderSidebar(currentView);
  }

  it("moved the demoted views into Tools rather than deleting them", () => {
    renderWithToolsOpen();
    expect(screen.getByRole("button", { name: "Billing" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Appointments" })).toBeTruthy();
  });

  it("narrows the list to a search term without hiding it entirely", () => {
    renderWithToolsOpen();
    const search = screen.getByPlaceholderText("Search tools...");

    fireEvent.change(search, { target: { value: "billing" } });

    expect(screen.getByRole("button", { name: "Billing" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Appointments" })).toBeNull();
  });

  it("says so when nothing matches, rather than rendering an empty list silently", () => {
    renderWithToolsOpen();
    const search = screen.getByPlaceholderText("Search tools...");

    fireEvent.change(search, { target: { value: "zzzzzznotarealtool" } });

    expect(screen.getByText("No tools match your search.")).toBeTruthy();
  });

  it("search is case-insensitive", () => {
    renderWithToolsOpen();
    const search = screen.getByPlaceholderText("Search tools...");

    fireEvent.change(search, { target: { value: "BILLING" } });

    expect(screen.getByRole("button", { name: "Billing" })).toBeTruthy();
  });

  it("never surfaces a view the readiness gate has not enabled", () => {
    // Without VITE_ENABLE_ALL_VIEWS, Tools is gated exactly like the main
    // list — this is what keeps the pilot build minimal everywhere, not only
    // in the always-visible section.
    renderSidebar("billing-dashboard");
    expect(screen.queryByRole("button", { name: "Billing" })).toBeNull();
  });

  it("reaches the subscription from the account row", () => {
    // The plan a clinician pays for. The build ships the screen; without this
    // button nothing in the shell opened it.
    const onViewChange = vi.fn();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    render(<Sidebar currentView={"dashboard" as any} onViewChange={onViewChange} onNewNote={() => {}} onNewChat={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Subscription" }));
    expect(onViewChange).toHaveBeenCalledWith("subscription");
  });
});

describe("the way in to the administrator console", () => {
  afterEach(() => planStatusStore.clear());

  const plan = (reason: BillingStatus["access"]["reason"]): BillingStatus => ({
    access: { level: "full", reason, paymentDueBy: null },
    trial: null,
    plans: [],
    subscription: { plan_key: null, status: "inactive", current_period_start: null, current_period_end: null, cancel_at_period_end: false },
    usage: { notesUsed: 0, audioSecondsUsed: 0 },
    checkoutAvailable: false,
    portalAvailable: false,
  });

  it("is a link to /admin for the operator's own account", () => {
    planStatusStore.set(plan("superadmin"));
    renderSidebar();
    expect(screen.getByRole("link", { name: "Administrator console" }).getAttribute("href")).toBe("/admin");
  });

  it("offers office staff the front desk, and nobody else", () => {
    planStatusStore.set({ ...plan("trial"), frontDesk: { staffOf: [{ practiceId: "p1", practiceName: "Maple Clinic", state: "no_plan", covered: false }] } });
    renderSidebar();
    expect(screen.getByRole("link", { name: "Front desk" }).getAttribute("href")).toBe("/front-desk");
    cleanup();
    planStatusStore.set({ ...plan("subscription"), frontDesk: { staffOf: [] } });
    renderSidebar();
    expect(screen.queryByRole("link", { name: "Front desk" })).toBeNull();
  });

  it("is not drawn for a clinician, whatever their plan, or before the plan is known", () => {
    renderSidebar();
    expect(screen.queryByRole("link", { name: "Administrator console" })).toBeNull();
    cleanup();
    for (const reason of ["subscription", "trial", "trial_ended", "lapsed", "no_plan"] as const) {
      planStatusStore.set(plan(reason));
      renderSidebar();
      expect(screen.queryByRole("link", { name: "Administrator console" })).toBeNull();
      cleanup();
    }
  });
});
