// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppointmentCalendarView } from './AppointmentCalendarView';
const state = vi.hoisted(() => ({ error: false, userId: 'doctor' as string | null, requests: 0, instant: '2026-11-01T15:00:00Z', ranges: [] as string[][] }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: state.userId ? { id: state.userId } : null }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => {
  state.requests++;
  const chain = { select: () => chain, eq: () => chain,
    gte: (field: string, value: string) => { state.ranges.push(['gte', field, value]); return chain; },
    lt: (field: string, value: string) => { state.ranges.push(['lt', field, value]); return chain; }, order: () => chain,
    then: (resolve: (value: unknown) => void) => Promise.resolve({ error: state.error ? { message: 'Unavailable' } : null, data: [{
      id: 'appointment-1', patient_id: 'patient-1', patient_name: 'Synthetic Patient', scheduled_at: state.instant,
      status: 'checked-in', appointment_type: 'follow-up', duration_minutes: 30, created_at: '2026-11-01', updated_at: '2026-11-01',
    }] }).then(resolve) };
  return chain;
} } }));
afterEach(() => { cleanup(); state.error = false; state.userId = 'doctor'; state.requests = 0; state.instant = '2026-11-01T15:00:00Z'; state.ranges = []; vi.useRealTimers(); });
it('opens the linked patient and starts the selected consultation with one click each', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-01T12:00:00Z'));
  const patient = vi.fn(), start = vi.fn().mockResolvedValue(true);
  render(<AppointmentCalendarView onNewAppointment={vi.fn()} onSelectAppointment={vi.fn()} onOpenPatient={patient} onStartConsultation={start} />);
  fireEvent.click(screen.getByRole('button', { name: /^November 2026 1(?:\s|$)/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Open patient' }));
  expect(patient).toHaveBeenCalledWith('patient-1');
  fireEvent.click(screen.getByRole('button', { name: 'Start consultation' }));
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ id: 'appointment-1', patientId: 'patient-1' }));
});
it('shows failed appointment loads with a retry', async () => {
  state.error = true;
  render(<AppointmentCalendarView onNewAppointment={vi.fn()} onSelectAppointment={vi.fn()} />);
  expect((await screen.findByRole('alert')).textContent).toContain('Appointments could not be loaded');
});
it('groups late appointments under the clinic day and fetches half-open clinic month boundaries', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-02T02:30:00Z')); state.instant = '2026-11-02T02:30:00Z';
  render(<AppointmentCalendarView onNewAppointment={vi.fn()} onSelectAppointment={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /^November 2026 1(?:\s|$)/ }));
  await screen.findByText('Synthetic Patient'); expect(screen.getByText(/9:30/)).toBeTruthy();
  expect(state.ranges).toContainEqual(['gte', 'scheduled_at', '2026-11-01T04:00:00.000Z']);
  expect(state.ranges).toContainEqual(['lt', 'scheduled_at', '2026-12-06T05:00:00.000Z']);
});
it('keeps fetch dependencies stable and clears the old account appointments on sign-out', async () => {
  vi.useFakeTimers({toFake: ['Date']}); vi.setSystemTime(new Date('2026-11-01T12:00:00Z'));
  const props = {onNewAppointment: vi.fn(), onSelectAppointment: vi.fn()};
  const view = render(<AppointmentCalendarView {...props} />);
  fireEvent.click(screen.getByRole('button', {name: /^November 2026 1(?:\s|$)/}));
  expect((await screen.findAllByText('Synthetic Patient')).length).toBeGreaterThan(0);
  view.rerender(<AppointmentCalendarView {...props} />);
  expect(state.requests).toBe(1);
  state.userId = null; view.rerender(<AppointmentCalendarView {...props} />);
  await waitFor(() => expect(screen.queryByText('Synthetic Patient')).toBeNull());
  expect(state.requests).toBe(1);
});
