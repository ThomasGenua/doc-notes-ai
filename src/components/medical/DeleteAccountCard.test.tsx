// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { LanguageProvider } from '@/hooks/useLanguage';

const { account, toast, signOut } = vi.hoisted(() => ({
  account: { closing: vi.fn(), remove: vi.fn() },
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
  signOut: vi.fn(async () => {}),
}));
vi.mock('@/lib/api/client', () => ({ api: { account } }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ signOut }) }));
vi.mock('@/hooks/useTwoFactorAuth', () => ({ useTwoFactorAuth: () => ({ isEnabled: false, isStatusUnknown: false }) }));
import { DeleteAccountCard } from './DeleteAccountCard';

const ok = <T,>(data: T) => ({ data, error: null });
const refused = (code: string | undefined, status: number) => ({ data: null, error: { message: 'server words', code, status } });

let address = '';
function Address() { address = useLocation().pathname; return null; }
async function open(officeStaff = false) {
  render(<LanguageProvider><MemoryRouter initialEntries={['/app']}><DeleteAccountCard officeStaff={officeStaff} /><Address /></MemoryRouter></LanguageProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Delete My Account' }));
  return screen.findByRole('alertdialog');
}
const button = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Delete Account Permanently' }) as HTMLButtonElement;
function fill(dialog: HTMLElement, password = 'secret') {
  fireEvent.change(within(dialog).getByLabelText('Type DELETE to confirm:'), { target: { value: 'DELETE' } });
  fireEvent.change(within(dialog).getByLabelText('Confirm your password:'), { target: { value: password } });
}

beforeEach(() => {
  vi.clearAllMocks();
  account.closing.mockResolvedValue(ok({ paying: false, clinics: [] }));
  account.remove.mockResolvedValue(ok({ success: true, storageCleared: true, subscriptionCancelled: false }));
});
afterEach(cleanup);

describe('deleting the account', () => {
  it('needs the word and a credential, and signs out when it is done', async () => {
    const dialog = await open();
    expect(button(dialog).disabled).toBe(true);
    fill(dialog);
    fireEvent.click(button(dialog));
    await waitFor(() => expect(account.remove).toHaveBeenCalledWith({ password: 'secret', code: '' }));
    await waitFor(() => expect(address).toBe('/'));
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('Account deleted successfully');
  });

  it('says that the subscription stops, before and after', async () => {
    account.closing.mockResolvedValue(ok({ paying: true, clinics: [{ id: 'c1', name: 'Maple Clinic', clinicians: 0, staff: 2 }] }));
    account.remove.mockResolvedValue(ok({ success: true, storageCleared: true, subscriptionCancelled: true }));
    const dialog = await open();
    expect(await within(dialog).findByText('Your subscription is cancelled too, and your card is not charged again.')).toBeTruthy();
    expect(within(dialog).getByText('Maple Clinic closes with your account. Its office staff can no longer open the front desk.')).toBeTruthy();
    fill(dialog);
    fireEvent.click(button(dialog));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Your account is deleted and your subscription is cancelled. Your card will not be charged again.'));
  });

  it('sends an owner with colleagues to hand the clinic over first', async () => {
    account.closing.mockResolvedValue(ok({ paying: true, clinics: [{ id: 'c1', name: 'Maple Clinic', clinicians: 2, staff: 0 }] }));
    const dialog = await open();
    expect((await within(dialog).findByRole('alert')).textContent).toBe('You own Maple Clinic, and other clinicians work in it. On the Subscription screen, make one of them its owner, then delete your account.');
    expect(within(dialog).queryByLabelText('Type DELETE to confirm:')).toBeNull();
    expect(button(dialog).disabled).toBe(true);
  });

  it.each([
    ['bad_password', 401, 'That password is not correct.'],
    ['billing_not_stopped', 502, 'Your subscription could not be cancelled, so nothing was deleted. Try again in a few minutes.'],
    ['rate_limited', 429, 'Too many attempts. Try again in an hour.'],
    [undefined, 500, 'Your account was not deleted. Try again, or contact support.'],
  ])('stays, and says why, when it is refused (%s)', async (code, status, said) => {
    account.remove.mockResolvedValue(refused(code, status));
    const dialog = await open();
    fill(dialog);
    fireEvent.click(button(dialog));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(said);
    expect(signOut).not.toHaveBeenCalled();
    expect(address).toBe('/app');
  });

  it('does not keep what was typed for the next time it is opened', async () => {
    const dialog = await open();
    fill(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Delete My Account' }));
    const again = await screen.findByRole('alertdialog');
    expect((within(again).getByLabelText('Confirm your password:') as HTMLInputElement).value).toBe('');
  });

  it('still says a subscription would stop when it could not ask', async () => {
    account.closing.mockResolvedValue(refused(undefined, 500));
    const dialog = await open();
    expect(await within(dialog).findByText('If you pay for a subscription, it is cancelled too.')).toBeTruthy();
    fill(dialog);
    expect(button(dialog).disabled).toBe(false);
  });

  it('does not tell a receptionist that the clinic’s patients would be deleted', async () => {
    const dialog = await open(true);
    expect(dialog.textContent).toContain('your place in the clinic');
    expect(dialog.textContent).not.toContain('Every patient chart');
    cleanup();
    expect((await open()).textContent).toContain('Every patient chart');
  });
});
