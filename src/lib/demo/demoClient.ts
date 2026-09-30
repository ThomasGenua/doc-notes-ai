// Demo-mode backend shim.
//
// Wraps the real backend client so that, while demo mode is active, reads are
// served from local fixtures and writes fail softly with a clear message
// instead of a raw row-level-security error. This is a single interception
// point, so none of the ~90 views need demo-specific branches.
import { demoRows, DEMO_SOAP_NOTE, DEMO_TRANSCRIPT_TURNS } from './fixtures';

export const DEMO_WRITE_MESSAGE = "Demo mode — changes aren't saved. Create an account to save your work.";

function notifyBlockedWrite() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gptdoc:demo-write-blocked'));
  }
}

type Row = Record<string, any>;

const compare = (a: any, b: any) => {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  return a < b ? -1 : 1;
};

/**
 * Minimal PostgREST-shaped query builder over an in-memory array. It supports
 * the subset of the API this app actually uses: the common filters, ordering,
 * range/limit, and the single/maybeSingle/count terminators. Anything it does
 * not model is a no-op that returns the rows unfiltered, which in demo mode is
 * a cosmetic difference, never a data-correctness one.
 */
class DemoQuery<T = Row> implements PromiseLike<{ data: any; error: null; count: number | null }> {
  private rows: Row[];
  private ops: Array<(rows: Row[]) => Row[]> = [];
  private wantSingle = false;
  private maybe = false;
  private wantCount = false;

  constructor(private table: string) {
    this.rows = demoRows(table);
  }

  private push(fn: (rows: Row[]) => Row[]) {
    this.ops.push(fn);
    return this;
  }

  select(_cols?: string, opts?: { count?: string; head?: boolean }) {
    if (opts?.count) this.wantCount = true;
    return this;
  }

  eq(col: string, val: any) { return this.push((r) => r.filter((x) => String(x[col]) === String(val))); }
  neq(col: string, val: any) { return this.push((r) => r.filter((x) => String(x[col]) !== String(val))); }
  gt(col: string, val: any) { return this.push((r) => r.filter((x) => compare(x[col], val) > 0)); }
  gte(col: string, val: any) { return this.push((r) => r.filter((x) => compare(x[col], val) >= 0)); }
  lt(col: string, val: any) { return this.push((r) => r.filter((x) => compare(x[col], val) < 0)); }
  lte(col: string, val: any) { return this.push((r) => r.filter((x) => compare(x[col], val) <= 0)); }
  in(col: string, vals: any[]) { return this.push((r) => r.filter((x) => vals.map(String).includes(String(x[col])))); }
  is(col: string, val: any) { return this.push((r) => r.filter((x) => (val === null ? x[col] == null : x[col] === val))); }
  not(col: string, _op: string, val: any) { return this.push((r) => r.filter((x) => (val === null ? x[col] != null : String(x[col]) !== String(val)))); }
  like(col: string, pattern: string) { return this.matchLike(col, pattern, false); }
  ilike(col: string, pattern: string) { return this.matchLike(col, pattern, true); }
  contains(col: string, vals: any) {
    const list = Array.isArray(vals) ? vals : [vals];
    return this.push((r) => r.filter((x) => Array.isArray(x[col]) && list.every((v) => x[col].includes(v))));
  }
  or(_expr: string) { return this; }
  filter(col: string, _op: string, val: any) { return this.eq(col, val); }
  match(obj: Row) { Object.entries(obj).forEach(([k, v]) => this.eq(k, v)); return this; }

  private matchLike(col: string, pattern: string, ci: boolean) {
    const rx = new RegExp('^' + pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$', ci ? 'i' : '');
    return this.push((r) => r.filter((x) => rx.test(String(x[col] ?? ''))));
  }

  order(col: string, opts?: { ascending?: boolean }) {
    const asc = opts?.ascending !== false;
    return this.push((r) => [...r].sort((a, b) => (asc ? compare(a[col], b[col]) : compare(b[col], a[col]))));
  }
  limit(n: number) { return this.push((r) => r.slice(0, n)); }
  range(from: number, to: number) { return this.push((r) => r.slice(from, to + 1)); }

  single() { this.wantSingle = true; this.maybe = false; return this; }
  maybeSingle() { this.maybe = true; this.wantSingle = true; return this; }
  csv() { return this; }

  private resolveRows() {
    return this.ops.reduce((rows, op) => op(rows), this.rows);
  }

  private settle() {
    const rows = this.resolveRows();
    if (this.wantSingle) {
      return { data: rows[0] ?? null, error: null, count: rows.length };
    }
    return { data: rows, error: null, count: this.wantCount ? rows.length : null };
  }

  then<TResult1 = any, TResult2 = never>(
    onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.settle()).then(onfulfilled, onrejected);
  }
}

/** Writes: never touch the network, always resolve with a demo-mode error. */
const SILENT_WRITE_TABLES = new Set(['audit_logs', 'login_history', 'onboarding_progress', 'cds_rule_fires']);

class DemoWrite implements PromiseLike<{ data: null; error: { message: string; code: string } }> {
  constructor(private silent = false) {}
  select() { return this; }
  single() { return this; }
  maybeSingle() { return this; }
  eq() { return this; }
  in() { return this; }
  match() { return this; }
  order() { return this; }
  limit() { return this; }
  then<TResult1 = any, TResult2 = never>(
    onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    if (!this.silent) notifyBlockedWrite();
    return Promise.resolve({
      data: null,
      error: { message: DEMO_WRITE_MESSAGE, code: 'demo_mode', details: '', hint: '' },
    }).then(onfulfilled, onrejected);
  }
}

