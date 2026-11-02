import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * How the API client treats the answers the auth routes give.
 *
 * A 401 was always answered by refreshing the access token and sending the
 * request again. That is right when the token expired, and wrong for every
 * other 401 the server sends — a wrong password at sign-in, a wrong code, a
 * wrong password on account deletion — each of which was then counted twice
 * against the limit it was being measured against. Account deletion allows
 * three tries an hour; one typo spent two of them.
 *
 * Each test imports a fresh copy of the module, because the session lives in
 * module state.
 */

type Responder = (url: string, init: RequestInit | undefined) => Response;

describe('refresh resilience', () => {
  it.each([429, 500, 503])('preserves an existing session after HTTP %s', async status => {
    stubFetch(url => url.endsWith('/auth/login') ? refreshed() : json(status, { error: 'Temporary failure' }));
    const { api, restoreSession } = await freshClient();
    await api.auth.signInWithPassword({ email: 'dr@example.ca', password: 'test-password' });
    expect((await restoreSession())?.access_token).toBe('fresh');
  });
  it('does not let a delayed 401 clear a newer sign-in', async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/auth/refresh')
      ? new Promise<Response>(resolve => { finish = resolve; }) : Promise.resolve(refreshed())));
    const { api, restoreSession } = await freshClient();
    const pending = restoreSession();
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await api.auth.signInWithPassword({ email: 'dr@example.ca', password: 'test-password' });
    finish(json(401, { error: 'Old session expired' }));
    expect((await pending)?.access_token).toBe('fresh');
  });
  it('deduplicates concurrent refresh requests', async () => {
    const calls = stubFetch(() => refreshed());
    const { restoreSession } = await freshClient();
    const sessions = await Promise.all([restoreSession(), restoreSession(), restoreSession()]);
    expect(calls).toHaveLength(1);
    expect(sessions.every(session => session?.access_token === 'fresh')).toBe(true);
  });
});

function stubFetch(responder: Responder) {
  const calls: Array<{ path: string; init: RequestInit | undefined }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ path: url.replace(/^https?:\/\/[^/]+/, ''), init });
      return responder(url, init);
    }),
  );
  return calls;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const refreshed = () => json(200, { accessToken: 'fresh', user: { id: 'u1', email: 'dr@example.ca' } });

describe('administrator password changes', () => {
  it('sends reauthentication and adopts the replacement session', async () => {
    const calls = stubFetch(url => url.endsWith('/admin/me/password')
      ? json(200, { changed: true, accessToken: 'admin-after-change', user: { id: 'u1', email: 'admin@example.ca' } })
      : json(200, []));
    const { api } = await freshClient();
    const result = await api.admin.changePassword('old-password', 'new-password', 'backup-code');
    expect(result).toEqual({ data: { changed: true }, error: null });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ currentPassword: 'old-password', newPassword: 'new-password', code: 'backup-code' });
    await api.from('patients').select('*');
    expect(new Headers(calls[1]!.init?.headers).get('Authorization')).toBe('Bearer admin-after-change');
  });

  it('does not replay failed reauthentication or report missing sessions as success', async () => {
    const calls = stubFetch(() => json(403, { error: 'Code required', code: 'code_required' }));
    const { api } = await freshClient();
    expect((await api.admin.changePassword('old', 'new')).error?.code).toBe('code_required');
    expect(calls).toHaveLength(1);
    stubFetch(() => json(200, { changed: true }));
    expect((await api.admin.changePassword('old', 'new')).error).not.toBeNull();
  });
});

