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

  // ---- a correction written after the last export attempt -----------------

  const attempted = {
    ...approved,
    status: 'export_attempted' as const,
    method: 'clipboard' as const,
    attempted_at: '2026-08-26T10:00:00Z',
  };
  const exportNote = {
    patientName: 'Jane Doe',
    chiefComplaint: 'Cough',
    noteText: 'Plan:\nFluids.',
    encounterDate: '2026-08-25',
  };

  it('will not confirm while a correction postdates the last export attempt, and says why', async () => {
    // The defect: an addendum written after the copy was exported, then Confirm
    // clicked — the ledger said Filed and the EMR held the uncorrected note.
    fetchEmrHandoff.mockResolvedValue({ data: attempted, error: null });
    render(
      <EmrHandoffCard
        noteId="note-1"
        documentHash="abc123"
        addenda={[correction({ id: 'late', createdAt: new Date('2026-08-26T10:30:00Z') })]}
      />,
    );

    await waitFor(() => expect(screen.getByText('Export attempted')).toBeTruthy());
    const confirm = screen.getByRole('button', { name: 'Confirm received in EMR' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(screen.getByText(/written after your last export attempt/i)).toBeTruthy();
    expect(screen.getByText(/Transcription error/)).toBeTruthy();
    fireEvent.click(confirm);
    expect(confirmEmrExport).not.toHaveBeenCalled();
  });

  it('treats a correction written at the very instant of the attempt as not yet exported', async () => {
    fetchEmrHandoff.mockResolvedValue({ data: attempted, error: null });
    render(
      <EmrHandoffCard noteId="note-1" documentHash="abc123" addenda={[correction({ id: 'tie', createdAt: new Date(attempted.attempted_at) })]} />,
    );
    await waitFor(() => expect(screen.getByText('Export attempted')).toBeTruthy());
    expect((screen.getByRole('button', { name: 'Confirm received in EMR' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('confirms normally when every correction was written before the last attempt', async () => {
    fetchEmrHandoff.mockResolvedValue({ data: attempted, error: null });
    render(
      <EmrHandoffCard
        noteId="note-1"
        documentHash="abc123"
        addenda={[correction({ id: 'early', createdAt: new Date('2026-08-26T09:00:00Z') })]}
      />,
    );
    await waitFor(() => expect(screen.getByText('Export attempted')).toBeTruthy());
    expect((screen.getByRole('button', { name: 'Confirm received in EMR' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/written after your last export attempt/i)).toBeNull();
  });

  it('is unblocked by exporting again, which records a later attempt', async () => {
    fetchEmrHandoff.mockResolvedValue({ data: attempted, error: null });
    recordEmrExportAttempt.mockResolvedValue({
      data: { ...attempted, attempted_at: '2026-08-26T11:00:00Z', retry_count: 1 },
      error: null,
    });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <EmrHandoffCard
        noteId="note-1"
        documentHash="abc123"
        exportNote={exportNote}
        addenda={[correction({ id: 'late', createdAt: new Date('2026-08-26T10:30:00Z') })]}
      />,
    );
    await waitFor(() => expect(screen.getByText(/written after your last export attempt/i)).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /Copy for/ }));
    await waitFor(() => expect(recordEmrExportAttempt).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/written after your last export attempt/i)).toBeNull());
    expect((screen.getByRole('button', { name: 'Confirm received in EMR' }) as HTMLButtonElement).disabled).toBe(false);
  });

  // ---- the copy carries the corrections -----------------------------------

  it('copies the note with its corrections after the signed text, even when the caller passed only the note', async () => {
    fetchEmrHandoff.mockResolvedValue({ data: approved, error: null });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <EmrHandoffCard noteId="note-1" documentHash="abc123" exportNote={exportNote} addenda={[correction({ id: 'a1' })]} />,
    );
    await waitFor(() => expect(screen.getByText('Awaiting EMR handoff')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /Copy for/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const copied = String((writeText.mock.calls[0] as unknown[])[0]);
    expect(copied).toContain('Fluids.');
    expect(copied).toContain('Dose corrected to 2.5 mg.');
    expect(copied).toContain('Reason for correction: Transcription error');
    expect(copied.indexOf('Fluids.')).toBeLessThan(copied.indexOf('Dose corrected'));
  });

  // ---- one section at a time ----------------------------------------------

  const sectioned = {
    ...exportNote,
    noteText: 'Subjective:\nCough for three days.\n\nAssessment:\nViral upper respiratory infection.\n\nPlan:\nFluids. Return if breathing worsens.',
  };
  const headings = ['Subjective', 'Assessment', 'Plan'];

  it('copies one section of the signed note at a time, and records one attempt for the pass', async () => {
    fetchEmrHandoff.mockResolvedValue({ data: approved, error: null });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<EmrHandoffCard noteId="note-1" documentHash="abc123" exportNote={sectioned} headings={headings} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy Assessment' })).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Copy Subjective' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy Plan' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Copy Assessment' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Viral upper respiratory infection.'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied Assessment' })).toBeTruthy());
    await waitFor(() => expect(recordEmrExportAttempt).toHaveBeenCalledTimes(1));
    expect(recordEmrExportAttempt.mock.calls[0]![0]).toMatchObject({ noteId: 'note-1', method: 'clipboard' });

    fireEvent.click(screen.getByRole('button', { name: 'Copy Plan' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('Fluids. Return if breathing worsens.'));
    // "Copied Plan" renders after the point where a second attempt would be recorded.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied Plan' })).toBeTruthy());
    // Still one attempt: four "retries" for one paste-by-section filing would misstate the ledger.
    expect(recordEmrExportAttempt).toHaveBeenCalledTimes(1);
  });

  it('tries the ledger again on the next section when recording the pass failed', async () => {
    fetchEmrHandoff.mockResolvedValue({ data: approved, error: null });
    recordEmrExportAttempt.mockResolvedValueOnce({ data: null, error: { message: 'Network unavailable' } });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<EmrHandoffCard noteId="note-1" documentHash="abc123" exportNote={sectioned} headings={headings} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy Assessment' })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Copy Assessment' }));
    await waitFor(() => expect(recordEmrExportAttempt).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Copy Plan' }));
    await waitFor(() => expect(recordEmrExportAttempt).toHaveBeenCalledTimes(2));

    // Recorded on the retry; later sections add nothing more.
    fireEvent.click(screen.getByRole('button', { name: 'Copy Subjective' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied Subjective' })).toBeTruthy());
    expect(recordEmrExportAttempt).toHaveBeenCalledTimes(2);
  });

  it('offers only the whole-note copy for a corrected note, and says why', async () => {
    fetchEmrHandoff.mockResolvedValue({ data: approved, error: null });
    render(
      <EmrHandoffCard noteId="note-1" documentHash="abc123" exportNote={sectioned} headings={headings} addenda={[correction({ id: 'a1' })]} />,
    );
    await waitFor(() => expect(screen.getByText(/copy the whole note: a single section would leave them out/)).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Copy Plan' })).toBeNull();
    expect(screen.getByRole('button', { name: /Copy for/ })).toBeTruthy();
  });

  it('offers no section copies when the note does not carry its headings', async () => {
    fetchEmrHandoff.mockResolvedValue({ data: approved, error: null });
    render(<EmrHandoffCard noteId="note-1" documentHash="abc123" exportNote={exportNote} headings={['History', 'Plan']} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Copy for/ })).toBeTruthy());
    // One section found is the whole note; nothing to split.
    expect(screen.queryByTestId('emr-section-copy')).toBeNull();
  });

  it('downloads the note with its corrections', async () => {
    fetchEmrHandoff.mockResolvedValue({ data: approved, error: null });
    const blobs: Blob[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    Object.defineProperty(URL, 'createObjectURL', { value: (b: Blob) => { blobs.push(b); return 'blob:x'; }, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: () => undefined, configurable: true });
    render(
      <EmrHandoffCard noteId="note-1" documentHash="abc123" exportNote={exportNote} addenda={[correction({ id: 'a1' })]} />,
    );
    await waitFor(() => expect(screen.getByText('Awaiting EMR handoff')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Download .txt' }));
    await waitFor(() => expect(blobs).toHaveLength(1));
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blobs[0]!);
    });
    expect(text).toContain('Dose corrected to 2.5 mg.');
    expect(text).toContain('Reason for correction: Transcription error');
  });
});
