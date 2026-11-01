// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { format } from 'date-fns';
const today = new Date();
const user = { id: 'doctor-1' };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => {
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'gte', 'lte']) chain[method] = () => chain;
  chain.order = async () => ({ data: [{ id: 'appointment-1', patient_id: 'patient-1', patient_name: 'Test Patient', scheduled_at: today.toISOString(), created_at: today.toISOString(), updated_at: today.toISOString(), status: 'checked-in', appointment_type: 'follow-up', duration_minutes: 30 }], error: null });
  return chain;
} } }));
import { AppointmentCalendarView } from './AppointmentCalendarView';
afterEach(cleanup);
it('opens the linked patient and starts the selected checked-in consultation', async () => {
  const open = vi.fn(), start = vi.fn();
  render(<AppointmentCalendarView onNewAppointment={vi.fn()} onSelectAppointment={vi.fn()} onOpenPatient={open} onStartEncounter={start} />);
  fireEvent.click(screen.getByRole('button', { name: format(today, 'EEEE, MMMM d, yyyy') }));
  fireEvent.click(await screen.findByRole('button', { name: 'Open patient' }));
  expect(open).toHaveBeenCalledWith('patient-1');
  fireEvent.click(screen.getByRole('button', { name: 'Start consultation' }));
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ id: 'appointment-1', patientId: 'patient-1' }));
});
