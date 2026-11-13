// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { AppointmentFormView } from './AppointmentFormView';
import type { Appointment } from '@/types/medical';
import { translatorFor } from '@/lib/uiMessages';
import type { Language } from '@/lib/uiLanguage';

const state = vi.hoisted(() => ({ read: vi.fn(), writes: vi.fn(), success: vi.fn(), error: vi.fn(), language: 'en' as Language, ranges: [] as string[][] }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'doctor' } }) }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => ({ logAction: vi.fn() }) }));
vi.mock('@/hooks/useUiTranslation', () => ({ useUiLanguage: () => state.language, useUiTranslation: () => translatorFor(state.language) }));
vi.mock('sonner', () => ({ toast: { success: state.success, error: state.error } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => {
  let values: unknown;
  const chain = { select: () => chain, eq: () => chain, neq: () => chain, single: () => chain,
    gte: (field: string, value: string) => { state.ranges.push(['gte', field, value]); return chain; },
    lt: (field: string, value: string) => { state.ranges.push(['lt', field, value]); return chain; },
    update: (body: unknown) => { values = body; return chain; }, insert: (body: unknown) => { values = body; return chain; },
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(values ? state.writes(values) : state.read()).then(resolve, reject) };
  return chain;
} } }));
// Native controls keep these tests about calendar values and API writes, not Radix internals.
vi.mock('@/components/ui/select', () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (value: string) => void; children: ReactNode }) => <select aria-label={value} value={value} onChange={event => onValueChange(event.target.value)}>{children}</select>,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => <option value={value}>{children}</option>,
  SelectTrigger: () => null, SelectValue: () => null,
}));
vi.mock('@/components/ui/popover', () => ({ Popover: ({ children }: { children: ReactNode }) => <>{children}</>, PopoverTrigger: ({ children }: { children: ReactNode }) => <>{children}</>, PopoverContent: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock('@/components/ui/calendar', () => ({ Calendar: ({ onSelect }: { onSelect: (date: Date) => void }) => <button onClick={() => onSelect(new Date(2026, 2, 8))}>Test DST date</button> }));
const appointment = (scheduledAt = new Date('2026-11-02T02:30:00Z')) => ({ id: 'a', patientId: 'p', patientName: 'Synthetic Patient', appointmentType: 'follow-up', scheduledAt, durationMinutes: 30, status: 'scheduled', createdAt: scheduledAt, updatedAt: scheduledAt }) as Appointment;
const props = () => ({ appointment: appointment(), patients: [], isNew: false, onBack: vi.fn() });
beforeEach(() => { state.language = 'en'; state.ranges = []; state.read.mockReset().mockResolvedValue({ data: [], error: null }); state.writes.mockReset().mockResolvedValue({ data: { id: 'a' }, error: null }); state.success.mockReset(); state.error.mockReset(); });
afterEach(cleanup);

it('round-trips a late clinic-day visit unchanged on any device timezone', async () => {
  render(<AppointmentFormView {...props()} />);
  expect(screen.getByRole('combobox', { name: '21:30' })).toBeTruthy();
  expect(screen.getByText('November 1, 2026')).toBeTruthy();
  await waitFor(() => expect((screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(state.writes).toHaveBeenCalledWith(expect.objectContaining({ scheduled_at: '2026-11-02T02:30:00.000Z', overlap_override: false })));
  expect(state.ranges).toContainEqual(['lt', 'scheduled_at', '2026-11-02T05:00:00.000Z']);
});
it('sends an acknowledged overlap override and does not overwrite the appointment status', async () => {
  state.read.mockResolvedValue({ data: [{ id: 'overlap', patient_name: 'Other', scheduled_at: '2026-11-02T02:30:00Z', duration_minutes: 30, appointment_type: 'follow-up' }], error: null });
  render(<AppointmentFormView {...props()} />);
  await screen.findByText('Scheduling Conflict Detected'); fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  expect(state.writes).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox')); fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(state.writes).toHaveBeenCalled());
  expect(state.writes.mock.calls[0][0].overlap_override).toBe(true); expect(state.writes.mock.calls[0][0]).not.toHaveProperty('status');
});
it('keeps a recurrence end date a calendar day on east- and west-of-UTC devices', async () => {
  const row = { ...appointment(), isRecurring: true, recurrenceEndDate: new Date(2026, 11, 31) };
  render(<AppointmentFormView {...props()} appointment={row} />);
  await waitFor(() => expect((screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(state.writes).toHaveBeenCalledWith(expect.objectContaining({ recurrence_end_date: '2026-12-31' })));
});
it('ignores an old conflict response after the time changes', async () => {
  let resolveOld!: (value: unknown) => void;
  state.read.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
  render(<AppointmentFormView {...props()} />);
  fireEvent.change(screen.getByRole('combobox', { name: '21:30' }), { target: { value: '09:00' } });
  await waitFor(() => expect((screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement).disabled).toBe(false));
  await act(async () => resolveOld({ data: null, error: { message: 'Old failure' } }));
  expect(screen.queryByRole('alert')).toBeNull();
});
it('does not submit a nonexistent DST time or a failed schedule check', async () => {
  const view = render(<AppointmentFormView {...props()} appointment={appointment(new Date('2026-03-07T07:30:00Z'))} />);
  fireEvent.click(screen.getByText('Test DST date'));
  await screen.findByText('This clinic time is invalid or ambiguous because of a clock change. Choose another time.');
  expect((screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement).disabled).toBe(true);
  expect(state.writes).not.toHaveBeenCalled(); view.unmount();
  state.read.mockResolvedValue({ data: null, error: { message: 'Failed' } }); render(<AppointmentFormView {...props()} />);
  await screen.findByText('The schedule could not be checked. Select the date again to retry.');
  expect((screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement).disabled).toBe(true);
  state.read.mockResolvedValue({ data: [], error: null }); fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect((screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement).disabled).toBe(false));
});
it.each(['fr', 'es', 'pt-BR', 'zh-Hans', 'ja', 'it'] as Language[])('translates scheduling errors in %s', async language => {
  state.language = language; state.read.mockResolvedValue({ data: null, error: { message: 'Failed' } });
  render(<AppointmentFormView {...props()} />); const ui = translatorFor(language);
  await screen.findByText(ui('The schedule could not be checked. Select the date again to retry.'));
  expect(screen.getByRole('heading', { name: ui('Edit Appointment') })).toBeTruthy();
});
