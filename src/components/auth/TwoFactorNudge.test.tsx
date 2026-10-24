// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * The reminder to turn on two-factor, on a shared workstation.
 *
 * Dismissing it stored a plain flag in the tab's sessionStorage, which
 * outlives sign-out — so the next clinician to sign in to that tab never saw
 * the reminder. The dismissal now belongs to whoever dismissed it.
 */

const h = vi.hoisted(() => ({
  auth: { user: { id: 'clinician-a' } as { id: string } | null },
  twoFactor: { isEnabled: false, isLoading: false, isStatusUnknown: false },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => h.auth }));
vi.mock('@/hooks/useDemoMode', () => ({ useDemoMode: () => ({ isDemoMode: false }) }));
vi.mock('@/hooks/useTwoFactorAuth', () => ({ useTwoFactorAuth: () => h.twoFactor }));

import { TwoFactorNudge } from './TwoFactorNudge';

const REMINDER = /Two-factor authentication isn't enabled/;
const show = () => render(<TwoFactorNudge currentView="dashboard" onNavigate={() => {}} />);

beforeEach(() => {
  sessionStorage.clear();
  h.auth = { user: { id: 'clinician-a' } };
  h.twoFactor = { isEnabled: false, isLoading: false, isStatusUnknown: false };
});
afterEach(cleanup);

describe('TwoFactorNudge', () => {
  it('stays dismissed for the clinician who dismissed it', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(REMINDER)).toBeNull();

    cleanup();
    show();
    expect(screen.queryByText(REMINDER)).toBeNull();
  });

  it('comes back for the next clinician to sign in to the same tab', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    cleanup();

    h.auth = { user: { id: 'clinician-b' } };
    show();
    expect(screen.getByText(REMINDER)).toBeTruthy();
  });

  it('does not nag when whether 2FA is on could not be checked', () => {
    h.twoFactor = { isEnabled: false, isLoading: false, isStatusUnknown: true };
    show();
    expect(screen.queryByText(REMINDER)).toBeNull();
  });

  it('waits while a visit is being recorded, and is back on the next screen', () => {
    // The scribe is the screen open in the room, often on a phone, where the
    // reminder took a sixth of the screen above the recording controls.
    render(<TwoFactorNudge currentView="voice-notes" onNavigate={() => {}} />);
    expect(screen.queryByText(REMINDER)).toBeNull();
    cleanup();
    render(<TwoFactorNudge currentView="daily-schedule" onNavigate={() => {}} />);
    expect(screen.getByText(REMINDER)).toBeTruthy();
  });

  it('fits the screen: full width plus its margin ran past a phone’s edge', () => {
    show();
    const alert = screen.getByRole('alert');
    expect(alert.className).toMatch(/\bw-auto\b/);
    expect(alert.className).not.toMatch(/\bw-full\b/);
  });
});

