/**
 * Client-side error tracker.
 *
 * Captures runtime errors, unhandled promise rejections, and manually reported
 * errors into an in-memory ring buffer for the Observability view, AND reports
 * them to the API server so they reach somewhere a human will actually look.
 *
 * The buffer alone was the whole mechanism until now: 100 entries, wiped on
 * refresh, visible only in the devtools of the machine that crashed. A
 * physician hitting an error mid-encounter produced no signal the team could
 * see, which is why the ClinicalAlertsWidget crash found during the cutover had
 * to be found by driving a browser rather than by being told about it.
 */
import { scrubError } from './errorScrub';

export type TrackedErrorSource =
  | "window"
  | "unhandledrejection"
  | "react"
  | "manual"
  | "retry";

export interface TrackedError {
  id: string;
  message: string;
  source: TrackedErrorSource;
  stack?: string;
  context?: Record<string, unknown>;
  url: string;
  userAgent: string;
  timestamp: string;
}

type Listener = (errors: TrackedError[]) => void;

const MAX_ENTRIES = 100;
const buffer: TrackedError[] = [];
const listeners = new Set<Listener>();
let installed = false;

function emit() {
  const snapshot = [...buffer];
  listeners.forEach((l) => {
    try {
      l(snapshot);
    } catch {
      /* ignore listener errors */
    }
  });
}

const API_URL = import.meta.env.VITE_API_URL ?? '';

/**
 * Messages already sent this session. A component that throws on every render
 * produces an error per render, and without this the first crash loop would
 * turn a diagnostic into a denial of service against the server's log — and
 * against the endpoint's own rate limit, which would then drop the errors that
 * came after it.
 */
const reported = new Set<string>();
const MAX_DISTINCT_REPORTS = 25;

/**
 * Sends an error to the server, scrubbed. Deliberately fire-and-forget and
 * silent: the reporting path must never throw, never retry, and never surface
 * anything to the clinician, because it exists to observe a failure and would
 * otherwise become a second one.
 *
 * `context` is NOT sent. It is an arbitrary object supplied by whichever call
 * site reported the error, and on this app that is as likely to be a patient
 * record as it is a line number.
 */
function report(entry: TrackedError): void {
  if (!API_URL) return;

  try {
    const key = `${entry.source}:${entry.message}`;
    if (reported.has(key) || reported.size >= MAX_DISTINCT_REPORTS) return;
    reported.add(key);

    const scrubbed = scrubError({
      message: entry.message,
      stack: entry.stack,
      url: entry.url,
      source: entry.source,
    });

    void fetch(`${API_URL}/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(scrubbed),
      // Survives the page being torn down, which is exactly when a fatal error
      // is most likely to be reported.
      keepalive: true,
    }).catch(() => {
      /* Reporting failed. There is nothing useful to do about it here. */
    });
  } catch {
    /* Never let the reporter throw. */
  }
}

export function trackError(
  err: unknown,
  source: TrackedErrorSource = "manual",
  context?: Record<string, unknown>
) {
  const error = err instanceof Error ? err : new Error(String(err));
  const entry: TrackedError = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    message: error.message || "Unknown error",
    source,
    stack: error.stack,
    context,
    url: typeof window !== "undefined" ? window.location.href : "",
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
    timestamp: new Date().toISOString(),
  };
  buffer.unshift(entry);
  if (buffer.length > MAX_ENTRIES) buffer.length = MAX_ENTRIES;
  emit();
  // Mirror to console for dev visibility
  if (typeof console !== "undefined") {
    console.warn(`[errorTracker:${source}]`, entry.message, context ?? "");
  }
  report(entry);
}

export function getTrackedErrors(): TrackedError[] {
  return [...buffer];
}

export function clearTrackedErrors() {
  buffer.length = 0;
  emit();
}

export function subscribeTrackedErrors(listener: Listener): () => void {
  listeners.add(listener);
  listener([...buffer]);
  return () => listeners.delete(listener);
}

export function installGlobalErrorHandlers() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => {
    trackError(event.error ?? event.message, "window", {
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    trackError(event.reason, "unhandledrejection");
  });
}
