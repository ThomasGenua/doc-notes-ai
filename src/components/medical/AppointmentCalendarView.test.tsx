// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppointmentCalendarView } from './AppointmentCalendarView';
const state = vi.hoisted(() => ({ error: false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'doctor' } }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => {
  const chain = { select: () => chain, eq: () => chain, gte: () => chain, lte: () => chain, order: () => chain,
    then: (resolve: (value: unknown) => void) => Promise.resolve({ error: state.error ? { message: 'Unavailable' } : null, data: [{
      id: 'appointment-1', patient_id: 'patient-1', patient_name: 'Synthetic Patient', scheduled_at: '2026-11-01T15:00:00Z',
      status: 'checked-in', appointment_type: 'follow-up', duration_minutes: 30, created_at: '2026-11-01', updated_at: '2026-11-01',
    }] }).then(resolve) };
  return chain;
} } }));
afterEach(() => { cleanup(); state.error = false; vi.useRealTimers(); });
it('opens the linked patient and starts the selected consultation with one click each', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-01T12:00:00Z'));
  const patient = vi.fn(), start = vi.fn().mockResolvedValue(true);
  render(<AppointmentCalendarView onNewAppointment={vi.fn()} onSelectAppointment={vi.fn()} onOpenPatient={patient} onStartConsultation={start} />);
  fireEvent.click(screen.getByRole('button', { name: '2026-11-01' }));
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
