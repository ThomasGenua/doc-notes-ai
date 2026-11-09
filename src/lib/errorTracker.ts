/**
 * Fixed diagnostic categories only, in memory and on the wire. Error text is
 * deliberately not inspected: names and clinical prose cannot be regex-scrubbed
 * reliably. No raw errors, context, URLs, headers or stacks are retained here.
 */
const SOURCE_DETAILS = {
  window: { code: 'runtime_error', message: 'A browser runtime error occurred.' },
  unhandledrejection: { code: 'unhandled_rejection', message: 'An operation failed unexpectedly.' },
  react: { code: 'render_error', message: 'A view could not be rendered.' },
  manual: { code: 'manual_error', message: 'An application error was reported.' },
  retry: { code: 'retry_failed', message: 'An operation required a retry.' },
} as const;
export type TrackedErrorSource = keyof typeof SOURCE_DETAILS;
export interface TrackedError {
  readonly id: string;
  readonly code: typeof SOURCE_DETAILS[TrackedErrorSource]['code'];
  readonly message: string;
  readonly source: TrackedErrorSource;
  readonly timestamp: string;
}
type Listener = (errors: TrackedError[]) => void;
const MAX_ENTRIES = 100;
const buffer: TrackedError[] = [];
const listeners = new Set<Listener>();
let installed = false;
let sequence = 0;
// Deduplicate by a fixed category, never by a hash or copy of clinical text.
// At most five automatic reports per page load; failures are not retried.
const reported = new Set<TrackedError['code']>();

function notify(listener: Listener) {
  try { listener([...buffer]); } catch { /* A diagnostic must not cause a crash. */ }
}

function report(entry: TrackedError): void {
  const apiUrl = import.meta.env.VITE_API_URL;
  if (!apiUrl || reported.has(entry.code)) return;
  reported.add(entry.code);
  try {
    const revision = typeof __GPTDOC_BUILD__ === 'undefined' ? null : __GPTDOC_BUILD__.revision;
    const payload = {
      schemaVersion: 1,
      code: entry.code,
      buildRevision: typeof revision === 'string' && revision.length === 40 && /^[a-f0-9]{40}$/.test(revision) ? revision : null,
    };
    void fetch(`${apiUrl}/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      // Do not follow a misconfigured endpoint to another host.
      redirect: 'error',
      keepalive: true,
    }).catch(() => { /* No retry and no recursive error reporting. */ });
  } catch { /* Reporting must never become a second failure. */ }
}

/** Signature retained for callers; neither error nor context is read or stored. */
export function trackError(_error: unknown, source: TrackedErrorSource = 'manual', _context?: Record<string, unknown>) {
  const safeSource = typeof source === 'string' && Object.prototype.hasOwnProperty.call(SOURCE_DETAILS, source) ? source : 'manual';
  const { code, message } = SOURCE_DETAILS[safeSource];
  const entry: TrackedError = Object.freeze({
    id: String(++sequence), code, message, source: safeSource, timestamp: new Date().toISOString(),
  });
  buffer.unshift(entry);
  if (buffer.length > MAX_ENTRIES) buffer.length = MAX_ENTRIES;
  listeners.forEach(notify);
  // Only fixed codes. Framework/browser-generated console logs are separate.
  console.warn('[errorTracker]', entry.code);
  report(entry);
}

export function getTrackedErrors(): TrackedError[] { return [...buffer]; }
export function clearTrackedErrors() { buffer.length = 0; listeners.forEach(notify); }
export function subscribeTrackedErrors(listener: Listener): () => void {
  listeners.add(listener);
  notify(listener);
  return () => { listeners.delete(listener); };
}
export function installGlobalErrorHandlers() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  // Do not dereference event.reason/error: they can hold arbitrary objects.
  window.addEventListener('error', () => { trackError(undefined, 'window'); });
  window.addEventListener('unhandledrejection', () => { trackError(undefined, 'unhandledrejection'); });
}
