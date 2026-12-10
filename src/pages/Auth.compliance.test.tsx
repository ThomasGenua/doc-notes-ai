// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import Auth from './Auth';
import { LanguageProvider } from '@/hooks/useLanguage';
const { signUp, signIn, toast } = vi.hoisted(() => ({ signUp: vi.fn(), signIn: vi.fn(), toast: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, loading: false, signUp, signIn, verifyTwoFactor: vi.fn() }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/lib/api/client', () => ({ api: { billing: { offer: async () => ({ data: { trialDays: 7 } }) }, auth: { getSession: async () => ({ data: { session: null } }) } } }));
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
const mount = (mode = 'signup') => render(<HelmetProvider><MemoryRouter initialEntries={[`/auth?mode=${mode}`]}><LanguageProvider><Auth /></LanguageProvider></MemoryRouter></HelmetProvider>);
beforeEach(() => { vi.clearAllMocks(); signUp.mockResolvedValue({ error: null }); signIn.mockResolvedValue({ error: null }); });
afterEach(cleanup);
function fill() {
  for (const [label, value] of [
    [/Full legal name/i, 'Synthetic Doctor'], [/Specialty/i, 'Family medicine'],
    [/Medical licence or registration number/i, 'SYN123'], [/^Email$/i, 'synthetic@example.test'],
    [/^Password$/i, 'Synthetic123!'], [/Confirm password/i, 'Synthetic123!'],
  ] as const) fireEvent.change(screen.getByLabelText(label, { selector: 'input' }), { target: { value } });
  fireEvent.click(screen.getByRole('checkbox', { name: /I agree to the/i }));
}
const submit = () => fireEvent.submit(screen.getByRole('button', { name: 'Create account' }).closest('form')!);
describe('practice setting at signup', () => {
  it('discards doctor-only metadata when the user chooses Admin staff', async () => {
    mount('signup&type=doctor'); fill();
    fireEvent.click(screen.getByRole('radio', { name: 'Admin staff' }));
    expect(screen.queryByLabelText(/licence|specialty|regulator|practice setting/i)).toBeNull();
    fireEvent.change(screen.getByLabelText('Job title (optional)'), { target: { value: 'Coordinator' } });
    submit();
    await waitFor(() => expect(signUp).toHaveBeenCalledWith('synthetic@example.test', 'Synthetic123!', {
      fullName: 'Synthetic Doctor', country: 'CA', accountType: 'admin_staff', jobTitle: 'Coordinator', organizationName: undefined,
    }));
  });
  it('selects Admin staff directly from its pricing link', () => {
    mount('signup&type=admin_staff');
    expect((screen.getByRole('radio', { name: 'Admin staff' }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByLabelText(/licence|specialty|regulator|practice setting/i)).toBeNull();
  });
  it('requires a practice setting', async () => {
    mount(); fill(); submit();
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(signUp).not.toHaveBeenCalled();
  });
  it('accepts an independent custodian and forwards the answer', async () => {
    mount(); fill(); fireEvent.change(screen.getByLabelText('Practice setting'), { target: { value: 'independent_custodian' } });
    expect(screen.queryByRole('checkbox', { name: /Privacy Officer approval/i })).toBeNull();
    submit();
    await waitFor(() => expect(signUp).toHaveBeenCalledWith('synthetic@example.test', 'Synthetic123!', expect.objectContaining({ practiceSetting: 'independent_custodian', privacyOfficerApproval: false })));
  });
  it('requires the agent acknowledgement and clears it when switching settings', async () => {
    mount(); fill(); fireEvent.change(screen.getByLabelText('Practice setting'), { target: { value: 'institution_agent' } });
    expect(screen.getByText(/Privacy Officer must approve AI scribe use/i)).toBeTruthy();
    submit(); await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(signUp).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Privacy Officer approval/i }));
    fireEvent.change(screen.getByLabelText('Practice setting'), { target: { value: 'independent_custodian' } });
    fireEvent.change(screen.getByLabelText('Practice setting'), { target: { value: 'institution_agent' } });
    expect(screen.getByRole('checkbox', { name: /Privacy Officer approval/i }).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByRole('checkbox', { name: /Privacy Officer approval/i }));
    submit();
    await waitFor(() => expect(signUp).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ practiceSetting: 'institution_agent', privacyOfficerApproval: true })));
  });
  it('does not ask existing accounts at sign-in', async () => {
    mount('signin');
    expect(screen.queryByLabelText('Practice setting')).toBeNull();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'synthetic@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Synthetic123!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(signIn).toHaveBeenCalled());
  });
});
