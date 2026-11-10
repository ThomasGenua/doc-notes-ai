// @vitest-environment jsdom
// @vitest-environment-options { "url": "http://localhost:3000/auth" }
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import type { ReactNode } from 'react';

// The page is already at /auth (the line above) because signOut() ends by
// loading /auth, and jsdom can only "load" the address it is already on.

/**
 * Signing out has to empty the EMR helper as well as this tab.
 *
 * The helper is a browser extension holding the last note it was sent, for up
 * to fifteen minutes. On a shared clinic workstation the next person can be at
 * the keyboard sooner than that, with the previous clinician's note one press
 * away from being typed into a chart. So every way a session ends in this tab
 * tells the helper to forget, and the ordinary sign-out tells it before the
 * server is asked, where a failed request cannot skip it.
 *
 * The request is the app's real message to the helper; what the helper does
 * with it is in src/lib/emrHelperExtension.test.ts.
 */

const signOut = vi.fn();
const getSession = vi.fn();
let authEvent: ((event: string, session: unknown) => void) | undefined;
const onAuthStateChange = vi.fn((callback: (event: string, session: unknown) => void) => {
  authEvent = callback;
  return { data: { subscription: { unsubscribe: () => {} } } };
});

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession, onAuthStateChange, signOut } },
}));

const { AuthProvider, useAuth } = await import('./useAuth');

function wrapper({ children }: { children: ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>;
}

const session = { access_token: 'synthetic', user: { id: 'clinician-1' } };
let posted: Array<{ message: { source?: string; type?: string }; targetOrigin: unknown }> = [];
const toldToForget = () => posted.filter(({ message }) => message?.source === 'gptdoc-app' && message?.type === 'emr-helper/clear');

beforeEach(() => {
  posted = [];
  authEvent = undefined;
  signOut.mockReset();
  getSession.mockReset().mockResolvedValue({ data: { session } });
  vi.spyOn(window, 'postMessage').mockImplementation(((message: { source?: string; type?: string }, targetOrigin: unknown) => {
    posted.push({ message, targetOrigin });
  }) as typeof window.postMessage);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('signing out and the EMR helper', () => {
  it('tells the helper to forget its note, on this page only', async () => {
    signOut.mockResolvedValue({ error: null });
    const { result, unmount } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.user?.id).toBe('clinician-1'));
    expect(toldToForget()).toEqual([]);

    await act(async () => {
      await result.current.signOut();
    });

    expect(toldToForget().length).toBeGreaterThanOrEqual(1);
    expect(toldToForget().every(({ targetOrigin }) => targetOrigin === window.location.origin)).toBe(true);
    unmount();
  });

  it('tells it before the server is asked, so a sign-out that fails still empties it', async () => {
    let toldBeforeTheRequest = -1;
    signOut.mockImplementation(async () => {
      toldBeforeTheRequest = toldToForget().length;
      throw new Error('Network unavailable');
    });
    const { result, unmount } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.user?.id).toBe('clinician-1'));

    await act(async () => {
      await result.current.signOut();
    });

    expect(toldBeforeTheRequest).toBe(1);
    unmount();
  });

  it('tells it when the session was ended from somewhere else', async () => {
    // Another tab signed out, or a revoked session was found at refresh:
    // signOut() never ran in this tab, and the helper is one per browser.
    const { result, unmount } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.user?.id).toBe('clinician-1'));

    act(() => authEvent!('SIGNED_OUT', null));

    expect(result.current.user).toBeNull();
    expect(toldToForget()).toHaveLength(1);
    unmount();
  });

  it('leaves the helper alone when there was no session to end', async () => {
    // Someone else may be signed in to GPTDoc in another profile of this
    // browser; a page that was never signed in has nothing to take back.
    getSession.mockResolvedValue({ data: { session: null } });
    const { result, unmount } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => authEvent!('SIGNED_OUT', null));

    expect(toldToForget()).toEqual([]);
    unmount();
  });
});