function demoFrom(table: string) {
  // Background bookkeeping writes (audit trail, onboarding progress) happen on
  // page load; toasting for those would greet every demo visitor with an error.
  const silent = SILENT_WRITE_TABLES.has(table);
  return {
    select: (cols?: string, opts?: any) => new DemoQuery(table).select(cols, opts),
    insert: () => new DemoWrite(silent),
    upsert: () => new DemoWrite(silent),
    update: () => new DemoWrite(silent),
    delete: () => new DemoWrite(silent),
  };
}

const DEMO_FUNCTION_RESPONSES: Record<string, unknown> = {
  'voice-to-note': { soapNote: DEMO_SOAP_NOTE },
  // The style preview moved off 'voice-to-note' onto its own function;
  // without an entry here the settings screen would start reporting a
  // blocked write in demo mode instead of showing a sample note.
  'note-style-preview': { soapNote: DEMO_SOAP_NOTE },
  'regenerate-soap-from-transcript': { soapNote: DEMO_SOAP_NOTE },
  // The names the function returns (server/src/ai/registry.ts), which the
  // coding widget reads. The scribe read `icd10`/`cpt`, which only this
  // fixture ever supplied, so demo mode showed codes the pilot never could.
  'ai-coding-suggestions': {
    icd10_codes: [{ code: 'E11.9', description: 'Type 2 diabetes mellitus without complications' }],
    cpt_codes: [{ code: '99214', description: 'Office visit, established patient, moderate complexity' }],
  },
  'diarize-transcript': { turns: DEMO_TRANSCRIPT_TURNS },
  // Deliberately returns no verdicts rather than fabricated ones. Demo answers
  // carry sample citations, and stamping "Verified" on a sample would teach a
  // visitor to trust a badge that had checked nothing. The client treats a
  // length mismatch as "not verified" and renders the citations unbadged,
  // which is the honest outcome; the entry exists only so demo mode does not
  // toast a blocked-write error for a read-only lookup.
  'verify-citations': { citations: [] },
};

/**
 * A channel that connects to nothing.
 *
 * The demo client used to let `channel()` through to the real backend, and its
 * own comment said so — "behaves like the real one for anything demo mode does
 * not intercept (auth, realtime)". Reads were fixtures and writes were
 * blocked, so realtime was the one path left by which live data could reach a
 * screen showing invented data.
 *
 * That is not theoretical. Demo mode is entered by a client-side navigation
 * (`enterDemoMode(); navigate('/app')`) which keeps the session, the tokens
 * and the socket exactly as they were. A clinician who clicks "Try the demo"
 * lands on /app, NotificationCenter mounts, and it subscribes to
 * `clinical_alerts` and `tasks` with their real credentials — so a real
 * patient's alert title arrives as a toast, over a demo chart, on a screen
 * somebody is being shown precisely because it was supposed to contain
 * nothing real.
 *
 * Every method is the real shape and does nothing: callers chain
 * `.on(...).subscribe()` synchronously and hand the result back to
 * `removeChannel()` later, so anything less than the whole surface breaks a
 * component rather than quieting it. `subscribe` reports SUBSCRIBED because a
 * demo is not the place to render a connection error, and presence state is
 * empty rather than absent — nobody else is here.
 */
function inertChannel(): Record<string, unknown> {
  const channel: Record<string, unknown> = {
    on: () => channel,
    subscribe: (statusCallback?: (status: string) => void) => {
      statusCallback?.('SUBSCRIBED');
      return channel;
    },
    unsubscribe: () => {},
    track: async () => {},
    untrack: async () => {},
    presenceState: () => ({}),
    send: async () => {},
    topic: 'demo',
  };
  return channel;
}

/**
 * Returns a client that behaves like the real one for anything demo mode does
 * not intercept (auth), but serves fixtures for table reads, blocks writes,
 * and gives realtime nothing to connect to.
 */
export function createDemoClient<T extends object>(real: T): T {
  return new Proxy(real, {
    get(target, prop, receiver) {
      if (prop === 'from') return demoFrom;
      if (prop === 'rpc' || prop === 'sendLabOrder') {
        return async () => {
          notifyBlockedWrite();
          return { data: null, error: { message: DEMO_WRITE_MESSAGE, code: 'demo_mode' } };
        };
      }
      if (prop === 'functions') {
        return {
          invoke: async (name: string, _opts?: unknown) => {
            const canned = DEMO_FUNCTION_RESPONSES[name];
            if (canned) return { data: canned, error: null };
            notifyBlockedWrite();
            return { data: null, error: { message: DEMO_WRITE_MESSAGE, code: 'demo_mode' } };
          },
        };
      }
      // No live socket in demo mode. See inertChannel() for what was arriving
      // through this before: real alerts, as toasts, over a demo chart.
      if (prop === 'channel') return () => inertChannel();
      if (prop === 'removeChannel') return () => {};
      if (prop === 'removeAllChannels') return () => {};
      if (prop === 'getChannels') return () => [];
      if (prop === 'storage') {
        return {
          from: () => ({
            upload: async () => { notifyBlockedWrite(); return { data: null, error: { message: DEMO_WRITE_MESSAGE } }; },
            remove: async () => { notifyBlockedWrite(); return { data: null, error: { message: DEMO_WRITE_MESSAGE } }; },
            list: async () => ({ data: [], error: null }),
            download: async () => ({ data: null, error: { message: DEMO_WRITE_MESSAGE } }),
            createSignedUrl: async () => ({ data: null, error: { message: DEMO_WRITE_MESSAGE } }),
            getPublicUrl: () => ({ data: { publicUrl: '' } }),
          }),
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as T;
}
