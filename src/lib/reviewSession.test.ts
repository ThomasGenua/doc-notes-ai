import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Reading a note's review sessions back. A failed read is "not available", not
 * a total of zero: zero would be shown as a minute of review in the sign dialog
 * and signed as 0 ms.
 */

const result = vi.hoisted(() => ({ value: { data: [] as unknown, error: null as { message: string } | null } }));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: async () => result.value }) }),
    rpc: async () => ({ data: null, error: null }),
  },
}));
vi.mock('@/lib/api/client', () => ({ apiPatch: vi.fn() }));
vi.mock('@/lib/reviewDeviceId', () => ({ reviewDeviceId: () => 'device-a' }));

const { fetchAndMergeReviewSessions } = await import('./reviewSession');

const MIN = 60_000;
const row = (id: string, device: string, openedMin: number, spanMin: number, activeMin: number) => ({
  id,
  device_id: device,
  opened_at: new Date(openedMin * MIN).toISOString(),
  last_heartbeat_at: new Date((openedMin + spanMin) * MIN).toISOString(),
  closed_at: new Date((openedMin + spanMin) * MIN).toISOString(),
  active_ms: activeMin * MIN,
});

describe('fetchAndMergeReviewSessions', () => {
  beforeEach(() => {
    result.value = { data: [], error: null };
  });

  it('returns null when the read fails', async () => {
    result.value = { data: null, error: { message: 'network' } };
    expect(await fetchAndMergeReviewSessions('note-1')).toBeNull();
  });

  it('returns null when the read comes back with no data at all', async () => {
    result.value = { data: null, error: null };
    expect(await fetchAndMergeReviewSessions('note-1')).toBeNull();
  });

  it('returns a real zero for a note that has no sessions', async () => {
    expect(await fetchAndMergeReviewSessions('note-1')).toEqual({ totalActiveMs: 0, sessionCount: 0 });
  });

  it('merges the sessions it reads: two days at a workstation and an afternoon on a laptop add up', async () => {
    const DAY = 24 * 60;
    result.value = {
      data: [row('a', 'workstation', 9 * 60, 20, 8), row('b', 'laptop', 15 * 60, 30, 15), row('c', 'workstation', DAY + 9 * 60, 20, 8)],
      error: null,
    };
    expect(await fetchAndMergeReviewSessions('note-1')).toEqual({ totalActiveMs: 31 * MIN, sessionCount: 3 });
  });
});
