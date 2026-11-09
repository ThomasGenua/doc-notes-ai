// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ post: vi.fn(), realtime: vi.fn(), upload: vi.fn() }));
let owner = 'owner-a';
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: owner } }) }));
vi.mock('@/lib/api/client', () => ({ apiPost: api.post, checkRealtimeConnection: api.realtime }));
vi.mock('@/lib/clinicUpload', () => ({ checkBrowserUpload: api.upload }));
vi.mock('./CallAudioCheck', () => ({ CallAudioCheck: ({ mode }: { mode: string }) => <p>Audio check: {mode}</p> }));
import { ClinicReadinessCheck } from './ClinicReadinessCheck';
import { resetSupportSession, supportReport } from '@/lib/supportDiagnostics';

function open() { const details = screen.getByText('Ready for clinic').closest('details')!; details.open = true; fireEvent(details, new Event('toggle')); }
beforeEach(() => { owner = 'owner-a'; api.upload.mockReset().mockResolvedValue('passed'); api.post.mockReset().mockResolvedValue({ data: { schemaVersion: 1, storage: 'passed' }, error: null }); api.realtime.mockReset().mockResolvedValue('connected'); });
afterEach(() => { cleanup(); resetSupportSession(); vi.useRealTimers(); });
it('does not request permissions or network on mount; explicitly tests fixed data and shows limitations', async () => {
  render(<ClinicReadinessCheck deviceId={null} mode="microphone" enabled />);
  expect(api.post).not.toHaveBeenCalled(); open(); expect(api.post).not.toHaveBeenCalled();
  expect(screen.getByText('Audio check: microphone')).toBeTruthy();
  fireEvent.click(screen.getByText('Check connections'));
  await waitFor(() => expect(screen.getAllByText('Synthetic write, verification and cleanup passed')).toHaveLength(2));
  expect(api.post).toHaveBeenCalledWith('/scribe/clinic-check', {}, expect.any(AbortSignal));
  expect(screen.getByText(/do not test real audio/)).toBeTruthy();
  expect(screen.getByText('Browser: only uploaded audio has server recovery protection')).toBeTruthy();
});
it('shows auth and storage failures without rendering a server message', async () => {
  api.post.mockResolvedValue({ data: null, error: { status: 401, message: 'PATIENT SECRET TOKEN' } }); api.realtime.mockResolvedValue('unavailable');
  render(<ClinicReadinessCheck deviceId={null} mode="telehealth" enabled />); open(); fireEvent.click(screen.getByText('Check connections'));
  await waitFor(() => expect(screen.getAllByText('Sign in again before checking').length).toBe(2));
  expect(screen.queryByText(/PATIENT SECRET/)).toBeNull();
  expect(screen.getAllByText('Storage check unavailable')).toHaveLength(2);
  expect(api.upload).not.toHaveBeenCalled();
});
it('cancels stale results on account change and disables checks during capture', async () => {
  let resolve!: (value: unknown) => void;
  api.post.mockImplementation(() => new Promise(done => { resolve = done; }));
  const view = render(<ClinicReadinessCheck deviceId={null} mode="microphone" enabled />); open(); fireEvent.click(screen.getByText('Check connections'));
  const signal: AbortSignal = api.post.mock.calls[0][2];
  owner = 'owner-b'; view.rerender(<ClinicReadinessCheck deviceId={null} mode="microphone" enabled={false} />);
  expect(signal.aborted).toBe(true);
  await act(async () => { resolve({ data: { schemaVersion: 1, storage: 'passed' }, error: null }); });
  expect(screen.queryByText('Synthetic write, verification and cleanup passed')).toBeNull();
  expect((screen.getByText('Check connections') as HTMLButtonElement).disabled).toBe(true);
});
it('bounds a hung transport and ignores a late success after timeout', async () => {
  vi.useFakeTimers(); api.post.mockReturnValue(new Promise(() => {}));
  render(<ClinicReadinessCheck deviceId={null} mode="microphone" enabled />); open(); fireEvent.click(screen.getByText('Check connections'));
  await act(async () => { vi.advanceTimersByTime(45_001); });
  expect(screen.getAllByText('Check timed out').length).toBe(2);
  expect((screen.getByText('Check connections') as HTMLButtonElement).disabled).toBe(false);
  expect(supportReport({ screen: 'scribe', online: true, desktop: false, recoveryReady: false, recoveryError: false }).clinicCheck?.api).toBe('timeout');
});
