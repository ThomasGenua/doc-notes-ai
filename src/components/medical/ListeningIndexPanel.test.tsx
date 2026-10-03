// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import type { IndexEstimate, ListeningIndex } from '@/lib/audioReviewIndex';

/**
 * The panel's conversation with the server-built index.
 *
 * What is pinned: the estimate is on screen before the button is, and says
 * "not free" when no rate is configured; a complete index for exactly this
 * recording and transcript is reused without a build; a build polls and the
 * completed index is handed up; a cancel is told to the server; a stopped
 * build offers to resume from where it got to; and the screen's claim about
 * timing follows the index's `timing`, never its own guess.
 */

const apiGet = vi.fn();
const apiPost = vi.fn();
const apiDelete = vi.fn();
vi.mock('@/lib/api/client', () => ({
  apiGet: (...a: unknown[]) => apiGet(...a),
  apiPost: (...a: unknown[]) => apiPost(...a),
  apiDelete: (...a: unknown[]) => apiDelete(...a),
}));

const { ListeningIndexPanel } = await import('./ListeningIndexPanel');

const estimate = (over: Partial<IndexEstimate> = {}): IndexEstimate => ({
  audioSeconds: 150,
  segments: 3,
  requests: 3,
  model: 'openai/gpt-4o-mini-transcribe',
  timing: 'segment',
  usdPerMinute: null,
  estimatedUsd: null,
  exceedsLimit: false,
  durationKnown: true,
  existing: null,
  ...over,
});

const index = (over: Partial<ListeningIndex> = {}): ListeningIndex => ({
  id: 'idx-1',
  noteId: 'note-1',
  audioPath: 'phys/rec.wav',
  transcriptHash: 'h',
  model: 'openai/gpt-4o-mini-transcribe',
  timing: 'segment',
  status: 'complete',
  totalSegments: 3,
  completedSegments: 3,
  segments: [],
  requestsMade: 3,
  audioSecondsSent: 150,
  failure: null,
  updatedAt: 'now',
  completedAt: 'now',
  reused: false,
  resumedFrom: 0,
  ...over,
});

const onIndex = vi.fn();
const mount = (props: Partial<Parameters<typeof ListeningIndexPanel>[0]> = {}) =>
  render(
    <ListeningIndexPanel
      noteId="note-1"
      audioPath="phys/rec.wav"
      patientId="pat-1"
      aiConsented
      transcript="the transcript as displayed"
      onIndex={onIndex}
      {...props}
    />,
  );

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  apiDelete.mockReset();
  onIndex.mockReset();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/**
 * The button renders before it is usable: it stays disabled until the
 * transcript hash and the estimate have arrived. A click on it while disabled
 * does nothing, which under a loaded test run made the build never start.
 */
async function clickWhenEnabled(name: RegExp) {
  await waitFor(() => expect(screen.getByRole('button', { name }).hasAttribute('disabled')).toBe(false));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
}

