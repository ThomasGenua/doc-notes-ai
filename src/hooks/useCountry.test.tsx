// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

/**
 * The clinician's country, which decides units and formats.
 *
 * The sign-up choice never reached the profile, the sidebar selector wrote
 * only to this browser, and the provider re-read the profile on every render
 * of itself — so a change in the selector was put back as soon as it was
 * made, and a fresh workstation defaulted a Canadian clinic to the US.
 */

const h = vi.hoisted(() => ({
  practice: null as { id: string; country: string } | null,
  profileCountry: 'CA' as string | null,
  reads: 0,
  updates: [] as unknown[],
  auth: { user: { id: 'phys-1' } } as { user: { id: string } | null },
}));

vi.mock('./usePracticeJurisdiction', () => ({ usePracticeJurisdiction: () => ({ practice: h.practice }) }));
vi.mock('@/hooks/useAuth', () => ({ useOptionalAuth: () => h.auth }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            h.reads += 1;
            return { data: h.profileCountry ? { country: h.profileCountry } : null };
          },
        }),
      }),
      update: (row: unknown) => ({
        eq: () => {
          h.updates.push(row);
          return Promise.resolve({ error: null });
        },
      }),
    }),
  },
}));

const { CountryProvider, useCountry } = await import('./useCountry');
const wrapper = ({ children }: { children: ReactNode }) => <CountryProvider>{children}</CountryProvider>;

beforeEach(() => {
  localStorage.clear();
  h.practice = null;
  h.profileCountry = 'CA';
  h.reads = 0;
  h.updates = [];
  h.auth = { user: { id: 'phys-1' } };
});
afterEach(cleanup);

describe('useCountry', () => {
  it('defaults a US practice to US units and scopes an override to its clinician and practice', async () => {
    h.practice = { id: 'practice-a', country: 'US' };
    const hook = renderHook(() => useCountry(), { wrapper });
    await waitFor(() => expect(h.reads).toBe(1));
    expect(hook.result.current.country).toBe('US');
    act(() => hook.result.current.setCountry('CA'));
    expect(hook.result.current.country).toBe('CA');
    expect(h.updates).toEqual([]);
    h.practice = { id: 'practice-b', country: 'US' };
    hook.rerender();
    expect(hook.result.current.country).toBe('US');
    h.practice = { id: 'practice-a', country: 'US' };
    hook.rerender();
    expect(hook.result.current.country).toBe('CA');
  });

  it('defaults to Canada, not the US, when nothing is known', () => {
    h.auth = { user: null };
    const { result } = renderHook(() => useCountry(), { wrapper });
    expect(result.current.country).toBe('CA');
  });

  it('adopts the profile country once, and a later choice sticks and is saved', async () => {
    h.profileCountry = 'US';
    const { result } = renderHook(() => useCountry(), { wrapper });
    await waitFor(() => expect(result.current.country).toBe('US'));

    act(() => result.current.setCountry('CA'));
    // Give a re-read, if there were one, the chance to put it back.
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });

    expect(result.current.country).toBe('CA');
    expect(h.reads).toBe(1);
    expect(h.updates).toEqual([{ country: 'CA' }]);
  });

  it('keeps a display-only region out of the profile, which cannot hold it', async () => {
    const { result } = renderHook(() => useCountry(), { wrapper });
    await waitFor(() => expect(h.reads).toBe(1));

    act(() => result.current.setCountry('EU'));

    expect(result.current.country).toBe('EU');
    expect(h.updates).toEqual([]);
  });
});
