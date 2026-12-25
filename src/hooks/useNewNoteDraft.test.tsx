// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { NewNoteFields } from '@/lib/newNoteDraft';

/**
 * Keeping a new note while it is typed. What matters is what cannot be seen on
 * screen: that an older text never lands on a newer one, that nothing is
 * written after the note is saved, and that a failure is tried again.
 */

const store = vi.hoisted(() => ({
  latest: vi.fn(),
  keep: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@/lib/newNoteDraft', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/newNoteDraft')>()),
  latestNewNoteDraft: store.latest,
  keepNewNoteDraft: store.keep,
  removeNewNoteDraft: store.remove,
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const { useNewNoteDraft } = await import('./useNewNoteDraft');

const EMPTY: NewNoteFields = { patientId: '', appointmentId: '', chiefComplaint: '', notes: '', transcript: '' };
const typed = (notes: string): NewNoteFields => ({ ...EMPTY, notes });
const EARLIER = { ...EMPTY, id: 'draft-1', notes: 'Started this morning', updatedAt: '2026-09-02T15:00:00Z' };

const open = (fields = EMPTY, options: { enabled?: boolean; offer?: boolean } = {}) =>
  renderHook((props: { fields: NewNoteFields }) => useNewNoteDraft({ physicianId: 'phys-1', enabled: true, offer: true, ...options, fields: props.fields }), { initialProps: { fields } });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  store.latest.mockReset().mockResolvedValue({ data: null, error: null });
  store.keep.mockReset().mockResolvedValue({ data: true, error: null });
  store.remove.mockReset().mockResolvedValue({ data: true, error: null });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('keeping a new note while it is typed', () => {
  it('writes once typing pauses, under one id, and not again for the same text', async () => {
    const { result, rerender } = open();
    await wait(10_000);
    expect(store.keep).not.toHaveBeenCalled();

    rerender({ fields: typed('Co') });
    await wait(1_000);
    rerender({ fields: typed('Cough') });
    expect(result.current.state).toBe('unsaved');
    await wait(3_000);
    expect(store.keep).toHaveBeenCalledTimes(1);
    expect(store.keep.mock.calls[0]).toEqual(['phys-1', expect.any(String), typed('Cough')]);
    expect(result.current.state).toBe('saved');
    expect(result.current.isKept()).toBe(true);

    rerender({ fields: typed('Cough, two weeks') });
    expect(result.current.isKept()).toBe(false);
    await wait(3_000);
    expect(store.keep.mock.calls[1]![1]).toBe(store.keep.mock.calls[0]![1]);
    await wait(60_000);
    expect(store.keep).toHaveBeenCalledTimes(2);
  });

  it('keeps nothing for a patient chosen with nothing written, or outside a new note', async () => {
    open({ ...EMPTY, patientId: 'pat-1' });
    open(typed('Cough'), { enabled: false });
    await wait(60_000);
    expect(store.keep).not.toHaveBeenCalled();
    expect(store.latest).toHaveBeenCalledTimes(1);
  });

  it('sends the newer text after the older one, never under it', async () => {
    let finish!: (value: unknown) => void;
    store.keep.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const { result, rerender } = open();
    rerender({ fields: typed('first') });
    await wait(3_000);
    rerender({ fields: typed('second') });
    await wait(10_000);
    // The first is still on its way.
    expect(store.keep).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ data: true, error: null }); });
    await wait(0);
    expect(store.keep).toHaveBeenCalledTimes(2);
    expect(store.keep.mock.calls[1]![2]).toEqual(typed('second'));
    expect(result.current.isKept()).toBe(true);
  });

  it('says a failure until the text is safe, and tries again by itself', async () => {
    store.keep.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    const { result, rerender } = open();
    rerender({ fields: typed('Cough') });
    await wait(3_000);
    expect(result.current.state).toBe('failed');
    expect(result.current.isKept()).toBe(false);
    await wait(14_000);
    expect(store.keep).toHaveBeenCalledTimes(1);
    await wait(1_500);
    expect(store.keep).toHaveBeenCalledTimes(2);
    expect(result.current.state).toBe('saved');
  });

  it.each(['a newer version', ''])('keeps an undo while a write of "%s" is still in flight', async (change) => {
    const { result, rerender } = open(typed('original'));
    await wait(3_000);
    let finish!: (value: unknown) => void;
    (change ? store.keep : store.remove).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    rerender({ fields: typed(change) });
    await wait(3_000);
    rerender({ fields: typed('original') });
    expect(result.current.isKept()).toBe(false);
    expect(result.current.state).not.toBe('saved');
    await act(async () => { finish({ data: true, error: null }); });
    await wait(3_000);
    expect(store.keep).toHaveBeenCalledTimes(change ? 3 : 2);
    expect(store.keep).toHaveBeenLastCalledWith('phys-1', store.keep.mock.calls[0]![1], typed('original'));
    expect(result.current.isKept()).toBe(true);
    expect(result.current.state).toBe('saved');
  });

  it('removes what it kept once the note is saved, and writes nothing afterwards', async () => {
    const { result, rerender } = open();
    rerender({ fields: typed('Cough') });
    await wait(3_000);
    rerender({ fields: typed('Cough and fever') });
    // Saved inside the pause: the timer for the longer text is already set.
    await act(async () => { await result.current.settle(); });
    await wait(60_000);
    expect(store.keep).toHaveBeenCalledTimes(1);
    expect(store.remove).toHaveBeenCalledExactlyOnceWith(store.keep.mock.calls[0]![1]);
  });

  it('leaves the server’s copy alone when the session ends', async () => {
    const { result, rerender } = open();
    rerender({ fields: typed('Cough') });
    await wait(3_000);
    rerender({ fields: typed('Cough and') });
    act(() => result.current.stop());
    await wait(60_000);
    expect(store.keep).toHaveBeenCalledTimes(1);
    expect(store.remove).not.toHaveBeenCalled();
  });

  it('forgets text that was typed and then cleared', async () => {
    const { rerender } = open();
    rerender({ fields: typed('Wrong patient') });
    await wait(3_000);
    rerender({ fields: EMPTY });
    await wait(3_000);
    expect(store.remove).toHaveBeenCalledExactlyOnceWith(store.keep.mock.calls[0]![1]);
  });
});

