// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

/**
 * The security screen, as a clinician uses it.
 *
 * It checked the current password by signing in from the browser — a check
 * the browser ran on itself while the server changed the password for any
 * valid token — and it read a sign-in history the server never wrote. These
 * pin what reaches the server and what the screen claims.
 */

const h = vi.hoisted(() => ({
  changePassword: vi.fn(),
  signInWithPassword: vi.fn(),
  refetchHistory: vi.fn(),
  refetchStatus: vi.fn(),
  twoFactor: { isEnabled: false, isLoading: false, isStatusUnknown: false },
  history: {
    attempts: [] as Array<Record<string, unknown>>,
    successfulSignIns: 0 as number | null,
    windowDays: 30,
    isLoading: false,
    failed: false,
  },
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'phys-1', email: 'dr@example.ca' }, signOut: vi.fn() }),
}));
vi.mock('@/hooks/useLoginHistory', () => ({
  useLoginHistory: () => ({ ...h.history, refetch: h.refetchHistory }),
}));
vi.mock('@/hooks/useTwoFactorAuth', () => ({
  useTwoFactorAuth: () => ({ ...h.twoFactor, refetchStatus: h.refetchStatus }),
}));
vi.mock('@/hooks/useSecurityPreferences', () => ({
  SESSION_TIMEOUT_BOUNDS: { min: 5, max: 120 },
  AUDIO_RETENTION_BOUNDS: { min: 1, max: 3650 },
  useSecurityPreferences: () => ({
    sessionTimeoutMinutes: 30,
    encounterAudioRetentionDays: 30,
    loading: false,
    save: vi.fn(),
  }),
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { signInWithPassword: h.signInWithPassword, signOut: vi.fn(), getSession: vi.fn() }, functions: { invoke: vi.fn() } },
}));
vi.mock('@/lib/api/client', () => ({ changePassword: h.changePassword }));
vi.mock('sonner', () => ({ toast: h.toast }));
// The dialogs have their own tests; here they only need to exist.
vi.mock('@/components/auth/TwoFactorSetup', () => ({ TwoFactorSetup: () => null }));
vi.mock('@/components/auth/DisableTwoFactorDialog', () => ({ DisableTwoFactorDialog: () => null }));
vi.mock('@/components/auth/RegenerateBackupCodesDialog', () => ({ RegenerateBackupCodesDialog: () => null }));

import { SecuritySettingsView } from './SecuritySettingsView';

const show = () =>
  render(
    <MemoryRouter>
      <SecuritySettingsView />
    </MemoryRouter>,
  );

function fillPasswordForm(current: string, next: string) {
  fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: current } });
  fireEvent.change(screen.getByLabelText('New Password'), { target: { value: next } });
  fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: next } });
  fireEvent.click(screen.getByRole('button', { name: 'Update Password' }));
}

beforeEach(() => {
  vi.clearAllMocks();
  h.twoFactor = { isEnabled: false, isLoading: false, isStatusUnknown: false };
  h.history = { attempts: [], successfulSignIns: 0, windowDays: 30, isLoading: false, failed: false };
  h.changePassword.mockResolvedValue({ error: null });
});
afterEach(cleanup);

describe('changing the password', () => {
  it('sends the current password to the server, and never signs in from the browser to check it', async () => {
    show();
    fillPasswordForm('Old-Pass-1', 'New-Pass-22');

    await waitFor(() => expect(h.changePassword).toHaveBeenCalledOnce());
    expect(h.changePassword).toHaveBeenCalledWith({ currentPassword: 'Old-Pass-1', newPassword: 'New-Pass-22' });
    expect(h.signInWithPassword).not.toHaveBeenCalled();
    expect(h.toast.success).toHaveBeenCalledWith(expect.stringMatching(/this one stays signed in/));
  });

  it('asks for a code when two-factor is on, and sends it', async () => {
    h.twoFactor = { isEnabled: true, isLoading: false, isStatusUnknown: false };
    show();
    fireEvent.change(screen.getByLabelText('Enter your current 2FA code to confirm'), { target: { value: '123456' } });
    fillPasswordForm('Old-Pass-1', 'New-Pass-22');

    await waitFor(() => expect(h.changePassword).toHaveBeenCalledOnce());
    expect(h.changePassword).toHaveBeenCalledWith({ currentPassword: 'Old-Pass-1', newPassword: 'New-Pass-22', code: '123456' });
  });

  it('says so when the server rejects the current password', async () => {
    h.changePassword.mockResolvedValue({ error: { message: 'Current password is incorrect.', code: 'invalid_current_password' } });
    show();
    fillPasswordForm('wrong', 'New-Pass-22');

    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('Current password is incorrect'));
    // The failure is on the record; show it.
    expect(h.refetchHistory).toHaveBeenCalled();
  });
});

describe('two-factor status', () => {
  it('shows an unknown status as unknown, with no switch offering to turn it on', () => {
    h.twoFactor = { isEnabled: false, isLoading: false, isStatusUnknown: true };
    show();

    expect(screen.getByText('Could not check whether two-factor authentication is on.')).toBeTruthy();
    expect(screen.getByText('Unknown')).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Retry' })[0]!);
    expect(h.refetchStatus).toHaveBeenCalled();
  });

  it('does not cite US law to a Canadian clinic', () => {
    show();
    expect(document.body.textContent).not.toMatch(/HIPAA/);
  });
});

