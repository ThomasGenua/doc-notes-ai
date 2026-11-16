// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { EmrHandoffCard } from './EmrHandoffCard';

const fetchEmrHandoff = vi.fn();
const recordEmrExportAttempt = vi.fn();
const confirmEmrExport = vi.fn();

vi.mock('@/lib/emrHandoff', async () => {
  const actual = await vi.importActual<typeof import('@/lib/emrHandoff')>('@/lib/emrHandoff');
  return {
    ...actual,
    fetchEmrHandoff: (...args: unknown[]) => fetchEmrHandoff(...args),
    recordEmrExportAttempt: (...args: unknown[]) => recordEmrExportAttempt(...args),
    confirmEmrExport: (...args: unknown[]) => confirmEmrExport(...args),
  };
});

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

const approved = {
  id: 'h1',
  note_id: 'note-1',
  physician_id: 'phys-1',
  appointment_id: null,
  patient_id: 'pat-1',
  status: 'approved' as const,
  destination: 'clinic EMR',
  method: null,
  document_hash: 'abc123',
  attempted_at: null,
  attempted_by: null,
  confirmed_at: null,
  confirmed_by: null,
  failure_code: null,
  retry_count: 0,
  created_at: '2026-08-25T00:00:00Z',
  updated_at: '2026-08-25T00:00:00Z',
};

describe('EmrHandoffCard', () => {
  beforeEach(() => {
    fetchEmrHandoff.mockResolvedValue({ data: approved, error: null });
    recordEmrExportAttempt.mockResolvedValue({
      data: { ...approved, status: 'export_attempted', method: 'download', attempted_at: '2026-08-25T00:01:00Z' },
      error: null,
    });
    confirmEmrExport.mockResolvedValue({
      data: { ...approved, status: 'export_confirmed', confirmed_at: '2026-08-25T00:02:00Z' },
      error: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('says the clinic EMR is the system of record and that approval is not a filing', async () => {
    render(<EmrHandoffCard noteId="note-1" documentHash="abc123" />);
    await waitFor(() => expect(screen.getByText('Awaiting EMR handoff')).toBeTruthy());
    expect(screen.getByText(/certified EMR is the system of record/i)).toBeTruthy();
    expect(screen.getByText(/did not file the document in the EMR/i)).toBeTruthy();
  });

  it('records an attempt before allowing confirmation', async () => {
    render(<EmrHandoffCard noteId="note-1" documentHash="abc123" />);
    await waitFor(() => expect(screen.getByText('Record export attempt')).toBeTruthy());
    const confirm = screen.getByRole('button', { name: 'Confirm received in EMR' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Record export attempt' }));
    await waitFor(() => expect(recordEmrExportAttempt).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('Export attempted')).toBeTruthy());
    expect((screen.getByRole('button', { name: 'Confirm received in EMR' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });
});
