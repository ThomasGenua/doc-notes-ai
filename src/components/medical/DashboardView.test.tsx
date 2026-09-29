// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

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