describe('a new note left from earlier', () => {
  it('is offered while the editor is empty, and taken over under its own id', async () => {
    store.latest.mockResolvedValue({ data: EARLIER, error: null });
    const { result, rerender } = open();
    await wait(0);
    expect(result.current.earlier?.notes).toBe('Started this morning');
    act(() => { expect(result.current.restore()?.id).toBe('draft-1'); });
    rerender({ fields: typed('Started this morning') });
    expect(result.current.isKept()).toBe(true);
    rerender({ fields: typed('Started this morning, finished now') });
    await wait(3_000);
    expect(store.keep.mock.calls[0]![1]).toBe('draft-1');
  });

  it('is not offered over text brought here from elsewhere, or when it holds no words', async () => {
    store.latest.mockResolvedValue({ data: EARLIER, error: null });
    expect(open(EMPTY, { offer: false }).result.current.earlier).toBeNull();
    store.latest.mockResolvedValue({ data: { ...EARLIER, notes: '  ' }, error: null });
    const { result } = open();
    await wait(0);
    expect(result.current.earlier).toBeNull();
  });

  it('stays offered when it could not be thrown away', async () => {
    store.latest.mockResolvedValue({ data: EARLIER, error: null });
    store.remove.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    const { result } = open();
    await wait(0);
    await act(async () => { expect(await result.current.discardEarlier()).toBe('offline'); });
    expect(result.current.earlier).not.toBeNull();
    await act(async () => { expect(await result.current.discardEarlier()).toBeNull(); });
    expect(result.current.earlier).toBeNull();
  });

  it('does not restore an earlier draft into another selected chart or visit', async () => {
    store.latest.mockResolvedValue({ data: { ...EARLIER, patientId: 'p1', appointmentId: 'v1' }, error: null });
    const { result, rerender } = open({ ...EMPTY, patientId: 'p2' });
    await wait(0);
    expect(result.current.earlier).toBeNull();
    expect(result.current.restore()).toBeNull();
    rerender({ fields: { ...EMPTY, patientId: 'p1', appointmentId: 'v2' } });
    expect(result.current.earlier).toBeNull();
    rerender({ fields: { ...EMPTY, patientId: 'p1', appointmentId: 'v1' } });
    expect(result.current.earlier?.id).toBe('draft-1');
  });

  it('waits for the cleared editor to finish deleting its own row before offering another', async () => {
    store.latest.mockResolvedValue({ data: EARLIER, error: null });
    let finish!: (value: unknown) => void;
    store.remove.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { result, rerender } = open(typed('other text'));
    await wait(3_000);
    rerender({ fields: EMPTY });
    await wait(3_000);
    expect(result.current.earlier).toBeNull();
    await act(async () => { finish({ data: true, error: null }); });
    expect(result.current.earlier?.id).toBe('draft-1');
    act(() => { result.current.restore(); });
    rerender({ fields: typed(EARLIER.notes) });
    expect(result.current.isKept()).toBe(true);
    expect(store.remove).toHaveBeenCalledTimes(1);
  });

  it('prevents continuing a draft while discarding it', async () => {
    store.latest.mockResolvedValue({ data: EARLIER, error: null });
    let finish!: (value: unknown) => void;
    store.remove.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { result } = open();
    await wait(0);
    act(() => { void result.current.discardEarlier(); });
    expect(result.current.restore()).toBeNull();
    await act(async () => { finish({ data: true, error: null }); });
    expect(result.current.earlier).toBeNull();
  });
});
