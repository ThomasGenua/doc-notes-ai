// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
const transcribe = vi.hoisted(() => vi.fn());
const status = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ transcribeAudio: transcribe, apiPost: status }));
vi.mock('@/hooks/useDesktop', () => ({ useDesktop: () => ({ available: true, ready: true }) }));
import { DesktopRecoveryPanel } from './DesktopRecoveryPanel';
import type { DesktopBridge, RecoverySegment } from '@/lib/desktop';
const patient = '22222222-2222-4222-8222-222222222222';
const rows: RecoverySegment[] = [0, 1].map(sequence => ({ id: `segment-${sequence}`, recordingId: 'recording', patientId: patient,
  visitId: 'visit', appointmentId: null,
  sequence, durationSeconds: 1, size: 32000, createdAt: Date.now(), expiresAt: Date.now() + 60000 }));
beforeEach(() => {
  status.mockReset().mockResolvedValue({ data: { imported: false, available: true } });
  transcribe.mockReset(); transcribe.mockResolvedValue({ data: { text: 'Synthetic transcript.' }, error: null });
  window.gptdocDesktop = { listRecovery: vi.fn(async () => rows),
    readRecovery: vi.fn(async id => ({ ...rows.find(row => row.id === id)!, bytes: new Uint8Array(32000) })),
    removeRecovery: vi.fn(async () => {}) } as unknown as DesktopBridge;
});
afterEach(() => { cleanup(); delete window.gptdocDesktop; });
it('checks the durable receipt before transcribing after a restart', async () => {
  status.mockResolvedValue({ data: { imported: true, available: false } });
  render(<DesktopRecoveryPanel patientId={patient} consented disabled={false} refresh={0} onRestore={vi.fn()} />);
  fireEvent.click(await screen.findByText('Transcribe for review'));
  await screen.findByText(/already imported, or its original visit/); expect(transcribe).not.toHaveBeenCalled();
});
it('keeps a failed import available for retry and uses the encounter language', async () => {
  const restore = vi.fn().mockRejectedValueOnce(Error('Offline')).mockResolvedValue(undefined);
  render(<DesktopRecoveryPanel patientId={patient} language="fr" consented disabled={false} refresh={0} onRestore={restore} />);
  fireEvent.click(await screen.findByText('Transcribe for review')); await screen.findByLabelText('Recovered transcript for review');
  expect(transcribe.mock.calls[0][3]).toBe('fr');
  fireEvent.click(screen.getByText('Use reviewed transcript in empty visit')); await screen.findByText(/import was not confirmed/);
  expect(screen.getByLabelText('Recovered transcript for review')).toBeTruthy();
  fireEvent.click(screen.getByText('Use reviewed transcript in empty visit')); await waitFor(() => expect(restore).toHaveBeenCalledTimes(2));
});
it('refuses another visit for the same patient and legacy unbound audio', async () => {
  const view = render(<DesktopRecoveryPanel patientId={patient} visitId="other-visit" consented disabled={false} refresh={0} onRestore={vi.fn()} />);
  expect((await screen.findByText('Transcribe for review') as HTMLButtonElement).disabled).toBe(true);
  view.unmount(); vi.mocked(window.gptdocDesktop!.listRecovery).mockResolvedValue(rows.map(row => ({ ...row, visitId: undefined })));
  render(<DesktopRecoveryPanel patientId={patient} consented disabled={false} refresh={0} onRestore={vi.fn()} />);
  expect((await screen.findByText('Transcribe for review') as HTMLButtonElement).disabled).toBe(true); expect(transcribe).not.toHaveBeenCalled();
});
it('requires consent, reviews all parts, and never automatically imports text', async () => {
  const restore = vi.fn(); const props = { patientId: patient, consented: false, disabled: false, refresh: 0, onRestore: restore };
  const view = render(<DesktopRecoveryPanel {...props} />);
  const button = await screen.findByText('Transcribe for review');
  expect((button as HTMLButtonElement).disabled).toBe(true); expect(transcribe).not.toHaveBeenCalled();
  view.rerender(<DesktopRecoveryPanel {...props} consented />); fireEvent.click(button);
  await screen.findByLabelText('Recovered transcript for review');
  expect(transcribe).toHaveBeenCalledTimes(2); expect(restore).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Use reviewed transcript in empty visit'));
  expect(restore).toHaveBeenCalledWith('Synthetic transcript.\n\nSynthetic transcript.', { recordingId: 'recording', visitId: 'visit' });
  await waitFor(() => expect((screen.getByText('Transcribe for review') as HTMLButtonElement).disabled).toBe(true));
});
it('does not offer a partial transcript after one part fails', async () => {
  transcribe.mockResolvedValueOnce({ data: { text: 'Partial' }, error: null }).mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
  const restore = vi.fn(); render(<DesktopRecoveryPanel patientId={patient} consented disabled={false} refresh={0} onRestore={restore} />);
  fireEvent.click(await screen.findByText('Transcribe for review'));
  await screen.findByText(/failed at part 2 of 2/);
  expect(screen.queryByLabelText('Recovered transcript for review')).toBeNull(); expect(restore).not.toHaveBeenCalled();
});
it('invalidates pending transcription when the selected patient changes', async () => {
  let resolve: (value: unknown) => void = () => {};
  transcribe.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const restore = vi.fn(); const props = { patientId: patient, consented: true, disabled: false, refresh: 0, onRestore: restore };
  const view = render(<DesktopRecoveryPanel {...props} />); fireEvent.click(await screen.findByText('Transcribe for review'));
  await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
  view.rerender(<DesktopRecoveryPanel {...props} patientId="different-patient" />);
  resolve({ data: { text: 'Wrong patient text' }, error: null });
  await waitFor(() => expect(screen.queryByText('Processing recovery…')).toBeNull());
  expect(screen.queryByLabelText('Recovered transcript for review')).toBeNull(); expect(restore).not.toHaveBeenCalled();
  expect(transcribe).toHaveBeenCalledOnce();
});
it('stops further audio transmission if consent is withdrawn mid-recovery', async () => {
  let resolve!: (value: unknown) => void;
  transcribe.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const props = { patientId: patient, consented: true, disabled: false, refresh: 0, onRestore: vi.fn() };
  const view = render(<DesktopRecoveryPanel {...props} />); fireEvent.click(await screen.findByText('Transcribe for review'));
  await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
  view.rerender(<DesktopRecoveryPanel {...props} consented={false} />);
  resolve({ data: { text: 'Late text' }, error: null });
  await waitFor(() => expect(screen.queryByText('Processing recovery…')).toBeNull());
  expect(transcribe).toHaveBeenCalledOnce(); expect(screen.queryByLabelText('Recovered transcript for review')).toBeNull();
});