describe('ListeningIndexPanel', () => {
  it('ignores an old chart estimate that arrives after switching notes', async () => {
    let finishOld!: (value: unknown) => void;
    apiGet.mockImplementation((path: string) => path.includes('noteId=note-1')
      ? new Promise(resolve => { finishOld = resolve; })
      : Promise.resolve({ data: estimate({ existing: index({ id: 'new-index', noteId: 'note-2', audioPath: 'phys/new.wav' }) }), error: null }));
    const view = mount();
    await waitFor(() => expect(apiGet).toHaveBeenCalledTimes(1));
    view.rerender(<ListeningIndexPanel noteId="note-2" audioPath="phys/new.wav" patientId="pat-2" aiConsented transcript="a different visit transcript" onIndex={onIndex} />);
    await waitFor(() => expect(onIndex).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'new-index' })));
    await act(async () => { finishOld({ data: estimate({ existing: index({ id: 'old-index' }) }), error: null }); });
    expect(onIndex).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'new-index' }));
  });

  it('stops polling when the note closes while its server build continues', async () => {
    apiGet.mockResolvedValue({ data: estimate(), error: null });
    apiPost.mockResolvedValue({ data: index({ status: 'building', completedSegments: 0 }), error: null });
    const view = mount();
    await clickWhenEnabled(/Build listening index/);
    view.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(apiGet).toHaveBeenCalledTimes(1);
  });

  it('shows the estimate, including that an unpriced build is not free, before offering to build', async () => {
    apiGet.mockResolvedValue({ data: estimate(), error: null });
    mount();
    await waitFor(() => expect(screen.getByTestId('listening-index-estimate')).toBeTruthy());
    expect(screen.getByTestId('listening-index-estimate').textContent).toMatch(/3 request\(s\) for 2\.5 min of audio/);
    expect(screen.getByTestId('listening-index-estimate').textContent).toMatch(/not free/);
    expect(screen.getByRole('button', { name: /Build listening index/ })).toBeTruthy();
    // The estimate was asked with the hash of the displayed transcript, and
    // nothing was built.
    expect(String(apiGet.mock.calls[0]![0])).toMatch(/\/audio-index\/estimate\?noteId=note-1&transcriptHash=[0-9a-f]{64}/);
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('shows the priced estimate at the configured rate', async () => {
    apiGet.mockResolvedValue({ data: estimate({ usdPerMinute: 0.006, estimatedUsd: 0.02 }), error: null });
    mount();
    await waitFor(() => expect(screen.getByTestId('listening-index-estimate').textContent).toMatch(/about \$0\.02 at the configured \$0\.006\/min/));
  });

  it('reuses a finished index for this recording and transcript without building', async () => {
    apiGet.mockResolvedValue({ data: estimate({ existing: index() }), error: null });
    mount();
    await waitFor(() => expect(screen.getByTestId('listening-index-ready')).toBeTruthy());
    expect(screen.getByTestId('listening-index-ready').textContent).toMatch(/reused — no new requests/);
    expect(screen.queryByRole('button', { name: /Build listening index/ })).toBeNull();
    expect(onIndex).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'idx-1', status: 'complete' }));
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('builds, polls, and hands the completed index up', async () => {
    apiGet.mockImplementation(async (path: string) => {
      if (path.startsWith('/audio-index/estimate')) return { data: estimate(), error: null };
      return { data: index({ status: 'complete' }), error: null };
    });
    apiPost.mockResolvedValue({ data: index({ status: 'building', completedSegments: 0, segments: [] }), error: null });
    mount();
    await clickWhenEnabled(/Build listening index/);

    await waitFor(() => expect(apiPost).toHaveBeenCalledWith('/audio-index', expect.objectContaining({ noteId: 'note-1', aiConsent: true, transcriptHash: expect.stringMatching(/^[0-9a-f]{64}$/) })));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Indexing segment 1 of 3/));
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    await waitFor(() => expect(screen.getByTestId('listening-index-ready')).toBeTruthy());
    expect(screen.getByTestId('listening-index-ready').textContent).toMatch(/3 request\(s\), 2\.5 min of audio sent/);
    expect(screen.getByTestId('listening-index-ready').textContent).toMatch(/one-minute recording segments, not sentence timestamps/);
    expect(onIndex).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'complete' }));
  });

  it('says a provider-timed index links to the provider’s span, and only then', async () => {
    apiGet.mockResolvedValue({ data: estimate({ existing: index({ timing: 'provider-segment', model: 'openai/whisper-1' }) }), error: null });
    mount();
    await waitFor(() => expect(screen.getByTestId('listening-index-ready').textContent).toMatch(/provider supplied timestamps/));
  });

  it('tells the server to cancel, and offers to resume from what was kept', async () => {
    let polls = 0;
    apiGet.mockImplementation(async (path: string) => {
      if (path.startsWith('/audio-index/estimate')) return { data: estimate(), error: null };
      polls++;
      return { data: index({ status: polls < 2 ? 'building' : 'cancelled', completedSegments: 1 }), error: null };
    });
    apiPost.mockImplementation(async (path: string) => {
      if (path.endsWith('/cancel')) return { data: {}, error: null };
      return { data: index({ status: 'building', completedSegments: 0 }), error: null };
    });
    mount();
    await clickWhenEnabled(/Build listening index/);
    await waitFor(() => expect(screen.getByRole('button', { name: /Stop indexing/ })).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Stop indexing/ })); });
    await waitFor(() => expect(apiPost).toHaveBeenCalledWith('/audio-index/idx-1/cancel', {}));

    await act(async () => { await vi.advanceTimersByTimeAsync(3200); });
    await waitFor(() => expect(screen.getByRole('button', { name: /Resume listening index \(1 of 3 done\)/ })).toBeTruthy());
    expect(screen.getByRole('status').textContent).toMatch(/1 of 3 segments are kept/);
    // A stopped index is not one to link from.
    expect(onIndex).toHaveBeenLastCalledWith(null);
  });

  it('will not offer a build without recorded consent', async () => {
    apiGet.mockResolvedValue({ data: estimate(), error: null });
    mount({ aiConsented: false });
    await waitFor(() => expect(screen.getByTestId('listening-index-estimate')).toBeTruthy());
    expect((screen.getByRole('button', { name: /Build listening index/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Recorded AI consent for this patient is required/)).toBeTruthy();
  });

  it('drops the index the moment the transcript changes, and asks again for the new version', async () => {
    // The server has a finished index for the first transcript's hash only.
    let firstHash: string | null = null;
    apiGet.mockImplementation(async (path: string) => {
      const hash = /transcriptHash=([0-9a-f]{64})/.exec(path)?.[1] ?? null;
      firstHash ??= hash;
      return { data: estimate({ existing: hash === firstHash ? index() : null }), error: null };
    });
    const { rerender } = mount();
    await waitFor(() => expect(onIndex).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'idx-1' })));
    await act(async () => {
      rerender(
        <ListeningIndexPanel noteId="note-1" audioPath="phys/rec.wav" patientId="pat-1" aiConsented transcript="the transcript as displayed, edited" onIndex={onIndex} />,
      );
    });
    // Dropped first, then the new version's estimate: no index for it, so
    // the button is back and nothing is handed up.
    expect(onIndex).toHaveBeenLastCalledWith(null);
    await waitFor(() => expect(screen.getByRole('button', { name: /Build listening index/ })).toBeTruthy());
    // The button is back as soon as the index is dropped, which can be before
    // the new version's estimate has been asked for; wait for the request.
    await waitFor(() => expect(apiGet).toHaveBeenCalledTimes(2));
    expect(String(apiGet.mock.calls[1]![0])).not.toContain(firstHash);
  });
});
