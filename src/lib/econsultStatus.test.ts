import { describe, expect, it } from "vitest";
import { canReplyToEconsult } from "./econsultStatus";

describe("canReplyToEconsult", () => {
  it("refuses replies on a closed, billed e-consult", () => {
    expect(canReplyToEconsult("closed")).toBe(false);
  });

  it("refuses replies on a cancelled e-consult", () => {
    expect(canReplyToEconsult("cancelled")).toBe(false);
  });

  it("allows replies while waiting on or answered by the specialist", () => {
    expect(canReplyToEconsult("awaiting_specialist")).toBe(true);
    expect(canReplyToEconsult("answered")).toBe(true);
  });
});
