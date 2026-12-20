import { describe, expect, it } from "vitest";
import { normalizeRequestedView, V1_ACCOUNT_NAVIGATION, V1_CONTEXTUAL_TOOLS, V1_NAVIGATION_IDS, V1_PRIMARY_NAVIGATION } from "./v1Navigation";

describe("GPTDoc V1 navigation", () => {
  it("keeps the primary clinical journey with Schedule reinstated", () => {
    expect(V1_PRIMARY_NAVIGATION.map((item) => item.label)).toEqual([
      "Today", "Schedule", "Consultations", "Notes", "AI Assistant",
    ]);
    expect(V1_PRIMARY_NAVIGATION.map((item) => item.id)).toContain("appointment-calendar");
    expect(V1_PRIMARY_NAVIGATION.map((item) => item.id)).not.toContain("daily-schedule");
    expect(V1_PRIMARY_NAVIGATION.map((item) => item.id)).not.toContain("patients");
    expect(V1_PRIMARY_NAVIGATION.map((item) => item.id)).not.toContain("notifications");
  });

  it("omits Patients and Notifications from More tools", () => {
    expect(V1_CONTEXTUAL_TOOLS.map((item) => item.id)).toEqual([
      "reports",
      "calculators",
      "code-lookup",
      "drug-interactions",
      "referral-letter",
    ]);
    expect(V1_CONTEXTUAL_TOOLS.map((item) => item.id)).not.toContain("patients");
    expect(V1_CONTEXTUAL_TOOLS.map((item) => item.id)).not.toContain("notifications");
    expect(V1_CONTEXTUAL_TOOLS.map((item) => item.id)).not.toContain("appointment-calendar");
    expect(V1_NAVIGATION_IDS.has("notifications")).toBe(true);
    expect(V1_NAVIGATION_IDS.has("patients")).toBe(false);
  });

  it("separates GPTDoc subscription from medical billing", () => {
    expect(V1_ACCOUNT_NAVIGATION.map((item) => item.label)).toEqual(["Subscription", "Settings"]);
    expect(V1_NAVIGATION_IDS.has("billing-dashboard")).toBe(false);
    expect(V1_NAVIGATION_IDS.has("claims-management")).toBe(false);
    expect(V1_NAVIGATION_IDS.has("fhir-subscriptions")).toBe(false);
  });
});

describe("requested workspace view", () => {
  it.each([
    ["consultations", "voice-notes"], ["consultation", "voice-notes"],
    ["today", "dashboard"], ["schedule", "appointment-calendar"], ["AI Assistant", "chat"],
    ["clinical-calculators", "calculators"], ["ohip-code-lookup", "code-lookup"],
    ["drug-checker", "drug-interactions"], ["referral-letters", "referral-letter"],
  ])("maps %s to the sidebar destination %s", (requested, expected) => {
    expect(normalizeRequestedView(requested)).toBe(expected);
  });

  it.each([null, "", "no-such-view", "device-integrations", "prescriptions"])("opens Today for %s in V1", (requested) => {
    expect(normalizeRequestedView(requested)).toBe("dashboard");
  });

  it.each(["voice-notes", "reports", "calculators", "chat", "vitals-form"])("preserves the enabled ID %s", (requested) => {
    expect(normalizeRequestedView(requested)).toBe(requested);
  });
});
