// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AccountRoleContext } from "@/lib/accountCapabilities";
import type { ViewType } from "@/types/medical";
import { V1Sidebar } from "./V1Sidebar";

const storageKey = "gptdoc.sidebar.collapsed";

function renderSidebar(currentView: ViewType = "note-detail") {
  return render(
    <TooltipProvider>
      <AccountRoleContext.Provider value="doctor">
        <V1Sidebar
          currentView={currentView}
          onViewChange={vi.fn()}
          mobileOpen={false}
          onMobileOpenChange={vi.fn()}
          permissions={["view_notes", "edit_notes", "view_appointments"]}
          permissionsLoading={false}
          jurisdictionCode="CA"
        />
      </AccountRoleContext.Provider>
    </TooltipProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.removeItem(storageKey);
});

it("restores both sidebar choices across remounts", () => {
  const first = renderSidebar();
  fireEvent.click(screen.getByRole("button", { name: "Collapse side menu", expanded: true }));
  expect(window.localStorage.getItem(storageKey)).toBe("true");
  expect(screen.queryByRole("button", { name: "Go to Today" })).toBeNull();
  first.unmount();

  const second = renderSidebar();
  fireEvent.click(screen.getByRole("button", { name: "Expand side menu", expanded: false }));
  expect(window.localStorage.getItem(storageKey)).toBe("false");
  expect(screen.getByRole("button", { name: "Go to Today" })).toBeTruthy();
  second.unmount();

  renderSidebar();
  expect(screen.getByRole("button", { name: "Collapse side menu", expanded: true })).toBeTruthy();
});

it("labels every rail control on focus and keeps Notes current in the editor", async () => {
  renderSidebar();
  const collapse = screen.getByRole("button", { name: "Collapse side menu" });
  fireEvent.focus(collapse);
  expect(await screen.findByRole("tooltip", { name: "Collapse side menu" })).toBeTruthy();
  fireEvent.click(collapse);

  for (const label of ["Expand side menu", "Today", "Schedule", "Consultations", "Notes", "AI Assistant", "More", "Subscription", "Settings"]) {
    const control = screen.getByRole("button", { name: label });
    fireEvent.focus(control);
    expect(await screen.findByRole("tooltip", { name: label })).toBeTruthy();
    fireEvent.blur(control);
  }
  expect(screen.getByRole("button", { name: "Notes", current: "page" })).toBeTruthy();
});

it("marks the active More group and reveals its permitted destinations from the rail", () => {
  window.localStorage.setItem(storageKey, "true");
  renderSidebar("calculators");
  expect(screen.queryByRole("button", { name: "Clinical Calculators" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "More", expanded: false, current: true }));
  expect(screen.getByRole("button", { name: "Collapse side menu", expanded: true })).toBeTruthy();
  expect(screen.getByRole("button", { name: "More", expanded: true })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Clinical Calculators", current: "page" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Reports" })).toBeNull();
});

it("allows toggling when browser storage is unavailable", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Storage unavailable"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage unavailable"); });
  renderSidebar();
  fireEvent.click(screen.getByRole("button", { name: "Collapse side menu" }));
  expect(screen.getByRole("button", { name: "Expand side menu", expanded: false })).toBeTruthy();
});
