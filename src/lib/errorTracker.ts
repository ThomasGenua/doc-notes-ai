/**
 * Lightweight client-side error tracker.
 * Captures runtime errors, unhandled promise rejections, and manually reported
 * errors into an in-memory ring buffer that can be inspected in the Observability
 * view. No external services are contacted.
 */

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
