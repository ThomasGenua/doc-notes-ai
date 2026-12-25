// @vitest-environment jsdom
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '@/hooks/useLanguage';
import type { ClinicBilling, ClinicPracticeBilling } from '@/lib/api/client';

const { clinicCheckout, clinicPortal, clinicians, makeClinicOwner } = vi.hoisted(() => ({
  clinicCheckout: vi.fn(), clinicPortal: vi.fn(), clinicians: vi.fn(), makeClinicOwner: vi.fn(),
}));
vi.mock('@/lib/api/client', () => ({ api: { billing: { clinicCheckout, clinicPortal, clinicians, makeClinicOwner } } }));
vi.mock('@/hooks/useTwoFactorAuth', () => ({ useTwoFactorAuth: () => ({ isEnabled: true, isStatusUnknown: false }) }));
import { ClinicPlanCard } from './ClinicPlanCard';

const render = (element: ReactElement) => rtlRender(element, { wrapper: LanguageProvider });
// Migration 0115 sets clinic_monthly to 7900 cents.
const PLAN = { amount: 79, currency: 'cad', interval: 'month' as const, features: [] };
const practice = (over: Partial<ClinicPracticeBilling> = {}): ClinicPracticeBilling =>
  ({ id: 'p1', name: 'Maple Clinic', role: 'owner', seatsUsed: 3, subscription: null, portalAvailable: false, ...over });
const billing = (over: Partial<ClinicBilling> = {}): ClinicBilling =>
  ({ plan: PLAN, checkoutAvailable: true, coveredBy: null, practices: [practice()], ...over });

beforeEach(() => {
  vi.clearAllMocks();
  clinicians.mockResolvedValue({ data: null, error: { message: 'unavailable' } });
});
afterEach(cleanup);

it('lets the owner buy a seat for each clinician the practice has', async () => {
  clinicCheckout.mockResolvedValue({ data: null, error: { message: 'stand-in' } });
  render(<ClinicPlanCard clinic={billing()} />);
  expect(screen.getByText('CAD 79')).toBeTruthy();
  const seats = screen.getByLabelText('Seats') as HTMLInputElement;
  expect(seats.value).toBe('3');
  for (const value of ['', '0', '-1', '1.5', '501']) {
    fireEvent.change(seats, { target: { value } });
    expect(seats.value).toBe(value);
    expect(seats.getAttribute('aria-invalid')).toBe('true');
    const buy = screen.getByRole<HTMLButtonElement>('button', { name: 'Buy clinic plan' });
    expect(buy.disabled).toBe(true);
    fireEvent.click(buy);
    expect(clinicCheckout).not.toHaveBeenCalled();
  }
  fireEvent.change(seats, { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Buy clinic plan' }));
  await waitFor(() => expect(clinicCheckout).toHaveBeenCalledWith('p1', 5));
});

it('does not offer an admin the purchase, nor anyone checkout that is not set up', () => {
  render(<ClinicPlanCard clinic={billing({ practices: [practice({ role: 'admin' })] })} />);
  expect(screen.getByText('Only the practice owner can buy the clinic plan.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Buy clinic plan' })).toBeNull();
  cleanup();
  render(<ClinicPlanCard clinic={billing({ checkoutAvailable: false })} />);
  expect((screen.getByRole('button', { name: 'Buy clinic plan' }) as HTMLButtonElement).disabled).toBe(true);
});

it('shows seats in use, says who is not covered, and sends the owner to the portal for seats', async () => {
  clinicPortal.mockResolvedValue({ data: null, error: { message: 'stand-in' } });
  const subscription = { status: 'active', seats: 2, current_period_end: null, cancel_at_period_end: false };
  render(<ClinicPlanCard clinic={billing({ practices: [practice({ subscription, portalAvailable: true })] })} />);
  expect(screen.getByText('Seats: 2 of 2 in use')).toBeTruthy();
  expect(screen.getByText(/1 clinicians in this practice are not covered/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Manage clinic billing' }));
  await waitFor(() => expect(clinicPortal).toHaveBeenCalledWith('p1'));
});

it('tells a clinician which clinic covers them', () => {
  render(<ClinicPlanCard clinic={billing({ coveredBy: 'Maple Clinic', practices: [] })} />);
  expect(screen.getByText('Your notes are covered by the clinic plan of Maple Clinic.')).toBeTruthy();
});

it.each([false, true])('keeps handover available without a clinician plan or a price (staff subscription: %s)', async staff => {
  const member = { active: true, joinedAt: '2026-09-01T12:00:00Z', covered: null };
  clinicians.mockResolvedValue({ data: { clinicians: [
    { ...member, userId: 'own', role: 'owner', name: 'Olive Owner', email: 'owner@example.test', changeable: false },
    { ...member, userId: 'pat', role: 'provider', name: 'Pat Provider', email: 'pat@example.test', changeable: true },
  ] }, error: null });
  makeClinicOwner.mockResolvedValue({ data: { clinicians: [] }, error: null });
  const onChanged = vi.fn();
  const managed = practice({ plan: null, seatsUsed: 2, staff: {
    seatsUsed: staff ? 1 : 0,
    subscription: staff ? { status: 'active', seats: 1, current_period_end: null, cancel_at_period_end: false } : null,
  } });
  render(<ClinicPlanCard clinic={billing({ plan: null, checkoutAvailable: false, practices: [managed] })} onChanged={onChanged} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Make Pat Provider the owner' }));
  expect(screen.queryByRole('button', { name: 'Buy clinic plan' })).toBeNull();
  expect(screen.queryByText(/in the order the seats cover them/)).toBeNull();
  expect(Boolean(screen.queryByText(/keeps charging the card/))).toBe(staff);
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Yes, hand it over' });
  expect(submit.disabled).toBe(true);
  expect(makeClinicOwner).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Confirm your password/), { target: { value: 'synthetic' } });
  fireEvent.change(screen.getByLabelText(/Authenticator code/), { target: { value: '123456' } });
  fireEvent.click(submit);
  await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  expect(makeClinicOwner).toHaveBeenCalledWith('p1', 'pat', { password: 'synthetic', code: '123456' });
  expect(clinicCheckout).not.toHaveBeenCalled();
});

it('does not show a clinic card to someone with no clinic, coverage or price', () => {
  const { container } = render(<ClinicPlanCard clinic={billing({ plan: null, practices: [], checkoutAvailable: false })} />);
  expect(container.textContent).toBe('');
  expect(clinicians).not.toHaveBeenCalled();
});
