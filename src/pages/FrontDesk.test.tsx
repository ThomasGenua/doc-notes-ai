// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '@/hooks/useLanguage';
import type { FrontDeskInvitation, FrontDeskOverview, FrontDeskPatient, FrontDeskVisit } from '@/lib/api/client';
import { forgetPendingInvitation, pendingInvitationId } from '@/lib/pendingInvitation';

const { desk, auth } = vi.hoisted(() => ({
  desk: {
    overview: vi.fn(),
    schedule: vi.fn(),
    findPatients: vi.fn(),
    registerPatient: vi.fn(),
    updateContact: vi.fn(),
    bookVisit: vi.fn(),
    changeVisit: vi.fn(),
    account: vi.fn(),
    answerInvitation: vi.fn(),
  },
  auth: { user: { id: 'staff-1', email: 'desk@example.test' } as { id: string; email: string } | null, loading: false, signOut: vi.fn() },
}));
vi.mock('@/lib/api/client', () => ({ api: { frontDesk: desk } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/components/LanguageToggle', () => ({ LanguageToggle: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/auth/IdleSignOut', () => ({ IdleSignOut: () => <p>idle sign-out armed</p> }));
vi.mock('@/components/medical/SecuritySettingsView', () => ({
  SecuritySettingsView: ({ clinicalSettings }: { clinicalSettings?: boolean }) => <p>account security, clinician settings {String(clinicalSettings)}</p>,
}));
import { toast } from 'sonner';
import { clinicAppointmentTime } from '@/lib/clinicTime';
import FrontDesk from './FrontDesk';

const ok = <T,>(data: T) => ({ data, error: null });
const refused = (message: string, code?: string) => ({ data: null, error: { message, code } });

const OVERVIEW: FrontDeskOverview = {
  practices: [{ id: 'p1', name: 'Maple Clinic', state: 'covered', covered: true }],
  practice: { id: 'p1', name: 'Maple Clinic', state: 'covered', covered: true },
  clinicians: [{ id: 'dr-a', name: 'Dr. Ada Shown' }, { id: 'dr-b', name: 'Dr. Ben Quiet' }],
  timeZone: 'America/Toronto',
};
const visit = (over: Partial<FrontDeskVisit> = {}): FrontDeskVisit => ({
  id: 'v1', clinicianId: 'dr-a', patientId: 'pt-1', patientName: 'Cora Booked', scheduledAt: '2026-11-25T14:00:00.000Z',
  durationMinutes: 15, appointmentType: 'follow-up', status: 'scheduled', ...over,
});
const PATIENT: FrontDeskPatient = {
  id: 'pt-9', clinicianId: 'dr-a', firstName: 'Dana', lastName: 'Newcomer', dateOfBirth: '1988-07-09',
  phone: '416-555-0100', email: null, address: null, healthCardNumber: '1234567890', healthCardProvince: 'ON',
};

function Where() {
  const location = useLocation();
  return <p>at {location.pathname}{location.search}</p>;
}
const INVITATION: FrontDeskInvitation = {
  id: '0b5c6a3e-8f43-4c1e-9d7a-2a6b1f0c9e11', practiceName: 'Maple Clinic', senderEmail: 'owner@maple.test', expiresAt: '2026-12-03T15:00:00.000Z',
};
const open = (entry = '/front-desk') => render(
  <LanguageProvider>
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/front-desk" element={<FrontDesk />} />
        <Route path="/auth" element={<Where />} />
      </Routes>
    </MemoryRouter>
  </LanguageProvider>,
);

beforeEach(() => {
  vi.clearAllMocks();
  auth.user = { id: 'staff-1', email: 'desk@example.test' };
  desk.overview.mockResolvedValue(ok(OVERVIEW));
  desk.schedule.mockResolvedValue(ok({ date: '2026-11-25', timeZone: 'America/Toronto', visits: [visit()] }));
  desk.changeVisit.mockResolvedValue(ok({ visit: visit({ status: 'confirmed' }) }));
  desk.account.mockResolvedValue(ok({ arrival: 'front-desk', invitations: [] }));
});
afterEach(() => { cleanup(); forgetPendingInvitation(); });

describe('who the front desk opens for', () => {
  it('sends a signed-out visitor to sign in, with the way back', async () => {
    auth.user = null;
    open();
    expect(await screen.findByText('at /auth?next=front-desk')).toBeTruthy();
    expect(desk.overview).not.toHaveBeenCalled();
  });

  it('says so to an account that is not office staff, and which address an invitation needs', async () => {
    desk.overview.mockResolvedValue(refused('server words', 'not_practice_staff'));
    open();
    expect((await screen.findByRole('alert')).textContent).toBe('The front desk is for a clinic’s office staff. This account is not office staff in a practice.');
    expect(screen.getByText('If a clinic invited you, sign in with the email address the invitation was sent to.')).toBeTruthy();
    expect(desk.schedule).not.toHaveBeenCalled();
  });

  it('keeps the invitation link of a signed-out visitor through sign-in', async () => {
    auth.user = null;
    open(`/front-desk#practice-invitation=${INVITATION.id}`);
    expect(await screen.findByText('at /auth?next=front-desk')).toBeTruthy();
    expect(pendingInvitationId()).toBe(INVITATION.id);
  });

  it('shows an office staff invitation instead of a refusal, and opens the desk once it is accepted', async () => {
    desk.overview.mockResolvedValueOnce(refused('server words', 'not_practice_staff'));
    desk.account.mockResolvedValueOnce(ok({ arrival: 'front-desk', invitations: [INVITATION] }));
    desk.answerInvitation.mockResolvedValue(ok({ id: INVITATION.id, state: 'accepted' }));
    open();
    const card = await screen.findByLabelText('Invitation to Maple Clinic');
    expect(within(card).getByText('Join Maple Clinic as office staff')).toBeTruthy();
    expect(within(card).getByText(/owner@maple\.test invited you to the clinic’s front desk/)).toBeTruthy();
    expect(within(card).getByText(/You never see notes or anything clinical/)).toBeTruthy();
    expect(screen.queryByText('The front desk is for a clinic’s office staff. This account is not office staff in a practice.')).toBeNull();

    fireEvent.click(within(card).getByRole('button', { name: 'Accept invitation' }));
    await waitFor(() => expect(desk.answerInvitation).toHaveBeenCalledWith(INVITATION.id, 'accept'));
    // Asked again: the account is office staff now, and the schedule opens.
    expect(await screen.findByText('Cora Booked')).toBeTruthy();
    expect(screen.queryByText('Join Maple Clinic as office staff')).toBeNull();
    expect(desk.overview).toHaveBeenCalledTimes(2);
  });

  it('keeps the desk closed until two-factor is on, where the clinic requires it, and opens it on the way back', async () => {
    desk.overview.mockResolvedValueOnce(ok({ ...OVERVIEW, practice: { ...OVERVIEW.practice, twoFactorNeeded: true }, clinicians: [] }));
    open();
    expect((await screen.findByRole('status')).textContent).toBe('Your clinic requires two-factor authentication at the front desk. Turn it on in Account security, then come back here.');
    expect(desk.schedule).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Open Account security' }));
    expect(await screen.findByText('account security, clinician settings false')).toBeTruthy();
    // Turned on in Account security: asked again on the way back, the desk opens.
    fireEvent.click(screen.getByRole('button', { name: 'Back to the front desk' }));
    expect(await screen.findByText('Cora Booked')).toBeTruthy();
    expect(desk.overview).toHaveBeenCalledTimes(2);
  });

  it('signs an idle account out, and opens the account’s own security without the clinician’s settings', async () => {
    open();
    await screen.findByText('Cora Booked');
    expect(screen.getByText('idle sign-out armed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Account security' }));
    expect(await screen.findByText('account security, clinician settings false')).toBeTruthy();
    expect(screen.queryByText('Cora Booked')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the front desk' }));
    expect(await screen.findByText('Cora Booked')).toBeTruthy();
  });

  it('offers the way back to the workspace only to an account that has one', async () => {
    open();
    await screen.findByText('Cora Booked');
    expect(screen.queryByRole('link', { name: 'Back to GPTDoc' })).toBeNull();
    cleanup();
    desk.account.mockResolvedValue(ok({ arrival: 'workspace', invitations: [] }));
    open();
    expect(await screen.findByRole('link', { name: 'Back to GPTDoc' })).toBeTruthy();
  });

  it('tells staff without a covered seat what to ask for, and shows no schedule', async () => {
    desk.overview.mockResolvedValue(ok({ ...OVERVIEW, practice: { ...OVERVIEW.practice, state: 'no_plan', covered: false }, clinicians: [] }));
    open();
    expect((await screen.findByRole('status')).textContent).toBe('Your clinic has not added an office staff seat for you yet. Ask the practice owner to add one.');
    expect(desk.schedule).not.toHaveBeenCalled();
  });

  it('says how a clinician opens their schedule when none has', async () => {
    desk.overview.mockResolvedValue(ok({ ...OVERVIEW, clinicians: [] }));
    open();
    expect((await screen.findByRole('status')).textContent).toContain('Each clinician turns it on under Subscription in GPTDoc.');
    expect(desk.schedule).not.toHaveBeenCalled();
    desk.overview.mockResolvedValue(ok(OVERVIEW));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Cora Booked')).toBeTruthy();
  });
});

describe('the day', () => {
  it('shows each clinician’s visits, and a clinician with none', async () => {
    open();
    expect(await screen.findByText('Cora Booked')).toBeTruthy();
    expect(screen.getAllByText('Dr. Ada Shown').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Dr. Ben Quiet').length).toBeGreaterThan(0);
    expect(screen.getByText('No visits')).toBeTruthy();
    expect(desk.schedule).toHaveBeenCalledWith('p1', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
  });

  it('steps to the next day and asks for it', async () => {
    open();
    await screen.findByText('Cora Booked');
    const first = desk.schedule.mock.calls[0]![1] as string;
    fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
    await waitFor(() => expect(desk.schedule).toHaveBeenCalledTimes(2));
    const [y, m, d] = first.split('-').map(Number) as [number, number, number];
    expect(desk.schedule.mock.calls[1]![1]).toBe(new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10));
  });

  it('confirms a visit, and shows the day again', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(desk.changeVisit).toHaveBeenCalledWith('v1', { practiceId: 'p1', status: 'confirmed' }));
    await waitFor(() => expect(desk.schedule).toHaveBeenCalledTimes(2));
  });

  it('asks once more before cancelling, and cancels only when told to', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel visit' }));
    expect(screen.getByText('Cancel this visit? This will not book a replacement.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep the visit' }));
    expect(desk.changeVisit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel visit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    await waitFor(() => expect(desk.changeVisit).toHaveBeenCalledWith('v1', { practiceId: 'p1', status: 'cancelled' }));
  });

  it('offers no check-in or no-show for a visit on a day that has not come', async () => {
    const nextWeek = new Date(Date.now() + 7 * 86_400_000).toISOString();
    desk.schedule.mockResolvedValue(ok({ date: '', timeZone: 'America/Toronto', visits: [visit({ scheduledAt: nextWeek })] }));
    open();
    const row = (await screen.findByText('Cora Booked')).parentElement!.parentElement!;
    expect(within(row).getAllByRole('button').map((b) => b.textContent)).toEqual(['Confirm', 'Reschedule', 'Cancel visit']);
  });

  it('says why a change was refused, and shows the visit as it stands now', async () => {
    desk.changeVisit.mockResolvedValue(refused('server words', 'visit_started'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This visit has started. Only the clinician can change it now.'));
    await waitFor(() => expect(desk.schedule).toHaveBeenCalledTimes(2));
  });

  it('closes the day when the desk is no longer this account’s, and asks again why', async () => {
    desk.schedule.mockResolvedValue(refused('server words', 'two_factor_required'));
    open();
    expect((await screen.findByRole('alert')).textContent).toBe('Your clinic requires two-factor authentication at the front desk. Turn it on in Account security, then come back here.');
    expect(desk.overview).toHaveBeenCalledTimes(1);
    desk.overview.mockResolvedValue(ok({ ...OVERVIEW, practice: { ...OVERVIEW.practice, twoFactorNeeded: true }, clinicians: [] }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Open Account security' })).toBeTruthy();
  });

  it('drops a clinician who has closed their schedule since the page was opened', async () => {
    desk.schedule.mockResolvedValue(ok({ date: '', timeZone: 'America/Toronto', visits: [visit()], clinicians: [OVERVIEW.clinicians[0]] }));
    open();
    await screen.findByText('Cora Booked');
    expect(screen.queryByText('Dr. Ben Quiet')).toBeNull();
    cleanup();
    desk.schedule.mockResolvedValue(ok({ date: '', timeZone: 'America/Toronto', visits: [], clinicians: [] }));
    open();
    expect((await screen.findByRole('status')).textContent).toContain('No clinician has opened their schedule to the front desk yet.');
  });

  it('removes the whole desk, including a reschedule dialog and request queues, on loss of access', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Reschedule' }));
    expect(within(await screen.findByRole('dialog')).getByText('Cora Booked')).toBeTruthy();
    desk.schedule.mockResolvedValueOnce(refused('server words', 'staff_seat_required'));
    fireEvent.focus(window);
    expect((await screen.findByRole('alert')).textContent).toContain('office staff seat');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('Cora Booked')).toBeNull();
    expect(screen.queryByText('Phone requests and billing follow-up')).toBeNull();
    expect(screen.queryByText('Follow-up booking requests')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Book visit' })).toBeNull();
    fireEvent.focus(window);
    expect(await screen.findByText('Cora Booked')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('requires a fresh cancellation decision if a visit moves during confirmation', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel visit' }));
    expect(screen.getByRole('button', { name: 'Yes, cancel it' })).toBeTruthy();
    desk.schedule.mockResolvedValueOnce(ok({ visits: [visit({ scheduledAt: '2026-11-25T18:00:00.000Z' })] }));
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Yes, cancel it' })).toBeNull());
    expect(desk.changeVisit).not.toHaveBeenCalled();
  });

  it('leaves a started visit to the clinician, except to cancel when the patient leaves', async () => {
    desk.schedule.mockResolvedValue(ok({ date: '2026-11-25', timeZone: 'America/Toronto', visits: [
      visit({ id: 'in', status: 'checked-in', patientName: 'Checked Patient' }),
      visit({ id: 'done', status: 'completed', patientName: 'Done Patient', scheduledAt: '2026-11-25T15:00:00.000Z' }),
    ] }));
    open();
    const checked = (await screen.findByText('Checked Patient')).parentElement!.parentElement!;
    expect(within(checked).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel visit']);
    const done = screen.getByText('Done Patient').parentElement!.parentElement!;
    expect(within(done).queryAllByRole('button')).toEqual([]);
  });
});

describe('booking', () => {
  async function startSearch() {
    open();
    await screen.findByText('Cora Booked');
    fireEvent.click(screen.getByRole('button', { name: 'Book visit' }));
    const dialog = within(await screen.findByRole('dialog'));
    const query = dialog.getByLabelText('Name, date of birth or health card number');
    fireEvent.change(query, { target: { value: 'dana' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Search' }));
    return { dialog, query };
  }

  it('never lets a typed correction select an earlier patient or display a late search', async () => {
    let reply!: (answer: unknown) => void;
    desk.findPatients.mockResolvedValueOnce(ok({ patients: [PATIENT], more: true }))
      .mockReturnValueOnce(new Promise(resolve => { reply = resolve; }));
    const { dialog, query } = await startSearch();
    expect(await dialog.findByText('Newcomer, Dana')).toBeTruthy();
    fireEvent.change(query, { target: { value: 'dina' } });
    expect(dialog.queryByRole('button', { name: 'Select' })).toBeNull();
    expect(dialog.queryByText(/More patients match/)).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Search' }));
    fireEvent.change(query, { target: { value: 'someone else' } });
    await act(async () => reply(ok({ patients: [PATIENT] })));
    expect(dialog.queryByText('Newcomer, Dana')).toBeNull();
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Search' }).disabled).toBe(false);
  });

  it('discards a duplicate-registration override when the form is left', async () => {
    desk.registerPatient.mockResolvedValue(ok({ patient: null, matches: [PATIENT] }));
    open();
    await screen.findByText('Cora Booked');
    fireEvent.click(screen.getByRole('button', { name: 'Book visit' }));
    const dialog = within(await screen.findByRole('dialog'));
    const newPatient = () => fireEvent.click(dialog.getByRole('tab', { name: 'New patient' }));
    newPatient();
    fireEvent.change(dialog.getByLabelText('First Name'), { target: { value: 'Dana' } });
    fireEvent.change(dialog.getByLabelText('Last Name'), { target: { value: 'Newcomer' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Register patient' }));
    expect(await dialog.findByRole('alert')).toBeTruthy();
    fireEvent.click(dialog.getByRole('tab', { name: 'Find a patient' }));
    newPatient();
    expect(dialog.queryByRole('button', { name: /It is somebody else/ })).toBeNull();
    expect(dialog.queryByText('Newcomer, Dana')).toBeNull();
    expect(desk.registerPatient).toHaveBeenCalledTimes(1);
  });

  it('closes a patient search when just that clinician withdraws access', async () => {
    desk.findPatients.mockResolvedValueOnce(ok({ patients: [PATIENT] }));
    const { dialog } = await startSearch();
    expect(await dialog.findByText('Newcomer, Dana')).toBeTruthy();
    desk.schedule.mockResolvedValueOnce(ok({ visits: [], clinicians: [OVERVIEW.clinicians[1]] }));
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText('Newcomer, Dana')).toBeNull();
    expect(screen.getByRole('button', { name: 'Book Dr. Ben Quiet' })).toBeTruthy();
    expect(screen.queryByText('Dr. Ada Shown')).toBeNull();
  });

  it('rechecks access immediately when a booking request is refused for two-factor', async () => {
    desk.findPatients.mockResolvedValueOnce(ok({ patients: [PATIENT] }));
    const { dialog } = await startSearch();
    fireEvent.click(await dialog.findByRole('button', { name: 'Select' }));
    desk.bookVisit.mockResolvedValueOnce(refused('server words', 'two_factor_required'));
    desk.overview.mockResolvedValueOnce(ok({ ...OVERVIEW, practice: { ...OVERVIEW.practice, twoFactorNeeded: true }, clinicians: [] }));
    fireEvent.click(dialog.getByRole('button', { name: 'Book visit' }));
    expect(await screen.findByRole('button', { name: 'Open Account security' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('Cora Booked')).toBeNull();
  });

  it('finds the patient, and books at the clinic time chosen', async () => {
    desk.findPatients.mockResolvedValue(ok({ patients: [PATIENT] }));
    desk.bookVisit.mockResolvedValue(ok({ visit: visit({ id: 'new', patientName: 'Dana Newcomer', scheduledAt: '2026-11-25T14:30:00.000Z' }) }));
    open();
    await screen.findByText('Cora Booked');
    fireEvent.click(screen.getByRole('button', { name: 'Book visit' }));
    const dialog = await screen.findByRole('dialog');

    // Nothing to book until a patient is chosen.
    expect((within(dialog).getAllByRole('button', { name: 'Book visit' }).at(-1) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Name, date of birth or health card number'), { target: { value: 'dana' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(desk.findPatients).toHaveBeenCalledWith('p1', 'dr-a', 'dana'));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Select' }));
    expect(within(dialog).getByText('Newcomer, Dana')).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText('Date'), { target: { value: '2026-11-25' } });
    fireEvent.change(within(dialog).getByLabelText('Time'), { target: { value: '09:30' } });
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Book visit' }).at(-1)!);
    // 09:30 in Toronto on a November day is 14:30 UTC.
    await waitFor(() => expect(desk.bookVisit).toHaveBeenCalledWith({
      practiceId: 'p1', clinicianId: 'dr-a', patientId: 'pt-9', scheduledAt: '2026-11-25T14:30:00.000Z', durationMinutes: 15, appointmentType: 'follow-up',
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('registers a new patient on the chosen clinician’s list', async () => {
    desk.registerPatient.mockResolvedValue(ok({ patient: PATIENT }));
    open();
    await screen.findByText('Cora Booked');
    fireEvent.click(screen.getAllByRole('button', { name: /^Book/ }).find((b) => b.textContent?.includes('Dr. Ben Quiet'))!);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'New patient' }));
    fireEvent.change(within(dialog).getByLabelText('First Name'), { target: { value: ' Dana ' } });
    fireEvent.change(within(dialog).getByLabelText('Last Name'), { target: { value: 'Newcomer' } });
    fireEvent.change(within(dialog).getByLabelText('Health card number'), { target: { value: '1234-567-890' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Register patient' }));
    await waitFor(() => expect(desk.registerPatient).toHaveBeenCalledWith({
      practiceId: 'p1', clinicianId: 'dr-b', firstName: 'Dana', lastName: 'Newcomer', healthCardNumber: '1234-567-890', healthCardProvince: 'ON',
    }));
    expect(await within(dialog).findByText('Newcomer, Dana')).toBeTruthy();
  });

  it('asks before making a second chart, and selects the one already there', async () => {
    const listed = { ...PATIENT, id: 'pt-on-list' };
    desk.registerPatient.mockResolvedValue(ok({ patient: null, matches: [listed] }));
    open();
    await screen.findByText('Cora Booked');
    fireEvent.click(screen.getByRole('button', { name: 'Book visit' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'New patient' }));
    fireEvent.change(within(dialog).getByLabelText('First Name'), { target: { value: 'dana' } });
    fireEvent.change(within(dialog).getByLabelText('Last Name'), { target: { value: 'newcomer' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Register patient' }));

    const asked = await within(dialog).findByRole('alert');
    expect(asked.textContent).toContain('This patient may already be on the clinician’s list.');
    expect(within(asked).getByText('Newcomer, Dana')).toBeTruthy();
    // Something else entered: the question was about what was entered before.
    fireEvent.change(within(dialog).getByLabelText('Last Name'), { target: { value: 'newcome' } });
    expect(within(dialog).queryByRole('alert')).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Register patient' }));
    fireEvent.click(within(await within(dialog).findByRole('alert')).getByRole('button', { name: 'Select' }));
    expect(within(dialog).queryByRole('alert')).toBeNull();
    desk.bookVisit.mockResolvedValue(ok({ visit: visit({ id: 'new' }) }));
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Book visit' }).at(-1)!);
    await waitFor(() => expect(desk.bookVisit).toHaveBeenCalledWith(expect.objectContaining({ patientId: 'pt-on-list' })));
    expect(desk.registerPatient).toHaveBeenCalledTimes(2);
  });

  it('registers somebody else with the same name when the desk says so', async () => {
    desk.registerPatient.mockResolvedValueOnce(ok({ patient: null, matches: [PATIENT] })).mockResolvedValueOnce(ok({ patient: { ...PATIENT, id: 'pt-new', firstName: 'Dina' } }));
    open();
    await screen.findByText('Cora Booked');
    fireEvent.click(screen.getByRole('button', { name: 'Book visit' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'New patient' }));
    fireEvent.change(within(dialog).getByLabelText('First Name'), { target: { value: 'Dina' } });
    fireEvent.change(within(dialog).getByLabelText('Last Name'), { target: { value: 'Newcomer' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Register patient' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'It is somebody else: register a new patient' }));
    expect(await within(dialog).findByText('Newcomer, Dina')).toBeTruthy();
    expect(desk.registerPatient).toHaveBeenLastCalledWith({ practiceId: 'p1', clinicianId: 'dr-a', firstName: 'Dina', lastName: 'Newcomer', confirmedNew: true });
  });

  it('says when a search has more patients than it lists', async () => {
    desk.findPatients.mockResolvedValue(ok({ patients: [PATIENT], more: true }));
    open();
    await screen.findByText('Cora Booked');
    fireEvent.click(screen.getByRole('button', { name: 'Book visit' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name, date of birth or health card number'), { target: { value: 'newcomer' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Search' }));
    expect((await within(dialog).findByRole('status')).textContent).toBe('More patients match than are listed. Add the first name, or search by date of birth or health card number.');
  });

  it('starts at the clinician’s next free time', async () => {
    // Ten days ahead at nine in the clinic: past any hour of today, and never a day the clock changes in the hour asked about.
    const at = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const nine = clinicAppointmentTime(new Date(`${at}T12:00:00`), '09:00').toISOString();
    desk.schedule.mockResolvedValue(ok({ date: at, timeZone: 'America/Toronto', visits: [visit({ scheduledAt: nine, durationMinutes: 20 })] }));
    open();
    await screen.findByText('Cora Booked');
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: at } });
    await screen.findByText('Cora Booked');
    fireEvent.click(screen.getByRole('button', { name: 'Book visit' }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText('Time') as HTMLInputElement).value).toBe('09:20');
  });

  it('says what the server refused, and keeps the dialog open', async () => {
    desk.findPatients.mockResolvedValue(ok({ patients: [PATIENT] }));
    desk.bookVisit.mockResolvedValue(refused('That time overlaps another visit for this clinician.', 'visit_overlaps'));
    open();
    await screen.findByText('Cora Booked');
    fireEvent.click(screen.getByRole('button', { name: 'Book visit' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name, date of birth or health card number'), { target: { value: 'dana' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Search' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Select' }));
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Book visit' }).at(-1)!);
    expect((await within(dialog).findByRole('alert')).textContent).toBe('That time overlaps another visit for this clinician.');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

