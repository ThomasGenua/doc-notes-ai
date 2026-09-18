import { describe, expect, it } from "vitest";
import { V1_ACCOUNT_NAVIGATION, V1_CONTEXTUAL_TOOLS, V1_NAVIGATION_IDS, V1_PRIMARY_NAVIGATION } from "./v1Navigation";

describe("GPTDoc V1 navigation", () => {
  it("keeps the primary clinical journey to six destinations", () => {
    expect(V1_PRIMARY_NAVIGATION.map((item) => item.label)).toEqual([
      "Today", "Schedule", "Patients", "Consultations", "Notes", "Notifications",
    ]);
  });

  it("contains only focused consultation utilities under More", () => {
    expect(V1_CONTEXTUAL_TOOLS).toHaveLength(7);
    expect(V1_CONTEXTUAL_TOOLS.map((item) => item.id)).toEqual([
      "chat", "calculators", "code-lookup", "drug-interactions", "referral-letter", "patient-education", "med-reconciliation",
    ]);
  });

  it("separates GPTDoc subscription from medical billing", () => {
    expect(V1_ACCOUNT_NAVIGATION.map((item) => item.label)).toEqual(["Subscription", "Settings"]);
    expect(V1_NAVIGATION_IDS.has("billing-dashboard")).toBe(false);
    expect(V1_NAVIGATION_IDS.has("claims-management")).toBe(false);
    expect(V1_NAVIGATION_IDS.has("fhir-subscriptions")).toBe(false);
  });
});
