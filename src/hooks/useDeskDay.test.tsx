// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { FrontDeskVisit } from '@/lib/api/client';

/**
 * The day on a desk that stays open: it follows what other people change, asks
 * without reading anything again when nothing has changed, never shows one
 * day's visits under another day's date, and takes them down when the account
 * may no longer see them.
 */
const schedule = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { frontDesk: { schedule: (...args: unknown[]) => schedule(...args) } } }));

const { DESK_CHECK_MS, useDeskDay } = await import('./useDeskDay');

const visit = (id: string): FrontDeskVisit => ({
  id, clinicianId: 'dr-a', patientId: 'pt', patientName: id, scheduledAt: '2026-12-21T15:00:00.000Z',
  durationMinutes: 15, appointmentType: 'follow-up', status: 'scheduled',
});
const answer = (version: string, ...visits: string[]) => ({ data: { date: '', timeZone: 'America/Toronto', version, more: false, visits: visits.map(visit) }, error: null });
const unchanged = (version: string) => ({ data: { date: '', timeZone: 'America/Toronto', version, more: false, unchanged: true, visits: [] }, error: null });
const refused = (code: string, status: number) => ({ data: null, error: { message: 'server words', code, status } });
const unreachable = { data: null, error: { message: 'Failed to fetch' } };

/** Lets the answers that have arrived take effect. */
const settle = () => act(async () => { await Promise.resolve(); });
const pass = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });

interface Props { day: string; refresh: number; enabled: boolean }
const open = (props: Partial<Props> = {}) => renderHook(
  ({ day, refresh, enabled }: Props) => useDeskDay('clinic', day, refresh, enabled),
  { initialProps: { day: '2026-12-21', refresh: 0, enabled: true, ...props } },
);
type Shown = ReturnType<typeof useDeskDay>;
const names = (shown: Shown) => (shown.state === 'ready' ? shown.visits.map((v) => v.id) : shown.state);

beforeEach(() => {
  schedule.mockReset();
  vi.useFakeTimers({ now: new Date('2026-12-21T14:00:00.000Z') });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useDeskDay', () => {
  it('asks again every minute by the version it has, and shows what somebody else changed', async () => {
    schedule.mockResolvedValueOnce(answer('v1', 'ada')).mockResolvedValueOnce(unchanged('v1')).mockResolvedValueOnce(answer('v2', 'ada', 'ben'));
    const { result } = open();
    await settle();
    expect(names(result.current)).toEqual(['ada']);
    expect(schedule).toHaveBeenLastCalledWith('clinic', '2026-12-21');

    await pass(DESK_CHECK_MS);
    expect(schedule).toHaveBeenLastCalledWith('clinic', '2026-12-21', 'v1');
    // "Unchanged" carries no visits, and is not an empty day. The clock moves on with it.
    expect(names(result.current)).toEqual(['ada']);
    expect(result.current).toMatchObject({ checkedAt: Date.parse('2026-12-21T14:01:00.000Z'), outOfDate: false });

    await pass(DESK_CHECK_MS);
    expect(names(result.current)).toEqual(['ada', 'ben']);
    expect(schedule).toHaveBeenCalledTimes(3);
  });

  it('asks when the page is returned to, and not while it is hidden', async () => {
    let visibility = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    try {
      schedule.mockResolvedValue(answer('v1', 'ada'));
      open();
      await settle();
      await pass(DESK_CHECK_MS * 3);
      expect(schedule).toHaveBeenCalledTimes(1);

      visibility = 'visible';
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });
      // Both events come with one return to the page: one question.
      expect(schedule).toHaveBeenCalledTimes(2);
    } finally {
      // The document's own answer again.
      Reflect.deleteProperty(document, 'visibilityState');
    }
  });

  it('never shows one day’s visits under another, and drops an answer that comes too late', async () => {
    schedule.mockResolvedValueOnce(answer('v1', 'monday'));
    const { result, rerender } = open();
    await settle();
    expect(names(result.current)).toEqual(['monday']);

    let late: (value: unknown) => void = () => {};
    schedule.mockReturnValueOnce(new Promise((resolve) => { late = resolve; })).mockResolvedValueOnce(answer('v3', 'wednesday'));
    rerender({ day: '2026-12-22', refresh: 0, enabled: true });
    expect(names(result.current)).toBe('loading');
    rerender({ day: '2026-12-23', refresh: 0, enabled: true });
    await settle();
    expect(names(result.current)).toEqual(['wednesday']);
    await act(async () => { late(answer('v2', 'tuesday')); });
    expect(names(result.current)).toEqual(['wednesday']);
    // The other days were asked for in full, not by the version of the first.
    expect(schedule.mock.calls.map((call) => call.length)).toEqual([2, 2, 2]);
  });

  it('takes the visits off the screen when the desk is refused, and puts them back when it opens again', async () => {
    schedule.mockResolvedValueOnce(answer('v1', 'ada')).mockResolvedValueOnce(refused('staff_seat_required', 402)).mockResolvedValueOnce(answer('v1', 'ada'));
    const { result } = open();
    await settle();
    await pass(DESK_CHECK_MS);
    expect(result.current).toMatchObject({ state: 'failed', error: { code: 'staff_seat_required' } });
    await pass(DESK_CHECK_MS);
    // Asked for in full: nothing of the day was kept to compare with.
    expect(schedule.mock.calls[2]).toEqual(['clinic', '2026-12-21']);
    expect(names(result.current)).toEqual(['ada']);
  });

  it('keeps the visits when there is no answer, and says they may be out of date', async () => {
    schedule.mockResolvedValueOnce(answer('v1', 'ada')).mockResolvedValueOnce(unreachable).mockResolvedValueOnce(unchanged('v1'));
    const { result } = open();
    await settle();
    await pass(DESK_CHECK_MS);
    expect(names(result.current)).toEqual(['ada']);
    expect(result.current).toMatchObject({ outOfDate: true });
    await pass(DESK_CHECK_MS);
    expect(result.current).toMatchObject({ outOfDate: false });
  });

  it('says so when the day never loaded, and loads it on the next try', async () => {
    schedule.mockResolvedValueOnce(unreachable).mockResolvedValueOnce(answer('v1', 'ada'));
    const { result, rerender } = open();
    await settle();
    expect(result.current).toMatchObject({ state: 'failed', error: { message: 'Failed to fetch' } });
    rerender({ day: '2026-12-21', refresh: 1, enabled: true });
    await settle();
    expect(names(result.current)).toEqual(['ada']);
  });

  it('asks nothing while nobody’s schedule is open', async () => {
    open({ enabled: false });
    await pass(DESK_CHECK_MS * 2);
    expect(schedule).not.toHaveBeenCalled();
  });
});
