// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * The profile screen.
 *
 * Its directory card read the listing with whatever token was to hand and
 * swallowed a failed read, so a listed clinician could see "List me publicly"
 * unchecked — and saving that unlisted them. It also had a second password
 * form with no current-password field, a country nobody could change, account
 * dates that were always a dash, and a link into a setup page that sent the
 * clinician straight back here.
 */

const h = vi.hoisted(() => ({
  fetchOwnListing: vi.fn(),
  saveOwnListing: vi.fn(),
  fetchAccount: vi.fn(),
  setCountry: vi.fn(),
  update: vi.fn(),
  setup: { data: null as null | { status: string } },
  toast: { success: vi.fn(), error: vi.fn() },
  // Stable, as the real provider's is: it holds the user in state.
  auth: { user: { id: 'phys-1', email: 'dr@example.ca' } },
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => h.auth }));
vi.mock('@/hooks/useDemoMode', () => ({ useDemoMode: () => ({ isDemoMode: false }) }));
vi.mock('@/hooks/useCountry', () => ({ useCountry: () => ({ setCountry: h.setCountry }) }));
vi.mock('@/hooks/useScribeOnboarding', () => ({ useScribeOnboarding: () => h.setup }));
vi.mock('@/lib/findCare', () => ({ fetchOwnListing: h.fetchOwnListing, saveOwnListing: h.saveOwnListing }));
vi.mock('@/lib/api/client', () => ({ fetchAccount: h.fetchAccount }));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { full_name: 'Dr. Tremblay', specialty: 'Family Medicine', license_number: 'CPSO-1', country: 'US' },
          }),
        }),
      }),
      update: (row: unknown) => ({ eq: async () => h.update(row) }),
    }),
    auth: { updateUser: vi.fn() },
  },
}));

import { ProfileSettingsView } from './ProfileSettingsView';

const LISTED = {
  listed_publicly: true,
  display_name: 'Dr. Tremblay',
  specialty: 'Family Medicine',
  city: 'Ottawa',
  region: 'ON',
  accepting_new_patients: true,
  contact_url: 'https://example.ca/book',
  bio: '',
};

beforeEach(() => {
  vi.clearAllMocks();
  h.setup = { data: null };
  h.fetchOwnListing.mockResolvedValue(LISTED);
  h.fetchAccount.mockResolvedValue({ data: null, error: null });
  h.update.mockResolvedValue({ error: null });
});
afterEach(cleanup);

describe('directory listing', () => {
  it('blocks saving when the stored listing could not be read', async () => {
    h.fetchOwnListing.mockRejectedValueOnce(new Error('network'));
    render(<ProfileSettingsView />);

    await screen.findByText(/Your directory listing could not be loaded/);
    const save = screen.getByRole('button', { name: 'Save Directory Listing' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(save);
    expect(h.saveOwnListing).not.toHaveBeenCalled();

    // And it can be asked again.
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save Directory Listing' }) as HTMLButtonElement).disabled).toBe(false));
    expect((screen.getByRole('checkbox', { name: 'List me publicly' }) as HTMLButtonElement).getAttribute('data-state')).toBe('checked');
  });

  it('asks for a link, not a phone number, since only a link is accepted', async () => {
    render(<ProfileSettingsView />);
    await screen.findByText('Public contact link (booking page or website)');
    expect(screen.queryByText(/phone/i)).toBeNull();
  });
});

describe('the rest of the profile', () => {
  it('has no password form of its own; Security is the one place', async () => {
    render(<ProfileSettingsView />);
    await screen.findByText('Profile Information');
    expect(screen.queryByText('Change Password')).toBeNull();
    expect(screen.queryByText('Update Password')).toBeNull();
  });

  it('shows when the account was created, from the server', async () => {
    h.fetchAccount.mockResolvedValue({
      data: { id: 'phys-1', email: 'dr@example.ca', user_metadata: {}, created_at: '2026-01-15T12:00:00Z', last_sign_in_at: null },
      error: null,
    });
    render(<ProfileSettingsView />);
    await screen.findByText(new Date('2026-01-15T12:00:00Z').toLocaleDateString());
  });

  it('saves the country with the profile and puts it in force', async () => {
    render(<ProfileSettingsView />);
    await waitFor(() => expect((screen.getByPlaceholderText('Dr. John Smith') as HTMLInputElement).value).toBe('Dr. Tremblay'));

    fireEvent.click(screen.getByRole('button', { name: 'Save Profile' }));

    await waitFor(() => expect(h.update).toHaveBeenCalledWith(expect.objectContaining({ country: 'US' })));
    expect(h.setCountry).toHaveBeenCalledWith('US', false);
  });

  it('does not offer to revisit a setup that is already complete', async () => {
    h.setup = { data: { status: 'completed' } };
    render(<ProfileSettingsView />);
    await screen.findByText('Profile Information');
    expect(screen.queryByText('Revisit scribe setup')).toBeNull();
  });

  it('offers it while setup was skipped', async () => {
    h.setup = { data: { status: 'skipped' } };
    render(<ProfileSettingsView />);
    expect(await screen.findByText('Revisit scribe setup')).toBeTruthy();
  });
});