async function freshClient() {
  vi.resetModules();
  return import('./client');
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe('a 401 is replayed only when the access token was the problem', () => {
  it('does not resend a wrong password at sign-in', async () => {
    const calls = stubFetch((url) =>
      url.endsWith('/auth/refresh')
        ? refreshed()
        : json(401, { error: 'Invalid email or password', code: 'invalid_credentials' }),
    );
    const { api } = await freshClient();

    const { error } = await api.auth.signInWithPassword({ email: 'dr@example.ca', password: 'wrong' });

    expect(error?.code).toBe('invalid_credentials');
    expect(calls.map((c) => c.path)).toEqual(['/auth/login']);
  });

  it('does not resend a wrong password on account deletion', async () => {
    const calls = stubFetch((url) =>
      url.endsWith('/auth/refresh')
        ? refreshed()
        : json(401, { error: 'That password is not correct.', code: 'bad_password' }),
    );
    const { api } = await freshClient();

    const { error } = await api.functions.invoke('delete-account', { body: { password: 'typo' } });

    expect(error?.code).toBe('bad_password');
    expect(calls.map((c) => c.path)).toEqual(['/account/delete']);
  });

  it('still refreshes and replays when the access token expired', async () => {
    let listed = 0;
    const calls = stubFetch((url) => {
      if (url.endsWith('/auth/refresh')) return refreshed();
      listed += 1;
      return listed === 1 ? json(401, { error: 'Invalid or expired token' }) : json(200, [{ id: 'p1' }]);
    });
    const { api } = await freshClient();

    const { data, error } = await api.from('patients').select('*');

    expect(error).toBeNull();
    expect(data).toEqual([{ id: 'p1' }]);
    expect(calls.map((c) => c.path.split('?')[0])).toEqual(['/data/patients', '/auth/refresh', '/data/patients']);
    expect(new Headers(calls[2]!.init?.headers).get('Authorization')).toBe('Bearer fresh');
  });
});

describe('the rate-limit notice', () => {
  it('is raised for the server shedding requests', async () => {
    stubFetch(() => json(429, { error: 'Too many requests.', code: 'rate_limited', retryAfterSeconds: 30 }, { 'Retry-After': '30' }));
    const { api, onRateLimited } = await freshClient();
    const heard = vi.fn();
    onRateLimited(heard);

    const { error } = await api.from('patients').select('*');

    expect(heard).toHaveBeenCalledWith(expect.objectContaining({ retryAfterSeconds: 30 }));
    expect(error?.retryAfterSeconds).toBe(30);
  });

  it('is not raised for one account being locked out of signing in', async () => {
    // "Some information on screen may be missing" is not true of a sign-in
    // lockout, and the sign-in form already says what is.
    stubFetch(() =>
      json(429, { error: 'Too many failed sign-in attempts.', code: 'too_many_attempts', retryAfterSeconds: 600 }, { 'Retry-After': '600' }),
    );
    const { api, onRateLimited } = await freshClient();
    const heard = vi.fn();
    onRateLimited(heard);

    const { error } = await api.auth.signInWithPassword({ email: 'dr@example.ca', password: 'x' });

    expect(error?.code).toBe('too_many_attempts');
    expect(heard).not.toHaveBeenCalled();
  });
});

describe('signing out', () => {
  it('tells the other tabs, which would otherwise keep their access token for up to 15 minutes', async () => {
    stubFetch(() => new Response(null, { status: 204 }));
    const { api } = await freshClient();

    const otherTab = new BroadcastChannel('gptdoc-auth');
    const received = new Promise<unknown>((resolve) => {
      otherTab.onmessage = (event) => resolve(event.data);
    });

    await api.auth.signOut();

    await expect(received).resolves.toEqual({ type: 'signed_out' });
    otherTab.close();
  });
});

describe('changing the password', () => {
  it('sends the current password and adopts the new session the server returns', async () => {
    const calls = stubFetch((url) => {
      if (url.endsWith('/auth/user')) {
        return json(200, { accessToken: 'after-change', user: { id: 'u1', email: 'dr@example.ca' } });
      }
      return json(200, []);
    });
    const { changePassword, api } = await freshClient();

    const { error } = await changePassword({ currentPassword: 'Old-Pass-1', newPassword: 'New-Pass-2', code: '123456' });

    expect(error).toBeNull();
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      password: 'New-Pass-2',
      currentPassword: 'Old-Pass-1',
      code: '123456',
    });
    // Every session was revoked with the change; the next request must carry
    // the one minted for this device, not the one that was just killed.
    await api.from('patients').select('*');
    expect(new Headers(calls[1]!.init?.headers).get('Authorization')).toBe('Bearer after-change');
  });

  it('reports a wrong current password without replaying it', async () => {
    const calls = stubFetch((url) =>
      url.endsWith('/auth/refresh')
        ? refreshed()
        : json(403, { error: 'Current password is incorrect.', code: 'invalid_current_password' }),
    );
    const { changePassword } = await freshClient();

    const { error } = await changePassword({ currentPassword: 'wrong', newPassword: 'New-Pass-2' });

    expect(error?.code).toBe('invalid_current_password');
    expect(calls).toHaveLength(1);
  });
});

describe('the realtime connection', () => {
  it('tries again after an attempt made before sign-in, instead of failing for good', async () => {
    let signedIn = false;
    stubFetch(url => (url.endsWith('/auth/refresh') && signedIn ? refreshed() : json(401, { error: 'Not signed in' })));
    const sockets: Array<{ sent: string[] }> = [];
    vi.stubGlobal('WebSocket', class {
      static OPEN = 1;
      readyState = 1;
      sent: string[] = [];
      private listeners: Record<string, Array<() => void>> = {};
      constructor() { sockets.push(this); queueMicrotask(() => this.listeners.open?.forEach((cb) => cb())); }
      addEventListener(type: string, cb: () => void) { (this.listeners[type] ??= []).push(cb); }
      send(data: string) { this.sent.push(data); }
      close() {}
    });
    const { api } = await freshClient();
    const channel = api.channel('note:n1');
    await expect(channel.track({ editing: false })).rejects.toThrow('not signed in');
    signedIn = true;
    await channel.track({ editing: true });
    expect(sockets).toHaveLength(1);
    expect(JSON.parse(sockets[0]!.sent[0]!)).toMatchObject({ type: 'track', topic: 'realtime:note:n1', state: { editing: true } });
  });
});
