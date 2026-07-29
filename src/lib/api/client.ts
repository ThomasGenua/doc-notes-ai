/**
 * Compatibility layer replacing supabase-js.
 *
 * It reproduces the slice of the supabase-js surface this app actually uses —
 * measured, not guessed: 228 `.from()` calls, 15 `.auth.*` calls, 36
 * `functions.invoke`, 5 storage calls. Keeping the shape means all 82 files
 * that import the client keep compiling, and call sites can move to a typed
 * API client gradually instead of in one change.
 *
 * The important inherited behaviour: these methods resolve to `{ data, error }`
 * and never reject. Existing code checks `error` rather than catching, so a
 * thrown rejection here would surface as an unhandled promise rejection in
 * dozens of components.
 */

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';

export interface ApiError {
  message: string;
  code?: string;
  status?: number;
}

export interface Result<T> {
  data: T | null;
  error: ApiError | null;
}

// --- session -----------------------------------------------------------------

export interface SessionUser {
  id: string;
  email: string;
  user_metadata: Record<string, unknown>;
  created_at?: string;
}

export interface Session {
  access_token: string;
  user: SessionUser;
}

type AuthEvent = 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED' | 'PASSWORD_RECOVERY';
type AuthListener = (event: AuthEvent, session: Session | null) => void;

/**
 * The access token is held in memory only. supabase-js persisted the whole
 * session to localStorage; the refresh token now lives in an httpOnly cookie
 * instead, so script cannot read the long-lived credential. Losing the access
 * token on reload is fine — `restore()` exchanges the cookie for a new one.
 */
let session: Session | null = null;
const listeners = new Set<AuthListener>();

function emit(event: AuthEvent): void {
  for (const listener of listeners) listener(event, session);
}

function setSessionState(next: Session | null, event: AuthEvent): void {
  session = next;
  emit(event);
}

/** Deduplicates concurrent refreshes so a burst of 401s triggers one exchange. */
let refreshInFlight: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const response = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) {
        setSessionState(null, 'SIGNED_OUT');
        return false;
      }
      const body = await response.json();
      setSessionState(
        { access_token: body.accessToken, user: body.user },
        session ? 'TOKEN_REFRESHED' : 'SIGNED_IN',
      );
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

/** Called once on boot to turn the refresh cookie into a live session. */
export async function restoreSession(): Promise<Session | null> {
  await refreshSession();
  return session;
}

// --- transport ---------------------------------------------------------------

async function request<T>(
  path: string,
  init: RequestInit = {},
  retryOn401 = true,
): Promise<Result<T>> {
  try {
    const headers = new Headers(init.headers);
    headers.set('Content-Type', 'application/json');
    if (session) headers.set('Authorization', `Bearer ${session.access_token}`);

    const response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });

    // A 401 usually means the short-lived access token expired mid-session.
    // Refresh once and replay; if that fails the user is genuinely signed out.
    if (response.status === 401 && retryOn401) {
      if (await refreshSession()) return request<T>(path, init, false);
    }

    if (response.status === 204) return { data: null, error: null };

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      return {
        data: null,
        error: {
          message: body?.error ?? `Request failed (${response.status})`,
          code: body?.code,
          status: response.status,
        },
      };
    }

    return { data: body as T, error: null };
  } catch (err) {
    return {
      data: null,
      error: { message: err instanceof Error ? err.message : 'Network error' },
    };
  }
}

// --- query builder -----------------------------------------------------------

type Row = Record<string, any>;

class QueryBuilder<T = Row[]> implements PromiseLike<Result<T>> {
  private readonly params = new URLSearchParams();
  private method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET';
  private payload: unknown;
  private singleMode: 'one' | 'maybe' | null = null;

  constructor(private readonly table: string) {}

  select(columns = '*'): this {
    this.params.set('select', columns);
    return this;
  }

  insert(values: Row | Row[]): this {
    this.method = 'POST';
    this.payload = values;
    return this;
  }

  update(values: Row): this {
    this.method = 'PATCH';
    this.payload = values;
    return this;
  }

