/**
 * The app's side of the EMR helper: a browser extension (extension/) that
 * types a signed note into the field a clinician clicks in their web EMR.
 *
 * The two talk by this page posting messages to itself. The helper's script
 * listens only on GPTDoc pages, so nothing here needs to know the extension's
 * identity, and a clinic without the helper sees no difference: no helper, no
 * answer, and the handoff card offers nothing new.
 *
 * Only two answers ever come back, "I am here" and "taken" or "not taken".
 * What the helper holds does not return to the page.
 *
 * The names below are the contract with extension/lib/protocol.js.
 * src/lib/emrHelperExtension.test.ts runs the extension's own listener against
 * the messages built here.
 */
const APP_SOURCE = 'gptdoc-app';
const HELPER_SOURCE = 'gptdoc-emr-helper';
const PROTOCOL_VERSION = 1;

export interface EmrHelperOffer {
  noteId: string;
  /** Shown by the helper beside the Insert buttons, so the right patient's chart gets the note. */
  patientLabel: string;
  encounterDate: string;
  /** The EMR the text was formatted for. */
  profileLabel: string;
  /** The whole formatted note, corrections included. */
  whole: string;
  /** The note's own sections; empty when a section alone would leave corrections out. */
  sections: { heading: string; text: string }[];
}

interface HelperReply {
  type: string;
  id: string;
  ok?: boolean;
  helperVersion?: string;
}

function newId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function post(type: string, id: string, payload?: unknown): void {
  window.postMessage(
    { source: APP_SOURCE, version: PROTOCOL_VERSION, type, id, ...(payload === undefined ? {} : { payload }) },
    window.location.origin,
  );
}

/** Posts one message and resolves with the helper's answer to it, or null when none comes in time. */
function ask(
  type: string, answer: string, timeoutMs: number,
  { payload, signal }: { payload?: unknown; signal?: AbortSignal } = {},
): Promise<HelperReply | null> {
  if (typeof window === 'undefined' || signal?.aborted) return Promise.resolve(null);
  const page = window;
  const id = newId();
  return new Promise((resolve) => {
    const finish = (reply: HelperReply | null) => {
      page.removeEventListener('message', onMessage);
      page.clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      resolve(reply);
    };
    const cancel = () => finish(null);
    const onMessage = (event: MessageEvent) => {
      // Only this page's own helper script: not a frame, not another window.
      if (event.source !== page || event.origin !== page.location.origin) return;
      const data = event.data as (HelperReply & { source?: string; version?: number }) | null;
      if (!data || typeof data !== 'object') return;
      if (data.source !== HELPER_SOURCE || data.version !== PROTOCOL_VERSION || data.type !== answer || data.id !== id) return;
      finish(data);
    };
    const timer = page.setTimeout(cancel, timeoutMs);
    page.addEventListener('message', onMessage);
    signal?.addEventListener('abort', cancel);
    post(type, id, payload);
  });
}

/** The installed helper's version, or null when this browser has none. */
export async function pingEmrHelper(timeoutMs = 500, signal?: AbortSignal): Promise<string | null> {
  const reply = await ask('emr-helper/ping', 'emr-helper/pong', timeoutMs, { signal });
  return reply ? reply.helperVersion ?? 'unknown' : null;
}

/** True once the helper holds the note. False when it refused it or did not answer. */
export async function offerToEmrHelper(offer: EmrHelperOffer, timeoutMs = 3000): Promise<boolean> {
  const reply = await ask('emr-helper/offer', 'emr-helper/ack', timeoutMs, { payload: offer });
  return reply?.ok === true;
}

/**
 * Tells the helper to forget whatever it holds.
 *
 * Called at sign-out beside the other browser purges: the helper keeps a note
 * for up to fifteen minutes, and a shared workstation can change hands sooner.
 * Nothing waits on the answer, and no helper means nothing happens.
 */
export function clearEmrHelper(): void {
  try {
    post('emr-helper/clear', newId());
  } catch {
    // No window to post to. Clearing is defence in depth; it must not stop a sign-out.
  }
}
