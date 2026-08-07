// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { Citation } from '@/lib/citations';

/**
 * verifyCitations is the network boundary, so it is mocked here and the real
 * one is covered by the edge-function suite. What is under test is the hook's
 * own bookkeeping: that a slow check cannot overwrite a newer answer, and that
 * the spinner state ends up correct in each ordering.
 */
const verifyCitations = vi.fn<(c: Citation[]) => Promise<Citation[]>>();
vi.mock('@/lib/citations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/citations')>()),
  verifyCitations: (c: Citation[]) => verifyCitations(c),
}));

const { useVerifiedCitations } = await import('./useVerifiedCitations');

const cite = (title: string): Citation => ({ title });
const graded = (title: string): Citation => ({
  title,
  verification: { status: 'verified' },
});

/** A promise the test resolves by hand, to control interleaving. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => verifyCitations.mockReset());
afterEach(() => vi.clearAllMocks());

describe('useVerifiedCitations', () => {
  it('shows citations immediately, then replaces them with graded ones', async () => {
    const gate = deferred<Citation[]>();
    verifyCitations.mockReturnValue(gate.promise);

    const { result } = renderHook(() => useVerifiedCitations());

    act(() => { void result.current.receive([cite('a')]); });

    // The answer is readable before its footnotes have been checked — that is
    // the point of verifying in the background.
    expect(result.current.citations).toEqual([cite('a')]);
    expect(result.current.verifying).toBe(true);

    await act(async () => { gate.resolve([graded('a')]); await gate.promise; });

    expect(result.current.citations).toEqual([graded('a')]);
    expect(result.current.verifying).toBe(false);
  });

  it('does not verify an empty list', async () => {
    const { result } = renderHook(() => useVerifiedCitations());
    await act(async () => { await result.current.receive([]); });

    expect(verifyCitations).not.toHaveBeenCalled();
    expect(result.current.verifying).toBe(false);
    expect(result.current.citations).toEqual([]);
  });

  it('does not let a slow check overwrite a newer answer', async () => {
    // Easy to trigger in practice: re-run a query while the first check is
    // still in flight. Without the guard the stale result lands last and the
    // clinician sees badges belonging to a different answer.
    const first = deferred<Citation[]>();
    const second = deferred<Citation[]>();
    verifyCitations
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const { result } = renderHook(() => useVerifiedCitations());

    act(() => { void result.current.receive([cite('old')]); });
    act(() => { void result.current.receive([cite('new')]); });

    // Second answer resolves first, then the stale one arrives late.
    await act(async () => { second.resolve([graded('new')]); await second.promise; });
    await act(async () => { first.resolve([graded('old')]); await first.promise; });

    expect(result.current.citations).toEqual([graded('new')]);
    expect(result.current.verifying).toBe(false);
  });

  it('leaves the spinner off when a superseded check finishes last', async () => {
    const first = deferred<Citation[]>();
    verifyCitations.mockReturnValueOnce(first.promise);

    const { result } = renderHook(() => useVerifiedCitations());
    act(() => { void result.current.receive([cite('old')]); });

    // Superseded by a reset rather than by another answer.
    act(() => { result.current.reset(); });
    expect(result.current.verifying).toBe(false);

    await act(async () => { first.resolve([graded('old')]); await first.promise; });

    // The stale result must not resurrect either the citations or the spinner.
    expect(result.current.citations).toEqual([]);
    expect(result.current.verifying).toBe(false);
  });

  it('clears state on reset', async () => {
    verifyCitations.mockResolvedValue([graded('a')]);
    const { result } = renderHook(() => useVerifiedCitations());

    await act(async () => { await result.current.receive([cite('a')]); });
    await waitFor(() => expect(result.current.citations).toHaveLength(1));

    act(() => { result.current.reset(); });
    expect(result.current.citations).toEqual([]);
    expect(result.current.verifying).toBe(false);
  });
});
