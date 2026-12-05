// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const invoke = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { functions: { invoke: (...a: unknown[]) => invoke(...a) } },
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

const { NoteGroundingPanel } = await import('./NoteGroundingPanel');

const TRANSCRIPT = 'Doctor: any chest pain? Patient: no chest pain at all, but my right knee hurts.';

beforeEach(() => invoke.mockReset());
afterEach(() => cleanup());

async function check() {
  fireEvent.click(screen.getByRole('button', { name: /check note/i }));
  await waitFor(() => expect(invoke).toHaveBeenCalled());
}

describe('NoteGroundingPanel', () => {
  it('does not report a pass when the model returned no claims for a real note', async () => {
    // The output this guard exists for. Before it, an empty response rendered
    // as "All assertions trace to the transcript" — a green tick earned by the
    // check having failed.
    invoke.mockResolvedValue({ data: { claims: [] }, error: null });
    render(<NoteGroundingPanel transcript={TRANSCRIPT} note="Right knee pain." />);
    await check();

    await screen.findByText(/check inconclusive/i);
    expect(screen.queryByText(/no issues were flagged/i)).toBeNull();
  });

  it('does not report a pass when the response is malformed', async () => {
    invoke.mockResolvedValue({ data: 'not json at all', error: null });
    render(<NoteGroundingPanel transcript={TRANSCRIPT} note="Right knee pain." />);
    await check();

    await screen.findByText(/check inconclusive/i);
  });

  it('says nothing was flagged, without claiming the note is correct', async () => {
    invoke.mockResolvedValue({
      data: { claims: [{ text: 'Right knee pain.', section: 'subjective', status: 'supported', evidence: 'my right knee hurts' }] },
      error: null,
    });
    render(<NoteGroundingPanel transcript={TRANSCRIPT} note="Right knee pain." />);
    await check();

    await screen.findByText(/no issues were flagged by this check/i);
    // The old wording asserted something this check cannot establish.
    expect(screen.queryByText(/all .* assertions trace/i)).toBeNull();
  });

  it('keeps a contradiction whose quote could not be verified, without the quote', async () => {
    invoke.mockResolvedValue({
      data: { claims: [{ text: 'Reports chest pain.', section: 'subjective', status: 'contradicted', evidence: 'patient described crushing chest pain' }] },
      error: null,
    });
    render(<NoteGroundingPanel transcript={TRANSCRIPT} note="Reports chest pain." />);
    await check();

    // The warning survives — it is the most serious finding the check makes.
    await screen.findByText('Reports chest pain.');
    await screen.findByText(/evidence unverified/i);
    // The fabricated words are gone.
    expect(screen.queryByText(/crushing chest pain/)).toBeNull();
  });

  it('clears a stale result when the clinician edits the note', async () => {
    invoke.mockResolvedValue({
      data: { claims: [{ text: 'Right knee pain.', section: 'subjective', status: 'supported', evidence: 'my right knee hurts' }] },
      error: null,
    });
    const { rerender } = render(<NoteGroundingPanel transcript={TRANSCRIPT} note="Right knee pain." />);
    await check();
    await screen.findByText(/no issues were flagged/i);

    // The clinician edits precisely BECAUSE of the result. Leaving the old
    // reassurance on screen would have it outlive the text it described.
    await act(async () => {
      rerender(<NoteGroundingPanel transcript={TRANSCRIPT} note="Right knee pain. Started Tuesday." />);
    });

    expect(screen.queryByText(/no issues were flagged/i)).toBeNull();
    // Back to the un-run state, offering the check rather than a re-check.
    expect(screen.getByRole('button', { name: /check note/i })).toBeTruthy();
  });

  it('ignores a check that finishes after the source note changes', async () => {
    let finish: (value: unknown) => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { rerender } = render(<NoteGroundingPanel patientId="synthetic" transcript={TRANSCRIPT} note="First synthetic entry." />);
    await check();
    rerender(<NoteGroundingPanel patientId="synthetic" transcript={TRANSCRIPT} note="Updated synthetic entry." />);
    await act(async () => { finish({ data: { claims: [] }, error: null }); });
    expect(screen.queryByText(/check inconclusive/i)).toBeNull();
    expect(screen.getByRole('button', { name: /^check note$/i })).toBeTruthy();
  });

  it('clears a stale result when the transcript changes', async () => {
    invoke.mockResolvedValue({
      data: { claims: [{ text: 'Right knee pain.', section: 'subjective', status: 'supported', evidence: 'my right knee hurts' }] },
      error: null,
    });
    const { rerender } = render(<NoteGroundingPanel transcript={TRANSCRIPT} note="Right knee pain." />);
    await check();
    await screen.findByText(/no issues were flagged/i);

    await act(async () => {
      rerender(<NoteGroundingPanel transcript={`${TRANSCRIPT} Also a cough.`} note="Right knee pain." />);
    });

    expect(screen.queryByText(/no issues were flagged/i)).toBeNull();
  });
});
