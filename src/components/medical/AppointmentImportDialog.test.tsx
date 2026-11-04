// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppointmentImportButton } from './AppointmentImportDialog';
import { IMPORT_COLUMNS } from '@/lib/appointmentImport';
import { LanguageContext } from '@/lib/uiLanguageContext';
import { translatorFor } from '@/lib/uiMessages';

const state = vi.hoisted(() => ({ user: 'doctor' as string | null, rpc: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: state.user ? { id: state.user } : null }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: state.rpc } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); state.user = 'doctor'; });
const csv = `${IMPORT_COLUMNS.join(',')}\nbook-1,,Synthetic Patient,2026-11-04T09:00:00-05:00,30,follow-up,Review this note`;
function upload(text = csv) {
  const file = new File([text], 'appointments.csv', { type: 'text/csv' });
  Object.defineProperty(file, 'arrayBuffer', { value: async () => new TextEncoder().encode(text).buffer });
  fireEvent.change(screen.getByLabelText('Appointment CSV'), { target: { files: [file] } });
}
const preview = { row_number: 2, status: 'ready', message: 'Unlinked: review identity' };

it('previews without persistence and requires row review plus clinician confirmation', async () => {
  const onImported = vi.fn();
  state.rpc.mockResolvedValueOnce({ data: [preview], error: null })
    .mockResolvedValueOnce({ data: [{ ...preview, status: 'imported' }], error: null });
  render(<AppointmentImportButton onImported={onImported} />);
  fireEvent.click(screen.getByText('Import appointment CSV'));
  upload();
  await screen.findByText('ready: Unlinked: review identity');
  expect(state.rpc).toHaveBeenCalledTimes(1);
  expect(state.rpc.mock.calls[0][1].p_confirm).toBe(false);
  const save = screen.getByRole('button', { name: /Confirm import/ }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: /Review record 2 and save unlinked/ }));
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: /I am the reviewing clinician/ }));
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  await screen.findByText('1 appointments imported; 0 duplicates skipped.');
  expect(state.rpc.mock.calls[1][1]).toMatchObject({ p_confirm: true, p_time_zone: 'America/Toronto' });
  expect(JSON.parse(state.rpc.mock.calls[1][1].p_rows)).toEqual([expect.objectContaining({ patient_id: '', reviewed_unlinked: true })]);
  expect(onImported).toHaveBeenCalledOnce();
  expect(save.disabled).toBe(true);
});

it('never offers to save invalid rows and clears approval when another file is uploaded', async () => {
  state.rpc.mockResolvedValue({ data: [preview], error: null });
  render(<AppointmentImportButton onImported={vi.fn()} />);
  fireEvent.click(screen.getByText('Import appointment CSV'));
  upload();
  await screen.findByText('ready: Unlinked: review identity');
  fireEvent.click(screen.getByRole('checkbox', { name: /Review record 2/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /I am the reviewing clinician/ }));
  upload(csv.replace(',30,', ',0,'));
  await screen.findByText(/error: duration_minutes/);
  expect(state.rpc).toHaveBeenCalledTimes(1);
  expect((screen.getByRole('button', { name: /Confirm import of 0/ }) as HTMLButtonElement).disabled).toBe(true);
});

it('shows server row errors after revalidation without reporting success', async () => {
  state.rpc.mockResolvedValueOnce({ data: [preview], error: null }).mockResolvedValueOnce({
    data: [{ ...preview, status: 'error', message: 'Overlaps an existing appointment' }], error: null,
  });
  const onImported = vi.fn();
  render(<AppointmentImportButton onImported={onImported} />);
  fireEvent.click(screen.getByText('Import appointment CSV'));
  upload();
  await screen.findByText('ready: Unlinked: review identity');
  fireEvent.click(screen.getByRole('checkbox', { name: /Review record 2/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /I am the reviewing clinician/ }));
  fireEvent.click(screen.getByRole('button', { name: /Confirm import/ }));
  await screen.findByText(/No appointments were saved/);
  expect(onImported).not.toHaveBeenCalled();
});

it('discards staged PHI across accounts and disables import when signed out', async () => {
  state.rpc.mockResolvedValue({ data: [preview], error: null });
  const view = render(<AppointmentImportButton onImported={vi.fn()} />);
  fireEvent.click(screen.getByText('Import appointment CSV'));
  upload();
  await screen.findByText(/Synthetic Patient/);
  state.user = 'other-doctor';
  view.rerender(<AppointmentImportButton onImported={vi.fn()} />);
  await waitFor(() => expect(screen.queryByText(/Synthetic Patient/)).toBeNull());
  state.user = null;
  view.rerender(<AppointmentImportButton onImported={vi.fn()} />);
  expect((screen.getByText('Import appointment CSV') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('localizes review controls without translating source patient names, notes or timestamps', async () => {
  state.rpc.mockResolvedValue({ data: [{ ...preview, message: 'Unlinked: review identity before saving without a chart link' }], error: null });
  const ui = translatorFor('fr');
  render(<LanguageContext.Provider value={{ language: 'fr', setLanguage: vi.fn(), t: value => value, ui }}>
    <AppointmentImportButton onImported={vi.fn()} />
  </LanguageContext.Provider>);
  fireEvent.click(screen.getByText(ui('Import appointment CSV')));
  const file = new File([csv], 'appointments.csv', { type: 'text/csv' });
  Object.defineProperty(file, 'arrayBuffer', { value: async () => new TextEncoder().encode(csv).buffer });
  fireEvent.change(screen.getByLabelText(ui('Appointment CSV')), { target: { files: [file] } });
  await screen.findByText(/Synthetic Patient/);
  expect(screen.getByText('Review this note')).toBeTruthy();
  expect(screen.getByRole('cell', { name: '2026-11-04T09:00:00-05:00' })).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: ui('Review record {record} and save unlinked without a chart', { record: 2 }) })).toBeTruthy();
  expect(screen.queryByText('UNLINKED - identity review required')).toBeNull();
});
