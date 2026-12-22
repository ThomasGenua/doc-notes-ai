// @vitest-environment jsdom
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '@/hooks/useLanguage';
import type { ClinicBilling, ClinicPracticeBilling, FrontDeskClinicianPractice } from '@/lib/api/client';

const { staffCheckout, clinicPortal, clinicianAccess, setClinicianAccess, staffRoster, setStaffActive } = vi.hoisted(() => ({
  staffCheckout: vi.fn(),
  clinicPortal: vi.fn(),
  clinicianAccess: vi.fn(),
  setClinicianAccess: vi.fn(),
  staffRoster: vi.fn(),
  setStaffActive: vi.fn(),
}));
vi.mock('@/lib/api/client', () => ({
  api: { billing: { staffCheckout, clinicPortal }, frontDesk: { clinicianAccess, setClinicianAccess, staffRoster, setStaffActive } },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { OfficeStaffCard } from './OfficeStaffCard';

const render = (element: ReactElement) => rtlRender(element, { wrapper: LanguageProvider });
const STAFF_PLAN = { amount: 49, currency: 'cad', interval: 'month' as const, features: [] };
const practice = (over: Partial<ClinicPracticeBilling> = {}): ClinicPracticeBilling => ({
  id: 'p1', name: 'Maple Clinic', role: 'owner', seatsUsed: 2, subscription: null, portalAvailable: false,
  staff: { seatsUsed: 2, subscription: null }, ...over,
});
const clinic = (over: Partial<ClinicBilling> = {}): ClinicBilling => ({
  plan: null, checkoutAvailable: false, coveredBy: null, practices: [practice()],
  staffPlan: STAFF_PLAN, staffCheckoutAvailable: true, ...over,
});
const clinicianOf = (practices: FrontDeskClinicianPractice[]) =>
  clinicianAccess.mockResolvedValue({ data: { practices, staffSeatsOnSale: true }, error: null });

const staffMember = (userId: string, name: string, covered: boolean, active = true) => ({
  userId, name, email: `${userId}@maple.test`, active, joinedAt: '2026-11-21T15:00:00.000Z',
  seat: active ? { state: covered ? 'covered' : 'over_seats', covered } : null,
});

beforeEach(() => {
  vi.clearAllMocks();
  clinicianOf([]);
  staffRoster.mockResolvedValue({ data: { staff: [] }, error: null });
});
afterEach(cleanup);

it('sells the owner a seat for each office staff member, at the price per staff member', async () => {
  staffCheckout.mockResolvedValue({ data: null, error: { message: 'stand-in' } });
  render(<OfficeStaffCard clinic={clinic()} staffOf={[]} />);
  expect(screen.getByText('CAD 49')).toBeTruthy();
  expect(screen.getByText('per staff member per month')).toBeTruthy();
  // What a seat is, and what staff never see, before anything is bought.
  expect(screen.getByText(/Staff never see notes, recordings, prescriptions or results/)).toBeTruthy();
  const seats = screen.getByLabelText('Seats') as HTMLInputElement;
  expect(seats.value).toBe('2');
  for (const value of ['', '0', '2.5', '501']) {
    fireEvent.change(seats, { target: { value } });
    expect(seats.value).toBe(value);
    const buy = screen.getByRole<HTMLButtonElement>('button', { name: 'Buy office staff seats' });
    expect(buy.disabled).toBe(true);
    fireEvent.click(buy);
    expect(staffCheckout).not.toHaveBeenCalled();
  }
  fireEvent.change(seats, { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Buy office staff seats' }));
  await waitFor(() => expect(staffCheckout).toHaveBeenCalledWith('p1', 3));
});

it('shows bought seats and who they cover, managed in the portal by the owner only', async () => {
  const bought = practice({ portalAvailable: true, staff: { seatsUsed: 3, subscription: { status: 'active', seats: 2, current_period_end: null, cancel_at_period_end: false } } });
  clinicPortal.mockResolvedValue({ data: null, error: { message: 'stand-in' } });
  render(<OfficeStaffCard clinic={clinic({ practices: [bought] })} staffOf={[]} />);
  expect(screen.getByText('Office staff seats: 2 of 2 in use')).toBeTruthy();
  expect(screen.getByText('1 staff members are not covered and cannot use the front desk until seats are added.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Manage clinic billing' }));
  await waitFor(() => expect(clinicPortal).toHaveBeenCalledWith('p1'));
  cleanup();

  render(<OfficeStaffCard clinic={clinic({ practices: [{ ...bought, role: 'admin' }] })} staffOf={[]} />);
  expect(screen.getByText('Only the practice owner can change seats or billing.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Manage clinic billing' })).toBeNull();
});

it('lets a clinician open their own schedule to the front desk, and close it again', async () => {
  clinicianOf([{ id: 'p1', name: 'Maple Clinic', role: 'provider', allowed: false, staffSeats: 1 }]);
  setClinicianAccess.mockResolvedValue({ data: { practiceId: 'p1', allowed: true }, error: null });
  render(<OfficeStaffCard clinic={clinic({ practices: [] })} staffOf={[]} />);
  const toggle = await screen.findByRole('switch', { name: 'Let the office staff of Maple Clinic run my schedule' });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(screen.getByText(/Never your notes, recordings, prescriptions or results/)).toBeTruthy();
  fireEvent.click(toggle);
  await waitFor(() => expect(setClinicianAccess).toHaveBeenCalledWith('p1', true));
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));

  setClinicianAccess.mockResolvedValue({ data: { practiceId: 'p1', allowed: false }, error: null });
  fireEvent.click(toggle);
  await waitFor(() => expect(setClinicianAccess).toHaveBeenLastCalledWith('p1', false));
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'));
});

it('keeps the switch where it was when the change is refused', async () => {
  clinicianOf([{ id: 'p1', name: 'Maple Clinic', role: 'provider', allowed: false, staffSeats: 1 }]);
  setClinicianAccess.mockResolvedValue({ data: null, error: { message: 'You are not a clinician in that practice.' } });
  render(<OfficeStaffCard clinic={clinic({ practices: [] })} staffOf={[]} />);
  const toggle = await screen.findByRole('switch');
  fireEvent.click(toggle);
  await waitFor(() => expect(setClinicianAccess).toHaveBeenCalled());
  expect(toggle.getAttribute('aria-checked')).toBe('false');
});

it('tells a staff member whether their seat is covered, and opens the front desk when it is', () => {
  render(<OfficeStaffCard clinic={clinic({ practices: [] })} staffOf={[{ practiceId: 'p1', practiceName: 'Maple Clinic', state: 'covered', covered: true }]} />);
  expect(screen.getByText('Your front desk seat is covered by the clinic.')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Open the front desk' }).getAttribute('href')).toBe('/front-desk');
  cleanup();

  render(<OfficeStaffCard clinic={clinic({ practices: [] })} staffOf={[{ practiceId: 'p1', practiceName: 'Maple Clinic', state: 'no_plan', covered: false }]} />);
  expect(screen.getByText('Your clinic has not added an office staff seat for you yet. Ask the practice owner to add one.')).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Open the front desk' })).toBeNull();
});

it('says nothing where staff seats are not sold and nobody has any', async () => {
  const { container } = render(<OfficeStaffCard clinic={clinic({ staffPlan: null, practices: [practice()] })} staffOf={[]} />);
  await waitFor(() => expect(clinicianAccess).toHaveBeenCalled());
  expect(container.textContent).toBe('');
});

it('lists the office staff for the owner, and the seat counts follow a removal', async () => {
  const bought = practice({ portalAvailable: true, staff: { seatsUsed: 3, subscription: { status: 'active', seats: 2, current_period_end: null, cancel_at_period_end: false } } });
  staffRoster.mockResolvedValue({ data: { staff: [staffMember('rosa', 'Rosa Delgado', true), staffMember('sam', 'Sam Nguyen', true), staffMember('lee', 'Lee Park', false)] }, error: null });
  setStaffActive.mockResolvedValue({ data: { staff: [staffMember('sam', 'Sam Nguyen', true), staffMember('lee', 'Lee Park', true), staffMember('rosa', 'Rosa Delgado', false, false)] }, error: null });
  render(<OfficeStaffCard clinic={clinic({ practices: [bought] })} staffOf={[]} />);
  expect(await screen.findByText('Lee Park')).toBeTruthy();
  expect(screen.getByText('1 staff members are not covered and cannot use the front desk until seats are added.')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Remove Rosa Delgado' }));
  fireEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
  await waitFor(() => expect(setStaffActive).toHaveBeenCalledWith('p1', 'rosa', false));
  expect(await screen.findByText('Former office staff')).toBeTruthy();
  expect(screen.getByText('Office staff seats: 2 of 2 in use')).toBeTruthy();
  expect(screen.queryByText(/staff members are not covered/)).toBeNull();
});
