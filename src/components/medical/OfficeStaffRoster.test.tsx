// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '@/hooks/useLanguage';
import type { FrontDeskStaffMember } from '@/lib/api/client';

const { desk, toast } = vi.hoisted(() => ({
  desk: { staffRoster: vi.fn(), setStaffActive: vi.fn(), setStaffTwoFactorRequirement: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/api/client', () => ({ api: { frontDesk: desk } }));
vi.mock('sonner', () => ({ toast }));
import { OfficeStaffRoster } from './OfficeStaffRoster';

const member = (over: Partial<FrontDeskStaffMember>): FrontDeskStaffMember => ({
  userId: 'u-rosa', name: 'Rosa Delgado', email: 'rosa@maple.test', active: true, joinedAt: '2026-11-21T15:00:00.000Z',
  seat: { state: 'covered', covered: true }, ...over,
});
const ROSA = member({});
const SAM = member({ userId: 'u-sam', name: 'Sam Nguyen', email: 'sam@maple.test', joinedAt: '2026-11-28T15:00:00.000Z', seat: { state: 'over_seats', covered: false } });
const ALEX = member({ userId: 'u-alex', name: 'Alex Gone', email: 'alex@maple.test', active: false, seat: null });
const onRoster = vi.fn();
const open = () => render(<LanguageProvider><OfficeStaffRoster practiceId="p1" practiceName="Maple Clinic" onRoster={onRoster} /></LanguageProvider>);
const roster = (staff: FrontDeskStaffMember[]) => ({ data: { staff }, error: null });

beforeEach(() => {
  vi.clearAllMocks();
  desk.staffRoster.mockResolvedValue(roster([ROSA, SAM, ALEX]));
});
afterEach(cleanup);

describe('the office staff list, for the owner and admins', () => {
  it('lists the staff in the order the seats cover them, and former staff apart', async () => {
    open();
    const current = await screen.findByRole('region', { name: 'Office staff of Maple Clinic' });
    const rows = within(current).getAllByRole('listitem');
    expect(rows.map((row) => within(row).getByText(/Delgado|Nguyen/).textContent)).toEqual(['Rosa Delgado', 'Sam Nguyen']);
    expect(within(rows[0]!).getByText('Seat covered')).toBeTruthy();
    expect(within(rows[0]!).getByText('Joined November 21, 2026')).toBeTruthy();
    expect(within(rows[1]!).getByText('No seat')).toBeTruthy();
    const former = screen.getByRole('region', { name: 'Former office staff of Maple Clinic' });
    expect(within(former).getByText('Alex Gone')).toBeTruthy();
    expect(within(former).getByRole('button', { name: 'Restore Alex Gone' })).toBeTruthy();
    expect(desk.staffRoster).toHaveBeenCalledWith('p1');
    expect(onRoster).toHaveBeenCalledWith([ROSA, SAM, ALEX]);
  });

  it('removes a staff member only after asking, and shows the list as it now is', async () => {
    const after = [{ ...SAM, seat: { state: 'covered' as const, covered: true } }, { ...ROSA, active: false, seat: null }, ALEX];
    desk.setStaffActive.mockResolvedValue(roster(after));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Rosa Delgado' }));
    expect(desk.setStaffActive).not.toHaveBeenCalled();
    expect(screen.getByText('Remove Rosa Delgado from the front desk of Maple Clinic? They lose it at once. What they booked and changed stays in each clinician’s audit log.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/They lose it at once/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Rosa Delgado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
    await waitFor(() => expect(desk.setStaffActive).toHaveBeenCalledWith('p1', 'u-rosa', false));
    expect(toast.success).toHaveBeenCalledWith('Rosa Delgado no longer has the front desk. If you do not need their seat, change the number of seats in Manage clinic billing.');
    const former = await screen.findByRole('region', { name: 'Former office staff of Maple Clinic' });
    expect(within(former).getByText('Rosa Delgado')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Office staff of Maple Clinic' })).getByText('Seat covered')).toBeTruthy();
    expect(onRoster).toHaveBeenLastCalledWith(after);
  });

  it('restores a former staff member only after saying they join the back of the line', async () => {
    desk.setStaffActive.mockResolvedValue(roster([ROSA, SAM, { ...ALEX, active: true, seat: { state: 'over_seats', covered: false } }]));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Restore Alex Gone' }));
    expect(screen.getByText('Restore Alex Gone to the front desk of Maple Clinic? They join the back of the line for a seat.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, restore' }));
    await waitFor(() => expect(desk.setStaffActive).toHaveBeenCalledWith('p1', 'u-alex', true));
    expect(toast.success).toHaveBeenCalledWith('Alex Gone is office staff again, after the others in line for a seat.');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Former office staff of Maple Clinic' })).toBeNull());
  });

  it('keeps the list as it was when a change is refused', async () => {
    desk.setStaffActive.mockResolvedValue({ data: null, error: { message: 'refused', code: 'practice_not_managed' } });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Rosa Delgado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('That change was not saved.'));
    expect(screen.getByRole('button', { name: 'Yes, remove' })).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Office staff of Maple Clinic' })).getByText('Rosa Delgado')).toBeTruthy();
  });

  it('says so when the list cannot be read, and tries again', async () => {
    desk.staffRoster.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    open();
    expect((await screen.findByRole('alert')).textContent).toBe('The office staff list could not be loaded.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Rosa Delgado')).toBeTruthy();
  });

  it('says how staff join when there are none yet', async () => {
    desk.staffRoster.mockResolvedValue(roster([]));
    open();
    expect(await screen.findByText('No office staff yet. Invite them under Clinic invitations on the dashboard, with the role Staff.')).toBeTruthy();
  });
});

describe('two-factor at the front desk, as the owner sets it', () => {
  const withTwoFactor = { ...ROSA, twoFactor: true };
  const withoutTwoFactor = { ...SAM, twoFactor: false };
  const rule = (requireTwoFactor: boolean, staff = [withTwoFactor, withoutTwoFactor]) => ({ data: { staff, requireTwoFactor }, error: null });

  it('marks who has two-factor on, with the clinic’s rule off until it is turned on', async () => {
    desk.staffRoster.mockResolvedValue(rule(false));
    open();
    const current = await screen.findByRole('region', { name: 'Office staff of Maple Clinic' });
    const [rosa, sam] = within(current).getAllByRole('listitem');
    expect(within(rosa!).getByText('Two-factor on')).toBeTruthy();
    expect(within(sam!).getByText('Two-factor off')).toBeTruthy();
    const toggle = screen.getByRole('switch', { name: 'Require two-factor authentication for office staff' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByText('Kept off the front desk until they turn on two-factor authentication.')).toBeNull();
  });

  it('asks first when requiring it would keep somebody off the desk, then says who', async () => {
    desk.staffRoster.mockResolvedValue(rule(false));
    desk.setStaffTwoFactorRequirement.mockResolvedValue(rule(true));
    open();
    const toggle = await screen.findByRole('switch', { name: 'Require two-factor authentication for office staff' });
    fireEvent.click(toggle);
    expect(desk.setStaffTwoFactorRequirement).not.toHaveBeenCalled();
    expect(screen.getByText('1 of your office staff have not turned on two-factor authentication. They will be kept off the front desk until they do. Require it now?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/Require it now\?/)).toBeNull();

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, require it' }));
    await waitFor(() => expect(desk.setStaffTwoFactorRequirement).toHaveBeenCalledWith('p1', true));
    expect(toast.success).toHaveBeenCalledWith('Two-factor authentication is now required at the front desk of Maple Clinic.');
    expect(await screen.findByText('Kept off the front desk until they turn on two-factor authentication.')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Require two-factor authentication for office staff' }).getAttribute('aria-checked')).toBe('true');
  });

  it('turns it on at once when everybody has two-factor, and off again at once', async () => {
    desk.staffRoster.mockResolvedValue(rule(false, [withTwoFactor]));
    desk.setStaffTwoFactorRequirement.mockResolvedValueOnce(rule(true, [withTwoFactor])).mockResolvedValueOnce(rule(false, [withTwoFactor]));
    open();
    fireEvent.click(await screen.findByRole('switch', { name: 'Require two-factor authentication for office staff' }));
    await waitFor(() => expect(desk.setStaffTwoFactorRequirement).toHaveBeenCalledWith('p1', true));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Require two-factor authentication for office staff' }).getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(screen.getByRole('switch', { name: 'Require two-factor authentication for office staff' }));
    await waitFor(() => expect(desk.setStaffTwoFactorRequirement).toHaveBeenLastCalledWith('p1', false));
    expect(toast.success).toHaveBeenLastCalledWith('Two-factor authentication is each staff member’s choice again at Maple Clinic.');
  });

  it('keeps the rule as it was when the change is refused', async () => {
    desk.staffRoster.mockResolvedValue(rule(false, [withTwoFactor]));
    desk.setStaffTwoFactorRequirement.mockResolvedValue({ data: null, error: { message: 'refused', code: 'practice_not_managed' } });
    open();
    fireEvent.click(await screen.findByRole('switch', { name: 'Require two-factor authentication for office staff' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('That change was not saved.'));
    expect(screen.getByRole('switch', { name: 'Require two-factor authentication for office staff' }).getAttribute('aria-checked')).toBe('false');
  });
});
