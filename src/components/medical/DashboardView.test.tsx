// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * The dashboard's appointment tiles must agree with the schedule: the clinic's
 * day, not the device's, and no cancelled visit counted or listed as coming up.
 * It also must not offer a widget whose only source is a column nothing writes.
 */

type Row = Record<string, unknown>;

interface Recorded {
  table: string;
  filters: Array<[string, string, unknown]>;
  columns: string | null;
}

const recorded: Recorded[] = [];
const rows: Record<string, Row[]> = {};
// Tables whose read fails: no rows, no count, an error.
const failing = new Set<string>();

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const query: Recorded = { table, filters: [], columns: null };
      const chain: Record<string, unknown> = {
        select: (columns?: string) => {
          query.columns = columns ?? null;
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        then: (resolve: (value: unknown) => unknown) => {
          recorded.push(query);
          if (failing.has(table)) return resolve({ data: null, count: null, error: { message: 'read failed' } });
          return resolve({ data: rows[table] ?? [], count: (rows[table] ?? []).length, error: null });
        },
      };
      for (const op of ['eq', 'neq', 'gte', 'lte', 'lt', 'is', 'in', 'not']) {
        chain[op] = (column: string, value: unknown) => {
          query.filters.push([op, column, value]);
          return chain;
        };
      }
      return chain;
    },
  },
}));

const { USER } = vi.hoisted(() => ({ USER: { id: 'phys-1', email: 'doc@example.test', user_metadata: {} } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: USER }) }));
vi.mock('@/hooks/useDemoMode', () => ({
  useDemoMode: () => ({ isDemoMode: false }),
  DEMO_USER: { id: 'demo' },
}));

const alertProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock('./ClinicalAlertsWidget', () => ({
  ClinicalAlertsWidget: (props: Record<string, unknown>) => {
    alertProps.current = props;
    return null;
  },
}));
vi.mock('./PrescriptionRenewalQueue', () => ({ PrescriptionRenewalQueue: () => null }));
vi.mock('./AbnormalLabsWidget', () => ({ AbnormalLabsWidget: () => null }));
vi.mock('./PinnedPatientsWidget', () => ({ PinnedPatientsWidget: () => null }));
vi.mock('./OnboardingChecklist', () => ({ OnboardingChecklist: () => null }));
vi.mock('./DueTaskReminders', () => ({ DueTaskReminders: () => null }));
vi.mock('./PreChartBriefDialog', () => ({ PreChartBriefDialog: () => null }));

const { DashboardView } = await import('./DashboardView');
const { clinicDayRange, clinicToday } = await import('@/lib/clinicTime');

function renderDashboard(props: Record<string, unknown> = {}) {
  return render(
    <DashboardView onNavigate={vi.fn()} onNewNote={vi.fn()} onNewTask={vi.fn()} {...props} />,
  );
}

const appointmentQueries = () => recorded.filter((q) => q.table === 'appointments');

const originalTz = process.env.TZ;

beforeEach(() => {
  recorded.length = 0;
  for (const key of Object.keys(rows)) delete rows[key];
  failing.clear();
  alertProps.current = null;
});
afterEach(() => {
  cleanup();
  process.env.TZ = originalTz;
});

describe("today's appointments", () => {
  it("asks for the clinic's day, whatever zone the device is set to", async () => {
    // A device in New Zealand is in tomorrow when a Toronto clinic is still in
    // today; its local midnight is not the clinic's.
    process.env.TZ = 'Pacific/Auckland';
    renderDashboard();
    await waitFor(() => expect(appointmentQueries()).toHaveLength(2));
    const { start, end } = clinicDayRange(clinicToday());
    const [today] = appointmentQueries();
    expect(today!.filters).toContainEqual(['gte', 'scheduled_at', start.toISOString()]);
    expect(today!.filters).toContainEqual(['lt', 'scheduled_at', end.toISOString()]);
  });

  it('does not count a cancelled visit', async () => {
    renderDashboard();
    await waitFor(() => expect(appointmentQueries()).toHaveLength(2));
    const [today] = appointmentQueries();
    expect(today!.filters).toContainEqual(['neq', 'status', 'cancelled']);
  });

  it('shows the number the query found', async () => {
    rows.appointments = ['a', 'b', 'c'].map((id, i) => ({
      id,
      patient_name: `Patient ${id}`,
      scheduled_at: `2030-09-16T1${i}:00:00Z`,
      appointment_type: 'follow-up',
      status: 'scheduled',
    }));
    renderDashboard();
    await waitFor(() => {
      const tile = screen.getByText("Today's Appointments").parentElement!.querySelector('p.text-3xl');
      expect(tile!.textContent).toBe('3');
    });
  });
});

