// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ClinicalAlert, ClinicalAlertsState } from '@/hooks/useClinicalAlerts';

const mocks = vi.hoisted(() => ({
  state: null as unknown as ClinicalAlertsState,
  generate: vi.fn(),
  dismiss: vi.fn(),
  refetch: vi.fn(),
  enabledOption: undefined as boolean | undefined,
}));

vi.mock('@/hooks/useClinicalAlerts', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useClinicalAlerts')>('@/hooks/useClinicalAlerts');
  return {
    ...actual,
    useClinicalAlerts: (_patientId?: string, options?: { enabled?: boolean }) => {
      mocks.enabledOption = options?.enabled;
      return mocks.state;
    },
  };
});

import { ClinicalAlertsWidget } from './ClinicalAlertsWidget';

const alert = (id: string, severity: ClinicalAlert['severity'], minutesAgo: number, over: Partial<ClinicalAlert> = {}): ClinicalAlert => ({
  id, severity, alertType: 'abnormal-vital', title: `Title ${id}`, description: `Description ${id}`, isDismissed: false,
  patientId: `pat-${id}`, patientName: `Patient ${id}`, createdAt: new Date(Date.UTC(2026, 5, 1, 12, 0) - minutesAgo * 60_000), ...over,
});

function setState(alerts: ClinicalAlert[], over: Partial<ClinicalAlertsState> = {}) {
  mocks.state = {
    alerts, loading: false, loadFailed: false, fetchAlerts: mocks.refetch, generateAlerts: mocks.generate, dismissAlert: mocks.dismiss,
    criticalCount: alerts.filter((a) => a.severity === 'critical').length, warningCount: alerts.filter((a) => a.severity === 'warning').length, ...over,
  };
}

beforeEach(() => {
  mocks.generate.mockReset();
  mocks.dismiss.mockReset();
  mocks.refetch.mockReset();
});
afterEach(cleanup);

describe('the clinical alerts widget', () => {
  it('lists critical alerts first, then warnings, newest first within each', () => {
    setState([alert('w-old', 'warning', 90), alert('c-old', 'critical', 60), alert('w-new', 'warning', 5), alert('c-new', 'critical', 10), alert('i', 'info', 1)]);
    render(<ClinicalAlertsWidget />);
    const titles = screen.getAllByText(/^Title /).map((el) => el.textContent);
    expect(titles).toEqual(['Title c-new', 'Title c-old', 'Title w-new', 'Title w-old', 'Title i']);
  });

  it('opens the patient’s chart from a row when it is given a way to', () => {
    setState([alert('a', 'critical', 1)]);
    const onSelectPatient = vi.fn();
    render(<ClinicalAlertsWidget onSelectPatient={onSelectPatient} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open the chart for Patient a: Title a' }));
    expect(onSelectPatient).toHaveBeenCalledWith('pat-a', 'Patient a');
  });

  it('leaves rows as plain text without onSelectPatient, and for an alert with no patient', () => {
    setState([alert('a', 'critical', 1), alert('b', 'warning', 2, { patientId: undefined })]);
    const { rerender } = render(<ClinicalAlertsWidget />);
    expect(screen.queryByRole('button', { name: /Open the chart/ })).toBeNull();
    rerender(<ClinicalAlertsWidget onSelectPatient={vi.fn()} />);
    expect(screen.getAllByRole('button', { name: /Open the chart/ })).toHaveLength(1);
  });

  it('shows three rows compactly and expands the rest in place', () => {
    setState(Array.from({ length: 7 }, (_, i) => alert(`a${i}`, 'warning', i)));
    render(<ClinicalAlertsWidget compact />);
    expect(screen.getAllByText(/^Title /)).toHaveLength(3);
    const more = screen.getByRole('button', { name: '+4 more alerts' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(screen.getAllByText(/^Title /)).toHaveLength(7);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer alerts' }));
    expect(screen.getAllByText(/^Title /)).toHaveLength(3);
  });

  it('has no "+N more" when everything fits', () => {
    setState([alert('a', 'warning', 1)]);
    render(<ClinicalAlertsWidget compact />);
    expect(screen.queryByRole('button', { name: /more alerts/ })).toBeNull();
  });

  it('uses the list it is handed and does not load a second one', () => {
    const shared: ClinicalAlertsState = { ...({} as ClinicalAlertsState), alerts: [alert('a', 'critical', 1)], loading: false, loadFailed: false,
      fetchAlerts: vi.fn(), generateAlerts: mocks.generate, dismissAlert: mocks.dismiss, criticalCount: 1, warningCount: 0 };
    setState([]);
    render(<ClinicalAlertsWidget patientId="pat-a" alertsState={shared} />);
    expect(screen.getByText('Title a')).toBeTruthy();
    expect(mocks.enabledOption).toBe(false);
    expect(mocks.generate).toHaveBeenCalled();
  });

  it('dismisses through the list it shows', () => {
    setState([alert('a', 'critical', 1)]);
    render(<ClinicalAlertsWidget />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(mocks.dismiss).toHaveBeenCalledWith('a');
  });

  it('says the alerts could not be loaded, with a retry, rather than showing nothing', () => {
    setState([], { loadFailed: true });
    render(<ClinicalAlertsWidget />);
    expect(screen.getByRole('alert').textContent).toContain('Clinical alerts could not be loaded.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mocks.refetch).toHaveBeenCalled();
  });

  it('shows nothing when there are simply no alerts', () => {
    setState([]);
    const { container } = render(<ClinicalAlertsWidget />);
    expect(container.textContent).toBe('');
  });
});