  /**
   * Supabase upsert has no direct equivalent here. Only four call sites use it,
   * all with onConflict on a unique key, so it is routed to insert and the
   * server's ON CONFLICT handling. Left explicit rather than silently aliased
   * so the difference is visible when those call sites are migrated properly.
   */
  upsert(values: Row | Row[], _options?: { onConflict?: string }): this {
    return this.insert(values);
  }

  delete(): this {
    this.method = 'DELETE';
    return this;
  }

  eq(column: string, value: unknown): this  { return this.filter(column, 'eq', value); }
  neq(column: string, value: unknown): this { return this.filter(column, 'neq', value); }
  gt(column: string, value: unknown): this  { return this.filter(column, 'gt', value); }
  gte(column: string, value: unknown): this { return this.filter(column, 'gte', value); }
  lt(column: string, value: unknown): this  { return this.filter(column, 'lt', value); }
  lte(column: string, value: unknown): this { return this.filter(column, 'lte', value); }
  like(column: string, value: string): this { return this.filter(column, 'like', value); }
  ilike(column: string, value: string): this { return this.filter(column, 'ilike', value); }

  is(column: string, value: null | boolean): this {
    this.params.append(column, `is.${value === null ? 'null' : String(value)}`);
    return this;
  }

  in(column: string, values: readonly unknown[]): this {
    this.params.append(column, `in.(${values.map((v) => String(v)).join(',')})`);
    return this;
  }

  not(column: string, operator: string, value: unknown): this {
    this.params.append(column, `not.${operator}.${String(value)}`);
    return this;
  }

  or(expression: string): this {
    this.params.append('or', `(${expression})`);
    return this;
  }

