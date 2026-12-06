// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, fireEvent, render as renderUi, screen } from "@testing-library/react";
import { MobileClinicNav } from './MobileClinicNav';
import { CLINIC_TABS, isClinicTabActive } from './clinicTabs';
import type { ReactElement } from 'react';
import { AccountRoleContext, type PlatformRole } from '@/lib/accountCapabilities';

const render = (ui: ReactElement, role: PlatformRole = 'doctor') =>
  renderUi(<AccountRoleContext.Provider value={role}>{ui}</AccountRoleContext.Provider>);

afterEach(cleanup);

/**
 * The bottom nav is how a phone reaches the pilot. Two failure modes are
 * worth pinning here rather than discovering them in a room: a tab that
 * points at a screen the gate refuses, and a detail view that does not
 * keep its parent tab marked so the clinician cannot tell where they are.
 */

describe("isClinicTabActive", () => {
  it("keeps Notes marked while a note is open", () => {
    expect(isClinicTabActive("notes", "note-detail")).toBe(true);
    expect(isClinicTabActive("notes", "notes")).toBe(true);
    expect(isClinicTabActive("notes", "dashboard")).toBe(false);
  });

  it("keeps Schedule marked while an appointment form is open", () => {
    expect(isClinicTabActive("daily-schedule", "appointment-form")).toBe(true);
    expect(isClinicTabActive("daily-schedule", "daily-schedule")).toBe(true);
    expect(isClinicTabActive("daily-schedule", "voice-notes")).toBe(false);
  });
});

describe("MobileClinicNav", () => {
  it("offers the clinic-day screens and nothing else", () => {
    render(<MobileClinicNav currentView="dashboard" onViewChange={() => {}} />);
    expect(screen.getByRole("navigation", { name: "Clinic" })).toBeTruthy();
    for (const tab of CLINIC_TABS) {
      expect(screen.getByRole("button", { name: tab.label })).toBeTruthy();
    }
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Security" })).toBeNull();
  });

  it("shows staff Today, Schedule and Notes without a consultation tab", () => {
    render(<MobileClinicNav currentView="dashboard" onViewChange={() => {}} />, 'admin_staff');
    for (const name of ['Today', 'Schedule', 'Notes']) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Consult' })).toBeNull();
  });

  it("calls onViewChange with the tab that was tapped", () => {
    const onViewChange = vi.fn();
    render(<MobileClinicNav currentView="dashboard" onViewChange={onViewChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Consult" }));
    expect(onViewChange).toHaveBeenCalledWith("voice-notes");
  });

  it("marks the parent tab current on a detail screen", () => {
    render(<MobileClinicNav currentView="note-detail" onViewChange={() => {}} />);
    expect(screen.getByRole("button", { name: "Notes" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "Today" }).getAttribute("aria-current")).toBeNull();
  });
});