describe('sign-in history', () => {
  it('shows what the server recorded, failures marked as failures', () => {
    h.history = {
      attempts: [
        { id: 'a1', createdAt: '2026-09-24T13:00:00Z', succeeded: true, reason: null, ipAddress: '203.0.113.7', userAgent: 'Firefox' },
        { id: 'a2', createdAt: '2026-09-24T12:00:00Z', succeeded: false, reason: 'bad_password', ipAddress: '198.51.100.9', userAgent: null },
        { id: 'a3', createdAt: '2026-09-24T11:00:00Z', succeeded: false, reason: 'locked_out', ipAddress: null, userAgent: null },
      ],
      successfulSignIns: 4,
      windowDays: 30,
      isLoading: false,
      failed: false,
    };
    show();

    expect(screen.getByText('Successful Login')).toBeTruthy();
    expect(screen.getByText('Failed sign-in: wrong password')).toBeTruthy();
    expect(screen.getByText('Refused: too many failed attempts')).toBeTruthy();
    expect(screen.getByText(/198\.51\.100\.9/)).toBeTruthy();
    expect(screen.getByText('Completed sign-ins, last 30 days')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
  });

  it('keeps a failed read distinct from an empty history', () => {
    h.history = { attempts: [], successfulSignIns: null, windowDays: 30, isLoading: false, failed: true };
    show();

    expect(screen.getByText('Sign-in history could not be loaded.')).toBeTruthy();
    expect(screen.queryByText('No login history available')).toBeNull();
  });

  it('no longer claims the history is the only record of who signed in', () => {
    show();
    expect(document.body.textContent).not.toMatch(/only record of who has signed in/);
  });
});

describe('deleting the account', () => {
  const openDialog = () => fireEvent.click(screen.getByRole('button', { name: 'Delete My Account' }));

  it('says what is deleted and what is kept, matching what the server does', () => {
    show();
    openDialog();
    const dialog = screen.getByRole('alertdialog');
    for (const line of [
      'Your profile and sign-in',
      'Every patient chart: history, notes (including signed notes), letters, referrals, pre-visit briefs, vitals, prescriptions, lab orders and results, immunizations, appointments, forms and documents',
      'Clinic tools: tasks and handoffs, patient intake reports, results follow-up, form drafts and the blank forms you published',
      'Tasks and reminders, messages, scribe workspaces and phrases, templates and favourites',
      'OHIP claims and batches, EMR hand-off records, fax records, lab interface messages, superbills and patient payments',
      'The files you uploaded: documents, photos and recordings',
    ]) {
      expect(dialog.textContent, line).toContain(line);
    }
    expect(dialog.textContent).toContain('The audit log (who opened or changed records) is kept, as are sign-in records');
    // Referrals and briefs are deleted now (server/src/account/delete.ts); the
    // dialog names only what the deletion still leaves behind.
    expect(dialog.textContent).toContain('Records from tools outside the pilot (care plans, flowsheets');
    expect(dialog.textContent).not.toMatch(/such as referrals/);
    expect(dialog.textContent).toContain('Contact support to have those removed.');
    // It used to promise "all associated data", which was not true.
    expect(dialog.textContent).not.toMatch(/all of your data/);
  });

  async function confirmDeletion(response: { data: unknown; error: unknown }) {
    const { supabase } = await import('@/integrations/supabase/client');
    (supabase.auth.getSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { session: { access_token: 'tok' } } });
    (supabase.functions.invoke as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(response);
    show();
    openDialog();
    fireEvent.change(screen.getByLabelText(/Type DELETE to confirm/), { target: { value: 'DELETE' } });
    fireEvent.change(screen.getByLabelText(/Confirm your password/), { target: { value: 'Pass-word-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete Account Permanently' }));
  }

  it('says so when the account is gone but stored files could not be removed', async () => {
    await confirmDeletion({ data: { success: true, storageCleared: false }, error: null });
    await waitFor(() => expect(h.toast.warning).toHaveBeenCalledWith(expect.stringMatching(/some stored files could not be removed/)));
    expect(h.toast.success).not.toHaveBeenCalled();
  });

  it('reports plain success when everything, files included, was removed', async () => {
    await confirmDeletion({ data: { success: true, storageCleared: true }, error: null });
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Account deleted successfully'));
    expect(h.toast.warning).not.toHaveBeenCalled();
  });
});

describe('for office staff, on the front desk', () => {
  it('leaves out the clinician’s recording settings, and keeps the account’s own security', () => {
    render(<MemoryRouter><SecuritySettingsView clinicalSettings={false} /></MemoryRouter>);
    expect(screen.queryByText('Encounter Recording Retention')).toBeNull();
    expect(screen.queryByText('Recording Retention')).toBeNull();
    expect(screen.getByText('Change Password')).toBeTruthy();
    expect(screen.getAllByText('Two-Factor Authentication').length).toBeGreaterThan(0);
    expect(screen.getByText('Session Timeout')).toBeTruthy();
    cleanup();
    show();
    expect(screen.getByText('Encounter Recording Retention')).toBeTruthy();
  });
});
