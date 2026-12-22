// @vitest-environment jsdom
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '@/hooks/useLanguage';
import type { ClinicBilling, ClinicPracticeBilling } from '@/lib/api/client';

const { clinicCheckout, clinicPortal } = vi.hoisted(() => ({ clinicCheckout: vi.fn(), clinicPortal: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { billing: { clinicCheckout, clinicPortal } } }));
import { ClinicPlanCard } from './ClinicPlanCard';

const render = (element: ReactElement) => rtlRender(element, { wrapper: LanguageProvider });
// Migration 0115 sets clinic_monthly to 7900 cents.
const PLAN = { amount: 79, currency: 'cad', interval: 'month' as const, features: [] };
const practice = (over: Partial<ClinicPracticeBilling> = {}): ClinicPracticeBilling =>
  ({ id: 'p1', name: 'Maple Clinic', role: 'owner', seatsUsed: 3, subscription: null, portalAvailable: false, ...over });
const billing = (over: Partial<ClinicBilling> = {}): ClinicBilling =>
  ({ plan: PLAN, checkoutAvailable: true, coveredBy: null, practices: [practice()], ...over });

beforeEach(() => vi.clearAllMocks());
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
