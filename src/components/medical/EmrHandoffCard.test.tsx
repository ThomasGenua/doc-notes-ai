// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { EmrHandoffCard } from './EmrHandoffCard';
import type { NoteAddendum } from '@/lib/addenda';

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

  // ---- corrections made after the note was filed --------------------------

  const confirmedAt = '2026-08-25T00:02:00Z';
  const confirmed = { ...approved, status: 'export_confirmed' as const, confirmed_at: confirmedAt };

  const correction = (over: Partial<NoteAddendum> & { id: string }): NoteAddendum => ({
    body: 'Dose corrected to 2.5 mg.',
    reason: 'Transcription error',
    createdAt: new Date('2026-08-26T09:00:00Z'),
    ...over,
  });

  it('reports the handoff as done when nothing was written after it', async () => {
    fetchEmrHandoff.mockResolvedValue({ data: confirmed, error: null });
    render(<EmrHandoffCard noteId="note-1" documentHash="abc123" addenda={[]} />);

    await waitFor(() => expect(screen.getByText('Filed in clinic EMR')).toBeTruthy());
    // Nothing left to do, so nothing is offered.
    expect(screen.queryByRole('button', { name: 'Record export attempt' })).toBeNull();
  });

  it('does not count a correction written before the handoff', async () => {
    fetchEmrHandoff.mockResolvedValue({ data: confirmed, error: null });
    render(
      <EmrHandoffCard
        noteId="note-1"
        documentHash="abc123"
        addenda={[correction({ id: 'earlier', createdAt: new Date('2026-08-24T09:00:00Z') })]}
      />,
    );

    await waitFor(() => expect(screen.getByText('Filed in clinic EMR')).toBeTruthy());
    expect(screen.queryByText(/amended since/i)).toBeNull();
  });

  it('says the filed copy is out of date when the note was corrected afterwards', async () => {
    // The defect: this used to read "Filed in clinic EMR" with no controls at
    // all, while the EMR held a document without the correction in it.
    fetchEmrHandoff.mockResolvedValue({ data: confirmed, error: null });
    render(
      <EmrHandoffCard noteId="note-1" documentHash="abc123" addenda={[correction({ id: 'a1' })]} />,
    );

    await waitFor(() => expect(screen.getByText(/amended since/i)).toBeTruthy());
    expect(screen.getByText(/the copy in the EMR predates 1 addendum/i)).toBeTruthy();
    // The reason for each correction, so it is clear what the EMR is missing.
    expect(screen.getByText(/Transcription error/)).toBeTruthy();
    // And it says which exports actually carry corrections.
    expect(screen.getByText(/Clinical Note Summary, SOAP Note, Referral Letter/)).toBeTruthy();
  });

  it('re-opens the controls so an amended note can be filed again', async () => {
    fetchEmrHandoff.mockResolvedValue({ data: confirmed, error: null });
    recordEmrExportAttempt.mockResolvedValue({
      // The server clears the old confirmation when it re-opens a handoff, so
      // the row cannot claim to be confirmed and awaiting confirmation at once.
      data: { ...confirmed, status: 'export_attempted', confirmed_at: null, attempted_at: '2026-08-26T10:00:00Z' },
      error: null,
    });
    render(
      <EmrHandoffCard noteId="note-1" documentHash="abc123" addenda={[correction({ id: 'a1' })]} />,
    );

    await waitFor(() => expect(screen.getByText(/amended since/i)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Record export attempt' }));

    await waitFor(() => expect(recordEmrExportAttempt).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('Export attempted')).toBeTruthy());
    expect(
      (screen.getByRole('button', { name: 'Confirm received in EMR' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('pluralises the count of what the EMR is missing', async () => {
    fetchEmrHandoff.mockResolvedValue({ data: confirmed, error: null });
    render(
      <EmrHandoffCard
        noteId="note-1"
        documentHash="abc123"
        addenda={[correction({ id: 'a1' }), correction({ id: 'a2', reason: 'Result arrived later' })]}
      />,
    );

    await waitFor(() => expect(screen.getByText(/predates 2 addenda/i)).toBeTruthy());
  });
});