  match(criteria: Row): this {
    for (const [column, value] of Object.entries(criteria)) this.eq(column, value);
    return this;
  }

  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): this {
    const direction = options?.ascending === false ? 'desc' : 'asc';
    const nulls =
      options?.nullsFirst === undefined ? '' : options.nullsFirst ? '.nullsfirst' : '.nullslast';
    // Repeated .order() calls compose left-to-right, as in PostgREST.
    const existing = this.params.get('order');
    const term = `${column}.${direction}${nulls}`;
    this.params.set('order', existing ? `${existing},${term}` : term);
    return this;
  }

  limit(count: number): this {
    this.params.set('limit', String(count));
    return this;
  }

  range(from: number, to: number): this {
    this.params.set('offset', String(from));
    this.params.set('limit', String(to - from + 1));
    return this;
  }

  single(): QueryBuilder<Row> {
    this.singleMode = 'one';
    return this as unknown as QueryBuilder<Row>;
  }

  maybeSingle(): QueryBuilder<Row | null> {
    this.singleMode = 'maybe';
    return this as unknown as QueryBuilder<Row | null>;
  }

  private filter(column: string, operator: string, value: unknown): this {
    this.params.append(column, `${operator}.${String(value)}`);
    return this;
  }

  then<R1 = Result<T>, R2 = never>(
    onfulfilled?: ((value: Result<T>) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private async execute(): Promise<Result<T>> {
    const query = this.params.toString();
    const path = `/data/${this.table}${query ? `?${query}` : ''}`;

    const init: RequestInit = { method: this.method };
    if (this.payload !== undefined) init.body = JSON.stringify(this.payload);

    const result = await request<Row[]>(path, init);
    if (result.error) return { data: null, error: result.error };

    const rows = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

    if (this.singleMode === 'one') {
      if (rows.length !== 1) {
        // Mirrors PostgREST's PGRST116, which several call sites check for.
        return {
          data: null,
          error: {
            message: 'JSON object requested, multiple (or no) rows returned',
            code: 'PGRST116',
          },
        };
      }
      return { data: rows[0] as T, error: null };
    }

    if (this.singleMode === 'maybe') {
      return { data: (rows[0] ?? null) as T, error: null };
    }

    return { data: rows as T, error: null };
  }
}

// --- public client -----------------------------------------------------------

export const api = {
  from(table: string) {
    return new QueryBuilder(table);
  },

  /** RPC is unused by the frontend today; present so a call site fails loudly. */
  rpc(name: string, args?: Row) {
    return request(`/rpc/${name}`, { method: 'POST', body: JSON.stringify(args ?? {}) });
  },

  functions: {
    async invoke(name: string, options?: { body?: unknown }): Promise<Result<any>> {
      return request(`/ai/${name}`, {
        method: 'POST',
        body: JSON.stringify(options?.body ?? {}),
      });
    },
  },

  storage: {
    from(_bucket: string) {
      return {
        async upload(path: string, file: File) {
          const signed = await request<{ url: string; key: string }>('/storage/upload-url', {
            method: 'POST',
            body: JSON.stringify({ fileName: path, contentType: file.type }),
          });
          if (signed.error || !signed.data) return { data: null, error: signed.error };

          const put = await fetch(signed.data.url, { method: 'PUT', body: file });
          if (!put.ok) {
            return { data: null, error: { message: 'Upload failed', status: put.status } };
          }
          return { data: { path: signed.data.key }, error: null };
        },

        async createSignedUrl(key: string) {
          const result = await request<{ url: string }>('/storage/download-url', {
            method: 'POST',
            body: JSON.stringify({ key }),
          });
          return result.error
            ? { data: null, error: result.error }
            : { data: { signedUrl: result.data!.url }, error: null };
        },

        async remove(keys: string[]) {
          for (const key of keys) {
            await request(`/storage/object?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
          }
          return { data: null, error: null };
        },
      };
    },
  },

  auth: {
    async getSession(): Promise<{ data: { session: Session | null } }> {
      if (!session) await refreshSession();
      return { data: { session } };
    },

    async getUser(): Promise<{ data: { user: SessionUser | null }; error: ApiError | null }> {
      if (!session) await refreshSession();
      return { data: { user: session?.user ?? null }, error: null };
    },

    async signInWithPassword({ email, password }: { email: string; password: string }) {
      const result = await request<{ accessToken: string; user: SessionUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      if (result.error || !result.data) return { data: { session: null }, error: result.error };

      setSessionState({ access_token: result.data.accessToken, user: result.data.user }, 'SIGNED_IN');
      return { data: { session }, error: null };
    },

    async signUp({
      email,
      password,
      options,
    }: {
      email: string;
      password: string;
      options?: { data?: Record<string, unknown> };
    }) {
      const result = await request<{ user: SessionUser }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, password, userMetadata: options?.data ?? {} }),
      });
      return { data: { user: result.data?.user ?? null }, error: result.error };
    },

    async signOut() {
      await request('/auth/logout', { method: 'POST' });
      setSessionState(null, 'SIGNED_OUT');
      return { error: null };
    },

    async updateUser(attributes: { password?: string; data?: Record<string, unknown> }) {
      const result = await request<{ user: SessionUser }>('/auth/user', {
        method: 'PATCH',
        body: JSON.stringify(attributes),
      });
      return { data: { user: result.data?.user ?? null }, error: result.error };
    },

    async resetPasswordForEmail(email: string, options?: { redirectTo?: string }) {
      const result = await request('/auth/password-reset', {
        method: 'POST',
        body: JSON.stringify({ email, redirectTo: options?.redirectTo }),
      });
      return { data: {}, error: result.error };
    },

    async signInWithOtp({ email }: { email: string }) {
      const result = await request('/auth/magic-link', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      return { data: {}, error: result.error };
    },

    async resend({ email }: { type?: string; email: string }) {
      const result = await request('/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      return { data: {}, error: result.error };
    },

    async setSession({ access_token }: { access_token: string; refresh_token?: string }) {
      // Used by the email-link flows, which land with a token in the URL.
      const result = await request<{ user: SessionUser }>('/auth/me', {
        headers: { Authorization: `Bearer ${access_token}` },
      });
      if (result.error || !result.data) return { data: { session: null }, error: result.error };

      setSessionState({ access_token, user: result.data.user }, 'SIGNED_IN');
      return { data: { session }, error: null };
    },

    onAuthStateChange(callback: AuthListener) {
      listeners.add(callback);
      // supabase-js fires the current state asynchronously on subscribe; several
      // components rely on that to initialise.
      queueMicrotask(() => callback(session ? 'SIGNED_IN' : 'SIGNED_OUT', session));

      return {
        data: {
          subscription: {
            unsubscribe: () => listeners.delete(callback),
          },
        },
      };
    },
  },
};

export type ApiClient = typeof api;