describe('upcoming appointments', () => {
  it('does not list a cancelled visit', async () => {
    renderDashboard();
    await waitFor(() => expect(appointmentQueries()).toHaveLength(2));
    const upcoming = appointmentQueries()[1]!;
    expect(upcoming.filters).toContainEqual(['neq', 'status', 'cancelled']);
    expect(upcoming.filters.some(([op, column]) => op === 'gte' && column === 'scheduled_at')).toBe(true);
  });

  it('opens the chart from today and from an upcoming visit without starting the visit', async () => {
    rows.appointments = [
      {
        id: 'appt-next',
        patient_id: 'pat-9',
        patient_name: 'Future Patient',
        scheduled_at: '2030-09-16T18:30:00Z',
        appointment_type: 'follow-up',
        status: 'scheduled',
      },
      {
        id: 'appt-none',
        patient_id: null,
        patient_name: 'No Chart',
        scheduled_at: '2030-09-16T19:00:00Z',
        appointment_type: 'follow-up',
        status: 'scheduled',
      },
    ];
    const onOpenPatient = vi.fn();
    const onStartVisit = vi.fn();
    renderDashboard({ onOpenPatient, onStartVisit });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    const future = within(today).getByText('Future Patient').closest('li')!;
    fireEvent.click(within(future).getByRole('button', { name: 'Open the chart' }));
    expect(onOpenPatient).toHaveBeenCalledWith('pat-9');
    expect(onStartVisit).not.toHaveBeenCalled();
    const unlinked = within(today).getByText('No Chart').closest('li')!;
    expect(within(unlinked).queryByRole('button', { name: 'Open the chart' })).toBeNull();
    const upcoming = screen.getByRole('heading', { name: 'Upcoming Appointments' }).parentElement!.parentElement!;
    fireEvent.click(within(upcoming).getByRole('button', { name: 'Open the chart' }));
    expect(onOpenPatient).toHaveBeenCalledTimes(2);
    expect(onOpenPatient).toHaveBeenLastCalledWith('pat-9');
  });

  it('starts the scribe for a visit on today\'s book', async () => {
    rows.appointments = [
      {
        id: 'appt-1',
        patient_id: 'pat-1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2030-09-16T18:30:00Z',
        appointment_type: 'follow-up',
        status: 'scheduled',
      },
      {
        id: 'appt-done',
        patient_id: 'pat-2',
        patient_name: 'Already Seen',
        scheduled_at: '2030-09-16T15:00:00Z',
        appointment_type: 'follow-up',
        status: 'completed',
      },
    ];
    const onStartVisit = vi.fn();
    renderDashboard({ onStartVisit });
    const start = await screen.findByRole('button', { name: 'Start visit' });
    expect(screen.getAllByText('Already Seen').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Start visit' })).toHaveLength(1);
    const today = screen.getByRole('list', { name: "Today's visits" });
    expect(within(today).getByText('Already Seen').closest('li')!.textContent).toContain('No note saved for this visit');
    expect(within(today).getByText('Jordan Avery').closest('li')!.textContent).not.toContain('No note saved');
    expect(recorded.some((q) => q.table === 'patient_notes' && q.columns === 'id, status, signed_at')).toBe(false);
    start.click();
    expect(onStartVisit).toHaveBeenCalledWith('appt-1', 'pat-1', 'follow-up');
  });

  it('opens a video visit’s call from today’s book, and says which visits are virtual', async () => {
    rows.appointments = [
      {
        id: 'appt-v',
        patient_id: 'pat-1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2030-09-16T18:30:00Z',
        appointment_type: 'telehealth',
        status: 'checked-in',
        call_link: 'https://zoom.us/j/123?pwd=abc',
      },
      {
        id: 'appt-p',
        patient_id: 'pat-2',
        patient_name: 'Sam Lee',
        scheduled_at: '2030-09-16T19:00:00Z',
        appointment_type: 'phone',
        status: 'scheduled',
        call_link: null,
      },
    ];
    const onStartVisit = vi.fn();
    renderDashboard({ onStartVisit });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    const join = await within(today).findByRole('link', { name: 'Join call with Jordan Avery' });
    expect(join.getAttribute('href')).toBe('https://zoom.us/j/123?pwd=abc');
    expect(join.getAttribute('rel')).toBe('noopener noreferrer');
    expect(within(today).getAllByRole('link', { name: /Join call/ })).toHaveLength(1);
    expect(within(today).getByText('Jordan Avery').closest('li')!.textContent).toContain('Video visit');
    const phone = within(today).getByText('Sam Lee').closest('li')!;
    expect(phone.textContent).toContain('Phone visit');
    // The scribe is told the kind of visit, so it can listen to the call.
    fireEvent.click(within(phone).getByRole('button', { name: 'Start visit' }));
    expect(onStartVisit).toHaveBeenCalledWith('appt-p', 'pat-2', 'phone');
  });

  it('checks a scheduled visit in and shows that they have arrived', async () => {
    rows.appointments = [
      {
        id: 'appt-1',
        patient_id: 'pat-1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2030-09-16T18:30:00Z',
        appointment_type: 'follow-up',
        status: 'scheduled',
      },
      {
        id: 'appt-here',
        patient_id: 'pat-2',
        patient_name: 'Already Here',
        scheduled_at: '2030-09-16T16:00:00Z',
        appointment_type: 'follow-up',
        status: 'checked-in',
      },
    ];
    const onCheckIn = vi.fn(async () => true);
    renderDashboard({ onCheckIn, onStartVisit: vi.fn() });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    const arrived = within(today).getByText('Already Here').closest('li')!;
    const waiting = within(today).getByText('Jordan Avery').closest('li')!;
    expect(arrived.textContent).toContain('Checked In');
    expect(within(arrived).queryByRole('button', { name: 'Check In' })).toBeNull();
    expect(waiting.textContent).not.toContain('Checked In');
    expect(within(today).getAllByRole('button', { name: 'Check In' })).toHaveLength(1);
    within(waiting).getByRole('button', { name: 'Check In' }).click();
    await waitFor(() => expect(onCheckIn).toHaveBeenCalledWith('appt-1', 'Jordan Avery'));
    await waitFor(() => {
      const arrivedNow = within(today).getByText('Jordan Avery').closest('li')!;
      expect(arrivedNow.textContent).toContain('Checked In');
      expect(within(arrivedNow).queryByRole('button', { name: 'Check In' })).toBeNull();
    });
    expect(within(today).getAllByRole('button', { name: 'Start visit' })).toHaveLength(2);
  });

  it('leaves the visit booked when check-in is refused', async () => {
    rows.appointments = [
      {
        id: 'appt-1',
        patient_id: 'pat-1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2030-09-16T18:30:00Z',
        appointment_type: 'follow-up',
        status: 'confirmed',
      },
      {
        id: 'appt-room',
        patient_id: 'pat-2',
        patient_name: 'In The Room',
        scheduled_at: '2030-09-16T16:00:00Z',
        appointment_type: 'follow-up',
        status: 'in-room',
      },
    ];
    const onCheckIn = vi.fn(async () => false);
    renderDashboard({ onCheckIn, onStartVisit: vi.fn() });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    const room = within(today).getByText('In The Room').closest('li')!;
    expect(room.textContent).toContain('In Room');
    expect(within(room).queryByRole('button', { name: 'Check In' })).toBeNull();
    const waiting = within(today).getByText('Jordan Avery').closest('li')!;
    within(waiting).getByRole('button', { name: 'Check In' }).click();
    await waitFor(() => expect(onCheckIn).toHaveBeenCalledWith('appt-1', 'Jordan Avery'));
    await waitFor(() => {
      const stillWaiting = within(today).getByText('Jordan Avery').closest('li')!;
      expect((within(stillWaiting).getByRole('button', { name: 'Check In' }) as HTMLButtonElement).disabled).toBe(false);
      expect(stillWaiting.textContent).not.toContain('Checked In');
    });
  });

  it('moves a checked-in patient into a room and leaves a booked visit at the desk', async () => {
    rows.appointments = [
      {
        id: 'here',
        patient_id: 'pat-1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2030-09-16T16:00:00Z',
        appointment_type: 'follow-up',
        status: 'checked-in',
      },
      {
        id: 'booked',
        patient_id: 'pat-2',
        patient_name: 'Still Booked',
        scheduled_at: '2030-09-16T17:00:00Z',
        appointment_type: 'follow-up',
        status: 'scheduled',
      },
      {
        id: 'room',
        patient_id: 'pat-3',
        patient_name: 'Already Roomed',
        scheduled_at: '2030-09-16T15:00:00Z',
        appointment_type: 'follow-up',
        status: 'in-room',
      },
    ];
    const onRoomPatient = vi.fn(async () => true);
    renderDashboard({ onRoomPatient, onCheckIn: vi.fn(async () => true), onStartVisit: vi.fn() });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    const waiting = within(today).getByText('Jordan Avery').closest('li')!;
    const booked = within(today).getByText('Still Booked').closest('li')!;
    const roomed = within(today).getByText('Already Roomed').closest('li')!;
    expect(within(booked).queryByRole('button', { name: 'In Room' })).toBeNull();
    expect(within(roomed).queryByRole('button', { name: 'In Room' })).toBeNull();
    expect(roomed.textContent).toContain('In Room');
    expect(within(waiting).getByRole('button', { name: 'Start visit' })).toBeTruthy();
    within(waiting).getByRole('button', { name: 'In Room' }).click();
    await waitFor(() => expect(onRoomPatient).toHaveBeenCalledWith('here', 'Jordan Avery'));
    await waitFor(() => {
      const moved = within(today).getByText('Jordan Avery').closest('li')!;
      expect(moved.textContent).toContain('In Room');
      expect(within(moved).queryByRole('button', { name: 'In Room' })).toBeNull();
      expect(within(moved).getByRole('button', { name: 'Start visit' })).toBeTruthy();
    });
  });

  it('keeps a checked-in patient at the desk when rooming is refused', async () => {
    rows.appointments = [
      {
        id: 'here',
        patient_id: 'pat-1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2030-09-16T16:00:00Z',
        appointment_type: 'follow-up',
        status: 'checked-in',
      },
    ];
    const onRoomPatient = vi.fn(async () => false);
    renderDashboard({ onRoomPatient, onStartVisit: vi.fn() });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    within(today).getByRole('button', { name: 'In Room' }).click();
    await waitFor(() => expect(onRoomPatient).toHaveBeenCalledWith('here', 'Jordan Avery'));
    await waitFor(() => {
      const row = within(today).getByText('Jordan Avery').closest('li')!;
      expect((within(row).getByRole('button', { name: 'In Room' }) as HTMLButtonElement).disabled).toBe(false);
      expect(row.textContent).toContain('Checked In');
    });
  });

  it('records a no-show for a visit whose time has passed, and not for one still ahead', async () => {
    rows.appointments = [
      {
        id: 'late',
        patient_id: 'pat-1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2020-01-15T15:00:00Z',
        appointment_type: 'follow-up',
        status: 'scheduled',
      },
      {
        id: 'ahead',
        patient_id: 'pat-2',
        patient_name: 'Still Ahead',
        scheduled_at: '2030-09-16T18:30:00Z',
        appointment_type: 'follow-up',
        status: 'scheduled',
      },
      {
        id: 'here',
        patient_id: 'pat-3',
        patient_name: 'Already Here',
        scheduled_at: '2020-01-15T14:00:00Z',
        appointment_type: 'follow-up',
        status: 'checked-in',
      },
    ];
    const onNoShow = vi.fn(async () => true);
    renderDashboard({ onNoShow, onCheckIn: vi.fn(async () => true), onStartVisit: vi.fn() });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    const late = within(today).getByText('Jordan Avery').closest('li')!;
    const ahead = within(today).getByText('Still Ahead').closest('li')!;
    const here = within(today).getByText('Already Here').closest('li')!;
    expect(within(ahead).queryByRole('button', { name: 'No Show' })).toBeNull();
    expect(within(here).queryByRole('button', { name: 'No Show' })).toBeNull();
    within(late).getByRole('button', { name: 'No Show' }).click();
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/marked as a no-show/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep appointment' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(onNoShow).not.toHaveBeenCalled();
    within(within(today).getByText('Jordan Avery').closest('li')!).getByRole('button', { name: 'No Show' }).click();
    fireEvent.click(await screen.findByRole('button', { name: 'Record no-show' }));
    await waitFor(() => expect(onNoShow).toHaveBeenCalledWith('late', 'Jordan Avery'));
    await waitFor(() => {
      const row = within(today).getByText('Jordan Avery').closest('li')!;
      expect(row.textContent).toContain('No Show');
      expect(within(row).queryByRole('button', { name: 'No Show' })).toBeNull();
      expect(within(row).queryByRole('button', { name: 'Check In' })).toBeNull();
      expect(within(row).queryByRole('button', { name: 'Start visit' })).toBeNull();
    });
  });

  it('leaves a late visit booked when the no-show is refused', async () => {
    rows.appointments = [
      {
        id: 'late',
        patient_id: 'pat-1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2020-01-15T15:00:00Z',
        appointment_type: 'follow-up',
        status: 'confirmed',
      },
    ];
    const onNoShow = vi.fn(async () => false);
    renderDashboard({ onNoShow, onCheckIn: vi.fn(async () => true), onStartVisit: vi.fn() });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    within(today).getByRole('button', { name: 'No Show' }).click();
    fireEvent.click(await screen.findByRole('button', { name: 'Record no-show' }));
    await waitFor(() => expect(onNoShow).toHaveBeenCalledWith('late', 'Jordan Avery'));
    await waitFor(() => {
      const row = within(today).getByText('Jordan Avery').closest('li')!;
      expect((within(row).getByRole('button', { name: 'No Show' }) as HTMLButtonElement).disabled).toBe(false);
      expect(within(row).getByRole('button', { name: 'Check In' })).toBeTruthy();
    });
  });

  it('sends a patient who is with the clinician to checkout and leaves earlier visits alone', async () => {
    rows.appointments = [
      {
        id: 'seen',
        patient_id: 'pat-1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2030-09-16T16:00:00Z',
        appointment_type: 'follow-up',
        status: 'with-provider',
      },
      {
        id: 'here',
        patient_id: 'pat-2',
        patient_name: 'Still Here',
        scheduled_at: '2030-09-16T15:00:00Z',
        appointment_type: 'follow-up',
        status: 'checked-in',
      },
      {
        id: 'done',
        patient_id: 'pat-3',
        patient_name: 'Already Leaving',
        scheduled_at: '2030-09-16T14:00:00Z',
        appointment_type: 'follow-up',
        status: 'checkout',
      },
    ];
    const onCheckout = vi.fn(async () => true);
    renderDashboard({ onCheckout, onStartVisit: vi.fn(), onCheckIn: vi.fn(async () => true) });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    const seen = within(today).getByText('Jordan Avery').closest('li')!;
    const here = within(today).getByText('Still Here').closest('li')!;
    const leaving = within(today).getByText('Already Leaving').closest('li')!;
    expect(within(here).queryByRole('button', { name: 'Checkout' })).toBeNull();
    expect(within(leaving).queryByRole('button', { name: 'Checkout' })).toBeNull();
    expect(leaving.textContent).toContain('Checkout');
    expect(within(seen).getByRole('button', { name: 'Start visit' })).toBeTruthy();
    within(seen).getByRole('button', { name: 'Checkout' }).click();
    await waitFor(() => expect(onCheckout).toHaveBeenCalledWith('seen', 'Jordan Avery'));
    await waitFor(() => {
      const moved = within(today).getByText('Jordan Avery').closest('li')!;
      expect(moved.textContent).toContain('Checkout');
      expect(within(moved).queryByRole('button', { name: 'Checkout' })).toBeNull();
      expect(moved.textContent).toContain('No note saved for this visit');
    });
  });

  it('keeps the patient with the clinician when checkout is refused', async () => {
    rows.appointments = [
      {
        id: 'seen',
        patient_id: 'pat-1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2030-09-16T16:00:00Z',
        appointment_type: 'follow-up',
        status: 'with-provider',
      },
    ];
    const onCheckout = vi.fn(async () => false);
    renderDashboard({ onCheckout, onStartVisit: vi.fn() });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    within(today).getByRole('button', { name: 'Checkout' }).click();
    await waitFor(() => expect(onCheckout).toHaveBeenCalledWith('seen', 'Jordan Avery'));
    await waitFor(() => {
      const row = within(today).getByText('Jordan Avery').closest('li')!;
      expect((within(row).getByRole('button', { name: 'Checkout' }) as HTMLButtonElement).disabled).toBe(false);
      expect(row.textContent).toContain('With Provider');
    });
  });

  it('cancels a booked visit after confirmation and takes it off today\'s list', async () => {
    rows.appointments = [
      {
        id: 'booked',
        patient_id: 'pat-1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2030-09-16T18:30:00Z',
        appointment_type: 'follow-up',
        status: 'scheduled',
      },
      {
        id: 'done',
        patient_id: 'pat-2',
        patient_name: 'Already Seen',
        scheduled_at: '2030-09-16T15:00:00Z',
        appointment_type: 'follow-up',
        status: 'completed',
      },
      {
        id: 'missed',
        patient_id: 'pat-3',
        patient_name: 'Never Came',
        scheduled_at: '2030-09-16T14:00:00Z',
        appointment_type: 'follow-up',
        status: 'no-show',
      },
    ];
    const onCancel = vi.fn(async () => true);
    renderDashboard({ onCancel, onCheckIn: vi.fn(async () => true), onStartVisit: vi.fn() });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    expect(within(within(today).getByText('Already Seen').closest('li')!).queryByRole('button', { name: 'Cancel Appointment' })).toBeNull();
    expect(within(within(today).getByText('Never Came').closest('li')!).queryByRole('button', { name: 'Cancel Appointment' })).toBeNull();
    within(within(today).getByText('Jordan Avery').closest('li')!).getByRole('button', { name: 'Cancel Appointment' }).click();
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/marked cancelled/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep appointment' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(onCancel).not.toHaveBeenCalled();
    within(within(today).getByText('Jordan Avery').closest('li')!).getByRole('button', { name: 'Cancel Appointment' }).click();
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, cancel appointment' }));
    await waitFor(() => expect(onCancel).toHaveBeenCalledWith('booked', 'Jordan Avery'));
    await waitFor(() => expect(within(today).queryByText('Jordan Avery')).toBeNull());
    expect(within(today).getByText('Already Seen')).toBeTruthy();
  });

  it('leaves the visit on today\'s list when cancel is refused', async () => {
    rows.appointments = [
      {
        id: 'booked',
        patient_id: 'pat-1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2030-09-16T18:30:00Z',
        appointment_type: 'follow-up',
        status: 'with-provider',
      },
    ];
    const onCancel = vi.fn(async () => false);
    renderDashboard({ onCancel, onStartVisit: vi.fn() });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    within(today).getByRole('button', { name: 'Cancel Appointment' }).click();
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, cancel appointment' }));
    await waitFor(() => expect(onCancel).toHaveBeenCalledWith('booked', 'Jordan Avery'));
    await waitFor(() => {
      const row = within(today).getByText('Jordan Avery').closest('li')!;
      expect((within(row).getByRole('button', { name: 'Cancel Appointment' }) as HTMLButtonElement).disabled).toBe(false);
      expect(row.textContent).toContain('With Provider');
    });
  });

  it('opens a booked visit so its time can be changed, and not a finished one', async () => {
    rows.appointments = [
      {
        id: 'booked',
        patient_id: 'pat-1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2030-09-16T18:30:00Z',
        appointment_type: 'follow-up',
        status: 'scheduled',
        duration_minutes: 20,
      },
      {
        id: 'here',
        patient_id: 'pat-2',
        patient_name: 'Already Here',
        scheduled_at: '2030-09-16T16:00:00Z',
        appointment_type: 'follow-up',
        status: 'checked-in',
      },
      {
        id: 'done',
        patient_id: 'pat-3',
        patient_name: 'Already Seen',
        scheduled_at: '2030-09-16T15:00:00Z',
        appointment_type: 'follow-up',
        status: 'completed',
      },
    ];
    renderDashboard({
      patients: [{ id: 'pat-1', firstName: 'Jordan', lastName: 'Avery' }],
      onStartVisit: vi.fn(),
    });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    expect(within(within(today).getByText('Already Here').closest('li')!).queryByRole('button', { name: 'Reschedule' })).toBeNull();
    expect(within(within(today).getByText('Already Seen').closest('li')!).queryByRole('button', { name: 'Reschedule' })).toBeNull();
    within(within(today).getByText('Jordan Avery').closest('li')!).getByRole('button', { name: 'Reschedule' }).click();
    expect(await screen.findByRole('heading', { name: 'Manage Appointment' })).toBeTruthy();
    expect((screen.getByLabelText('Date') as HTMLInputElement).value).toBe('2030-09-16');
  });

  it('finishes a checked-in visit once its note is signed, and does not sign or open anything', async () => {
    rows.appointments = [
      {
        id: 'appt-ready',
        patient_id: 'pat-1',
        patient_name: 'Ready To Finish',
        scheduled_at: '2030-09-16T15:00:00Z',
        appointment_type: 'follow-up',
        status: 'checked-in',
        documenting_note_id: 'n-signed',
      },
      {
        id: 'appt-draft',
        patient_id: 'pat-2',
        patient_name: 'Draft Visit',
        scheduled_at: '2030-09-16T16:00:00Z',
        appointment_type: 'follow-up',
        status: 'with-provider',
        documenting_note_id: 'n-draft',
      },
      {
        id: 'appt-booked',
        patient_id: 'pat-3',
        patient_name: 'Still Booked',
        scheduled_at: '2030-09-16T17:00:00Z',
        appointment_type: 'follow-up',
        status: 'scheduled',
        documenting_note_id: 'n-signed',
      },
    ];
    rows.patient_notes = [
      { id: 'n-signed', status: 'approved', signed_at: '2030-09-16T16:00:00Z', updated_at: '2030-09-16T16:00:00Z', chief_complaint: 'Private chest tightness', notes: 'Plan: secret plan' },
      { id: 'n-draft', status: 'draft', signed_at: null, updated_at: '2030-09-16T16:30:00Z', chief_complaint: 'Private wheeze', notes: 'Plan: hidden plan' },
    ];
    const onFinishVisit = vi.fn(async () => true);
    const onOpenNote = vi.fn();
    const onStartVisit = vi.fn();
    renderDashboard({ onFinishVisit, onOpenNote, onStartVisit, onCheckIn: vi.fn(async () => true) });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    expect(today.textContent).not.toContain('Private chest tightness');
    expect(today.textContent).not.toContain('secret plan');
    const ready = within(today).getByText('Ready To Finish').closest('li')!;
    expect(within(ready).getAllByRole('button', { name: 'Finish visit' })).toHaveLength(1);
    const draft = within(today).getByText('Draft Visit').closest('li')!;
    expect(draft.textContent).toContain('Note still needs signing');
    expect(within(draft).queryByRole('button', { name: 'Finish visit' })).toBeNull();
    const booked = within(today).getByText('Still Booked').closest('li')!;
    expect(within(booked).queryByRole('button', { name: 'Finish visit' })).toBeNull();
    expect(within(booked).getByRole('button', { name: 'Check In' })).toBeTruthy();
    within(ready).getByRole('button', { name: 'Finish visit' }).click();
    await waitFor(() => expect(onFinishVisit).toHaveBeenCalledWith('appt-ready', 'Ready To Finish'));
    expect(onOpenNote).not.toHaveBeenCalled();
    expect(onStartVisit).not.toHaveBeenCalled();
    await waitFor(() => {
      const finished = within(today).getByText('Ready To Finish').closest('li')!;
      expect(finished.textContent).toContain('Completed');
      expect(within(finished).queryByRole('button', { name: 'Finish visit' })).toBeNull();
      expect(within(finished).queryByRole('button', { name: 'Start visit' })).toBeNull();
      expect(within(finished).getByRole('button', { name: 'Open the note' })).toBeTruthy();
    });
  });

  it('leaves the visit in progress when finishing it is refused', async () => {
    rows.appointments = [
      {
        id: 'appt-ready',
        patient_id: 'pat-1',
        patient_name: 'Ready To Finish',
        scheduled_at: '2030-09-16T15:00:00Z',
        appointment_type: 'follow-up',
        status: 'checked-in',
        documenting_note_id: 'n-signed',
      },
    ];
    rows.patient_notes = [
      { id: 'n-signed', status: 'approved', signed_at: '2030-09-16T16:00:00Z', updated_at: '2030-09-16T16:00:00Z' },
    ];
    const onFinishVisit = vi.fn(async () => false);
    renderDashboard({ onFinishVisit, onStartVisit: vi.fn() });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    within(today).getByRole('button', { name: 'Finish visit' }).click();
    await waitFor(() => expect(onFinishVisit).toHaveBeenCalledOnce());
    await waitFor(() => {
      const row = within(today).getByText('Ready To Finish').closest('li')!;
      expect((within(row).getByRole('button', { name: 'Finish visit' }) as HTMLButtonElement).disabled).toBe(false);
      expect(row.textContent).toContain('Checked In');
      expect(row.textContent).not.toContain('Completed');
    });
  });

  it('opens the note filed for a visit and does not put that note on the list', async () => {
    rows.appointments = [
      {
        id: 'appt-signed',
        patient_id: 'pat-1',
        patient_name: 'Signed Visit',
        scheduled_at: '2030-09-16T15:00:00Z',
        appointment_type: 'follow-up',
        status: 'completed',
        documenting_note_id: 'n-signed',
      },
      {
        id: 'appt-draft',
        patient_id: 'pat-2',
        patient_name: 'Draft Visit',
        scheduled_at: '2030-09-16T16:00:00Z',
        appointment_type: 'follow-up',
        status: 'completed',
        documenting_note_id: 'n-draft',
      },
      {
        id: 'appt-empty',
        patient_id: 'pat-3',
        patient_name: 'Empty Visit',
        scheduled_at: '2030-09-16T17:00:00Z',
        appointment_type: 'follow-up',
        status: 'completed',
        documenting_note_id: null,
      },
    ];
    rows.patient_notes = [
      {
        id: 'n-signed', status: 'approved', signed_at: '2030-09-16T16:00:00Z', updated_at: '2030-09-16T16:00:00Z',
        chief_complaint: 'Private chest tightness', notes: 'Plan: secret plan',
      },
      {
        id: 'n-draft', status: 'draft', signed_at: null, updated_at: '2030-09-16T16:30:00Z',
        chief_complaint: 'Private wheeze', notes: 'Plan: hidden plan',
      },
    ];
    const onOpenNote = vi.fn();
    const onStartVisit = vi.fn();
    renderDashboard({ onOpenNote, onStartVisit });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    const lookup = recorded.find((q) => q.table === 'patient_notes' && q.columns === 'id, status, signed_at');
    expect(lookup?.columns).toBe('id, status, signed_at');
    expect(lookup?.filters).toContainEqual(['eq', 'physician_id', 'phys-1']);
    expect(lookup?.filters).toContainEqual(['in', 'id', ['n-signed', 'n-draft']]);
    expect(today.textContent).not.toContain('Private chest tightness');
    expect(today.textContent).not.toContain('secret plan');
    expect(today.textContent).not.toContain('Private wheeze');
    expect(today.textContent).not.toContain('hidden plan');
    const signed = within(today).getByText('Signed Visit').closest('li')!;
    expect(signed.textContent).not.toContain('Note still needs signing');
    within(signed).getByRole('button', { name: 'Open the note' }).click();
    expect(onOpenNote).toHaveBeenCalledWith('n-signed');
    expect(onStartVisit).not.toHaveBeenCalled();
    const draft = within(today).getByText('Draft Visit').closest('li')!;
    expect(draft.textContent).toContain('Note still needs signing');
    within(draft).getByRole('button', { name: 'Open the note' }).click();
    expect(onOpenNote).toHaveBeenCalledWith('n-draft');
    const empty = within(today).getByText('Empty Visit').closest('li')!;
    expect(empty.textContent).toContain('No note saved for this visit');
    expect(within(empty).queryByRole('button', { name: 'Open the note' })).toBeNull();
  });

  it('does not treat a failed note check as no note', async () => {
    rows.appointments = [
      {
        id: 'appt-signed',
        patient_id: 'pat-1',
        patient_name: 'Signed Visit',
        scheduled_at: '2030-09-16T15:00:00Z',
        appointment_type: 'follow-up',
        status: 'completed',
        documenting_note_id: 'n-signed',
      },
      {
        id: 'appt-empty',
        patient_id: 'pat-2',
        patient_name: 'Empty Visit',
        scheduled_at: '2030-09-16T17:00:00Z',
        appointment_type: 'follow-up',
        status: 'completed',
        documenting_note_id: null,
      },
    ];
    failing.add('patient_notes');
    renderDashboard({ onOpenNote: vi.fn() });
    const today = await screen.findByRole('list', { name: "Today's visits" });
    expect(screen.getByRole('alert').textContent).toContain('Do not treat that as none');
    const signed = within(today).getByText('Signed Visit').closest('li')!;
    expect(signed.textContent).not.toContain('No note saved');
    expect(within(signed).queryByRole('button', { name: 'Open the note' })).toBeNull();
    expect(within(today).getByText('Empty Visit').closest('li')!.textContent).toContain('No note saved for this visit');
  });

  it('prints the time in the clinic zone, not the device zone', async () => {
    process.env.TZ = 'Pacific/Auckland';
    // 14:30 in Toronto in September (UTC-4) is 02:30 the next morning in Auckland.
    rows.appointments = [
      {
        id: 'a1',
        patient_name: 'Jordan Avery',
        scheduled_at: '2030-09-16T18:30:00Z',
        appointment_type: 'follow-up',
        status: 'scheduled',
      },
    ];
    renderDashboard();
    await screen.findByText('Sep 16, 2:30 PM');
  });
});

describe('widgets', () => {
  it('no longer offers follow-up reminders read from a column nothing writes', async () => {
    renderDashboard();
    await waitFor(() => expect(appointmentQueries()).toHaveLength(2));
    expect(recorded.some((q) => q.table === 'patient_notes' && q.columns?.includes('follow_up_date'))).toBe(false);
    expect(screen.queryByText('Follow-up Reminders')).toBeNull();
  });

  it('hands the alerts widget a way to open the chart an alert is about', async () => {
    const onOpenPatient = vi.fn();
    renderDashboard({ onOpenPatient });
    await waitFor(() => expect(alertProps.current).not.toBeNull());
    expect(alertProps.current).toMatchObject({ compact: true, onSelectPatient: onOpenPatient });
  });

  it('leaves the alert rows as plain text when the caller cannot open a chart', async () => {
    renderDashboard();
    await waitFor(() => expect(alertProps.current).not.toBeNull());
    expect(alertProps.current).not.toHaveProperty('onSelectPatient');
  });
});

describe('the first-visit guide', () => {
  // A new account landed on a dashboard of zeros whose first quick action,
  // New Appointment, cannot be booked until a patient exists.
  it('shows an empty practice what to do first, and where', async () => {
    const onNavigate = vi.fn();
    renderDashboard({ onNavigate });
    const guide = await screen.findByTestId('first-visit-guide');
    expect(guide.textContent).toMatch(/Your first visit/);
    expect(guide.textContent).toMatch(/Add the patient\./);
    expect(guide.textContent).toMatch(/Press Start Encounter/);
    expect(guide.textContent).toMatch(/record the handoff to your EMR/);
    screen.getByRole('button', { name: 'Add a patient' }).click();
    expect(onNavigate).toHaveBeenCalledWith('patients');
    screen.getByRole('button', { name: "Open today's schedule" }).click();
    expect(onNavigate).toHaveBeenCalledWith('daily-schedule');
  });

  it('is gone once there is a patient', async () => {
    rows.patients = [{ id: 'p1' }];
    renderDashboard();
    await waitFor(() => {
      const tile = screen.getByText('Total Patients').parentElement!.querySelector('p.text-3xl');
      expect(tile!.textContent).toBe('1');
    });
    expect(screen.queryByTestId('first-visit-guide')).toBeNull();
  });

  it('does not call a practice empty because its patients could not be counted', async () => {
    failing.add('patients');
    renderDashboard();
    await waitFor(() => expect(appointmentQueries()).toHaveLength(2));
    await waitFor(() => expect(recorded.some((q) => q.table === 'patient_notes')).toBe(true));
    expect(screen.queryByTestId('first-visit-guide')).toBeNull();
  });
});
