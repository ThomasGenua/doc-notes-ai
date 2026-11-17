// @vitest-environment jsdom
import { LanguageProvider } from '@/hooks/useLanguage';
import type { ReactElement } from 'react';
const render = (element: ReactElement) => rtlRender(element, { wrapper: LanguageProvider });
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';

const { rpc, from, profile, memberships, user } = vi.hoisted(() => ({
  rpc: vi.fn(), from: vi.fn(), profile: vi.fn(), memberships: vi.fn(),
  user: { id: 'clinician-a', user_metadata: { full_name: 'A. Clinician', country: 'CA' } },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc, from } }));
vi.mock('./MicrophoneSetup', () => ({ MicrophoneSetup: () => <div>Local microphone check</div> }));
import { OnboardingWizard } from './OnboardingWizard';
import { uiMessage } from '@/lib/uiMessages';

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  profile.mockResolvedValue({ data: { full_name: 'Existing Clinician', country: 'CA', note_style_length: 'brief' }, error: null });
  memberships.mockResolvedValue({ data: [], error: null });
  from.mockImplementation((table: string) => {
    if (!['profiles', 'practice_members'].includes(table)) throw new Error(`Clinical table touched: ${table}`);
    const query = { select: () => query, eq: () => query, maybeSingle: profile, limit: memberships };
    return query;
  });
  rpc.mockResolvedValue({ data: { scribe_v1: { version: 1, status: 'completed' } }, error: null });
});
afterEach(cleanup);

it('loads existing preferences and saves account setup in one checked transaction', async () => {
  const done = vi.fn(); render(<OnboardingWizard onComplete={done} />);
  expect((await screen.findByLabelText('Clinician name') as HTMLInputElement).value).toBe('Existing Clinician');
  expect((screen.getByLabelText('Length') as HTMLSelectElement).value).toBe('brief');
  expect(screen.queryByLabelText('Practice NPI (optional)')).toBeNull();
  expect((screen.getByRole('button', { name: 'Save setup' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.change(screen.getByLabelText('New practice name (optional)'), { target: { value: 'My Clinic' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(rpc).toHaveBeenCalledWith('complete_scribe_setup', expect.objectContaining({ p_full_name: 'Existing Clinician', p_note_length: 'brief', p_practice_name: 'My Clinic', p_npi: null }));
  expect(from.mock.calls.map(([table]) => table)).toEqual(['profiles', 'practice_members']);
});

it('does not mark a failed save complete, retains entries, and retries the same request', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { message: 'lost connection' } });
  const done = vi.fn(); render(<OnboardingWizard onComplete={done} />);
  await screen.findByLabelText('Clinician name');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.change(screen.getByLabelText('New practice name (optional)'), { target: { value: 'Keep This Clinic' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));
  await screen.findByRole('alert'); expect(done).not.toHaveBeenCalled();
  expect((screen.getByLabelText('New practice name (optional)') as HTMLInputElement).value).toBe('Keep This Clinic');
  fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
});

it('keeps a read failure distinct from a blank profile and can retry', async () => {
  profile.mockResolvedValueOnce({ data: null, error: { message: '503' } });
  render(<OnboardingWizard onComplete={vi.fn()} />);
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: 'Save setup' })).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Retry loading settings' }));
  await screen.findByLabelText('Clinician name');
});

it('persists skipped separately without creating a practice or saving default profile fields', async () => {
  rpc.mockResolvedValueOnce({ data: { scribe_v1: { version: 1, status: 'skipped' } }, error: null });
  const done = vi.fn(); render(<OnboardingWizard onComplete={done} />);
  await screen.findByLabelText('Clinician name');
  fireEvent.click(screen.getByRole('button', { name: 'Skip setup for now' }));
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(rpc).toHaveBeenCalledWith('complete_scribe_setup', { p_skip: true });
});

it('does not offer to create another practice for an existing member', async () => {
  memberships.mockResolvedValueOnce({ data: [{ id: 'membership' }], error: null });
  render(<OnboardingWizard onComplete={vi.fn()} />);
  await screen.findByText('Your existing practice membership will be kept.');
  expect(screen.queryByLabelText('New practice name (optional)')).toBeNull();
});

it('changes interface language without reloading settings, losing input, or saving preferences', async () => {
  render(<OnboardingWizard onComplete={vi.fn()} />);
  fireEvent.change(await screen.findByLabelText('Clinician name'), { target: { value: 'Keep My Name' } });
  const readsBefore = from.mock.calls.length;
  fireEvent.change(screen.getByLabelText('Interface language'), { target: { value: 'es' } });
  expect((screen.getByLabelText(uiMessage('es', 'Clinician name')) as HTMLInputElement).value).toBe('Keep My Name');
  expect(screen.getByText(uiMessage('es', 'Make the scribe yours'))).toBeTruthy();
  expect(from).toHaveBeenCalledTimes(readsBefore);
  expect(rpc).not.toHaveBeenCalled();
});

it('names the account region in words and says what the practice name is for', async () => {
  render(<OnboardingWizard onComplete={vi.fn()} />);
  await screen.findByLabelText('Clinician name');
  // It printed the code: "Account region: CA."
  expect(screen.getByText(/Account region: Canada\./)).toBeTruthy();
  expect(screen.queryByText(/Account region: CA\b/)).toBeNull();
  // The name is what colleagues are invited to and what a clinic plan is bought for;
  // somebody a clinic invited joins it instead of creating another.
  expect(screen.getByText(/If a clinic invited you, leave it blank and accept the invitation on the dashboard\./)).toBeTruthy();

  cleanup();
  profile.mockResolvedValue({ data: { full_name: 'Existing Clinician', country: 'US' }, error: null });
  render(<OnboardingWizard onComplete={vi.fn()} />);
  expect(await screen.findByText(/Account region: United States\./)).toBeTruthy();
});
