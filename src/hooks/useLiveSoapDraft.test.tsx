// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

/**
 * The throttles are the whole point of this hook: without them a fast talker
 * triggers a generation per utterance, and a long pause regenerates the same
 * note repeatedly. They are also invisible — nothing fails loudly if they
 * stop working, the cost just shows up as gateway spend.
 */
const invoke = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } },
}));

const { useLiveSoapDraft } = await import('./useLiveSoapDraft');

/** Comfortably past every character threshold in the hook. */
const long = (n: number) => 'word '.repeat(Math.ceil(n / 5)).slice(0, n);

function setup(initialTranscript = '', active = true) {
  const onDraft = vi.fn();
  const view = renderHook(
    ({ transcript }) => useLiveSoapDraft({ transcript, active, onDraft }),
    { initialProps: { transcript: initialTranscript } },
  );
  return { ...view, onDraft };
}

/** Advances past the 5s poll and lets any resulting promise settle. */
async function tick(seconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(seconds * 1000);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  invoke.mockReset();
  invoke.mockResolvedValue({ data: { soapNote: 'SUBJECTIVE: ...' }, error: null });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('useLiveSoapDraft', () => {
  it('does nothing while the encounter is not being recorded', async () => {
    const { onDraft } = setup(long(2000), false);
    await tick(120);
    expect(invoke).not.toHaveBeenCalled();
    expect(onDraft).not.toHaveBeenCalled();
  });

  it('does nothing until there is enough transcript to draft from', async () => {
    setup(long(100));
    await tick(120);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('drafts once the thresholds are met, and reports the note', async () => {
    const { onDraft } = setup(long(600));
    await tick(6);

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0][0]).toBe('voice-to-note');
    expect(onDraft).toHaveBeenCalledWith('SUBJECTIVE: ...');
  });

  it('does not redraft from an unchanged transcript', async () => {
    // A clinician pausing mid-consultation must not cost a generation every
    // 25 seconds for the same input.
    setup(long(600));
    await tick(6);
    expect(invoke).toHaveBeenCalledTimes(1);

    await tick(300);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('does not redraft on new speech until the interval has also passed', async () => {
    const { rerender } = setup(long(600));
    await tick(6);
    expect(invoke).toHaveBeenCalledTimes(1);

    // Plenty of new transcript, but only moments later.
    rerender({ transcript: long(2000) });
    await tick(6);
    expect(invoke).toHaveBeenCalledTimes(1);

    // Once the interval has elapsed too, it draws again.
    await tick(30);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('keeps only one generation in flight', async () => {
    // Transcript keeps arriving while a slow generation runs. Queuing them
    // would pile requests onto a gateway that is already the slow part.
    let release!: () => void;
    invoke.mockReturnValue(
      new Promise((resolve) => {
        release = () => resolve({ data: { soapNote: 'note' }, error: null });
      }),
    );

    const { rerender } = setup(long(600));
    await tick(6);
    expect(invoke).toHaveBeenCalledTimes(1);

    rerender({ transcript: long(4000) });
    await tick(60);
    expect(invoke).toHaveBeenCalledTimes(1);

    await act(async () => { release(); });
  });

  it('survives a failed draft without surfacing it', async () => {
    // The clinician is mid-encounter and the authoritative generation still
    // runs on stop, so a failed draft must be silent rather than a toast.
    invoke.mockRejectedValue(new Error('gateway down'));
    const { onDraft, result } = setup(long(600));

    await tick(6);

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(onDraft).not.toHaveBeenCalled();
    expect(result.current.isDrafting).toBe(false);
  });

  it('ignores a response carrying no note', async () => {
    invoke.mockResolvedValue({ data: {}, error: null });
    const { onDraft } = setup(long(600));
    await tick(6);
    expect(onDraft).not.toHaveBeenCalled();
  });

  it('reset lets the next recording draft from the start', async () => {
    const { result, rerender } = setup(long(600));
    await tick(6);
    expect(invoke).toHaveBeenCalledTimes(1);

    // Without clearing the counters, the next encounter would inherit this
    // one's character mark and wait for it to be exceeded.
    act(() => { result.current.reset(); });
    rerender({ transcript: long(600) });
    await tick(6);

    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('stops polling once recording ends', async () => {
    const onDraft = vi.fn();
    const { rerender } = renderHook(
      ({ active }) => useLiveSoapDraft({ transcript: long(2000), active, onDraft }),
      { initialProps: { active: true } },
    );

    await tick(6);
    expect(invoke).toHaveBeenCalledTimes(1);

    rerender({ active: false });
    await tick(300);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
