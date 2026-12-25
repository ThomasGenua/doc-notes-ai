// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '@/hooks/useLanguage';
import type { ClinicClinician } from '@/lib/api/client';

const { billing, toast, twoFactor } = vi.hoisted(() => ({
  billing: { clinicians: vi.fn(), setClinicianActive: vi.fn(), makeClinicOwner: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
  twoFactor: { isEnabled: false, isStatusUnknown: false },
}));
vi.mock('@/lib/api/client', () => ({ api: { billing } }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/useTwoFactorAuth', () => ({ useTwoFactorAuth: () => twoFactor }));
import { ClinicianRoster } from './ClinicianRoster';

const person = (over: Partial<ClinicClinician>): ClinicClinician => ({
  userId: 'u', name: 'Somebody', email: 'somebody@clinic.test', role: 'provider', active: true,
  joinedAt: '2026-10-01T12:00:00.000Z', covered: true, changeable: true, ...over,
});
const OWNER = person({ userId: 'own', name: 'Olive Owner', role: 'owner', changeable: false });
const PAT = person({ userId: 'pat', name: 'Pat Provider' });
const LEE = person({ userId: 'lee', name: 'Lee Late', covered: false });
const ok = (clinicians: ClinicClinician[]) => ({ data: { clinicians }, error: null });
const refused = (code: string, status = 400) => ({ data: null, error: { message: 'server words', code, status } });

const onRoster = vi.fn();
const onHandedOver = vi.fn();
const show = (props: Partial<Parameters<typeof ClinicianRoster>[0]> = {}) => render(
  <LanguageProvider>
    <ClinicianRoster practiceId="p1" practiceName="Maple Clinic" isOwner hasOthers onRoster={onRoster} onHandedOver={onHandedOver} {...props} />
  </LanguageProvider>,
);
const rowOf = async (name: string) => (await screen.findByText(name)).closest('li') as HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  twoFactor.isEnabled = false;
  billing.clinicians.mockResolvedValue(ok([OWNER, PAT, LEE]));
});
afterEach(cleanup);

describe('the clinicians of a clinic', () => {
  it('shows who the seats reach, and offers nothing on the owner', async () => {
    show();
    expect((await rowOf('Olive Owner')).textContent).toContain('Clinic owner');
    expect(within(await rowOf('Olive Owner')).queryAllByRole('button')).toEqual([]);
    expect((await rowOf('Pat Provider')).textContent).toContain('Seat covered');
    expect((await rowOf('Lee Late')).textContent).toContain('No seat');
    expect(onRoster).toHaveBeenCalledWith([OWNER, PAT, LEE]);
  });

  it('is not there for a clinic of one, and is quiet when that could not be read', async () => {
    billing.clinicians.mockResolvedValue(ok([OWNER]));
    const { container } = show({ hasOthers: false });
    await waitFor(() => expect(onRoster).toHaveBeenCalled());
    expect(container.textContent).toBe('');
    cleanup();
    billing.clinicians.mockResolvedValue(refused('', 500));
    const failed = show({ hasOthers: false });
    await waitFor(() => expect(billing.clinicians).toHaveBeenCalledTimes(2));
    expect(failed.container.textContent).toBe('');
    cleanup();
    show({ hasOthers: true });
    expect((await screen.findByRole('alert')).textContent).toBe('The list of clinicians could not be loaded.');
  });

  it('asks before removing one who has left, and says what to do with the seat', async () => {
    billing.setClinicianActive.mockResolvedValue(ok([OWNER, { ...LEE, covered: true }, { ...PAT, active: false, covered: null }]));
    show();
    fireEvent.click(within(await rowOf('Pat Provider')).getByRole('button', { name: 'Remove Pat Provider' }));
    expect((await rowOf('Pat Provider')).textContent).toContain('They keep their account, charts and notes');
    expect(billing.setClinicianActive).not.toHaveBeenCalled();
    fireEvent.click(within(await rowOf('Pat Provider')).getByRole('button', { name: 'Yes, remove' }));
    await waitFor(() => expect(billing.setClinicianActive).toHaveBeenCalledWith('p1', 'pat', false));
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('If you do not need their seat'));
    const former = await screen.findByRole('region', { name: 'Former clinicians of Maple Clinic' });
    expect(within(former).getByRole('button', { name: 'Restore Pat Provider' })).toBeTruthy();
    // Somebody who has left cannot be given the clinic.
    expect(within(former).queryByRole('button', { name: 'Make Pat Provider the owner' })).toBeNull();
  });

  it('hands the clinic over with the owner’s password, and has the screen ask again what is theirs', async () => {
    billing.makeClinicOwner.mockResolvedValueOnce(refused('bad_password', 401)).mockResolvedValueOnce(ok([PAT, OWNER]));
    show();
    fireEvent.click(within(await rowOf('Pat Provider')).getByRole('button', { name: 'Make Pat Provider the owner' }));
    const row = await rowOf('Pat Provider');
    expect(row.textContent).toContain('only they can hand it back');
    expect(row.textContent).toContain('keeps charging the card on file');
    const submit = within(row).getByRole('button', { name: 'Yes, hand it over' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(row).getByLabelText('Confirm your password:'), { target: { value: 'wrong' } });
    fireEvent.click(submit);
    expect((await within(row).findByRole('alert')).textContent).toBe('That password is not correct.');
    expect(onHandedOver).not.toHaveBeenCalled();

    fireEvent.change(within(row).getByLabelText('Confirm your password:'), { target: { value: 'right' } });
    fireEvent.click(submit);
    await waitFor(() => expect(onHandedOver).toHaveBeenCalledTimes(1));
    expect(billing.makeClinicOwner).toHaveBeenLastCalledWith('p1', 'pat', { password: 'right', code: '' });
  });

  it('removes and restores a colleague without promising seats at an unsubscribed clinic', async () => {
    const owner = { ...OWNER, covered: null };
    const colleague = { ...PAT, covered: null };
    billing.clinicians.mockResolvedValue(ok([owner, colleague]));
    billing.setClinicianActive
      .mockResolvedValueOnce(ok([owner, { ...colleague, active: false }]))
      .mockResolvedValueOnce(ok([owner, colleague]));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Pat Provider' }));
    expect(screen.getByText(/front desk loses access/).textContent).not.toMatch(/seat/i);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore Pat Provider' }));
    expect(toast.success).toHaveBeenLastCalledWith('Pat Provider is no longer in Maple Clinic.');
    expect(screen.getByText('Restore Pat Provider to Maple Clinic?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, restore' }));
    expect(await screen.findByRole('button', { name: 'Remove Pat Provider' })).toBeTruthy();
    expect(toast.success).toHaveBeenLastCalledWith('Pat Provider is in Maple Clinic again.');
    expect(billing.setClinicianActive).toHaveBeenLastCalledWith('p1', 'pat', true);
  });

  it('asks for a code as well where two-factor is on', async () => {
    twoFactor.isEnabled = true;
    show();
    fireEvent.click(within(await rowOf('Pat Provider')).getByRole('button', { name: 'Make Pat Provider the owner' }));
    expect(within(await rowOf('Pat Provider')).getByLabelText('Authenticator code, or a backup code:')).toBeTruthy();
  });

  it('gives an admin no way to hand over a clinic that is not theirs', async () => {
    billing.clinicians.mockResolvedValue(ok([OWNER, person({ userId: 'me', name: 'Ada Admin', role: 'admin', changeable: false }), PAT]));
    show({ isOwner: false });
    expect(within(await rowOf('Ada Admin')).queryAllByRole('button')).toEqual([]);
    expect(within(await rowOf('Pat Provider')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Remove']);
  });
});
