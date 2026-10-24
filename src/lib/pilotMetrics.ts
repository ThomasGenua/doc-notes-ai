import { supabase } from '@/integrations/supabase/client';

/**
 * PHI-free pilot measurement.
 *
 * The pilot's claim is that ambient scribing saves documentation time without
 * degrading the note. These events are how that claim gets numbers: time per
 * encounter, same-day closure, AI acceptance, explicit rejections, failed
 * sessions, weekly retention. Every field an event carries is an enum, a
 * number or a uuid — the table it lands in has no free-text column at all, so
 * a transcript fragment structurally cannot end up in the metrics
 * (supabase/migrations/20260820190000_pilot-metric-events.sql).
 */

export type PilotMetricEvent =
  | 'recording_started'
  | 'recording_failed'
  | 'transcription_failed'
  /**
   * A retained recording that transcribed on a later attempt. Emitted in
   * addition to the transcription_failed it follows, never instead of it: the
   * pair is what separates an encounter that was rescued from one that was
   * lost, which is the whole reason the audio is now kept.
   */
  | 'transcription_recovered'
  | 'note_drafted'
  | 'note_attached'
  | 'note_approved'
  | 'note_rejected'
  | 'pdf_export_failed'
  | 'pdf_save_failed'
  | 'pdf_save_conflict';

/** Closed set, mirrored by a CHECK constraint: a reason can never be a message. */
export type PilotErrorCode =
  | 'mic_permission_denied'
  | 'recorder_error'
  | 'upload_failed'
  | 'transcription_failed'
  | 'other';

export interface PilotMetricFields {
  /** Correlates one scribe session's events; from newMetricSession(). */
  sessionId?: string | null;
  noteId?: string | null;
  durationMs?: number | null;
  /** note_approved only: distinct review-session rows (any tab/device) durationMs was merged from. */
  durationSessions?: number | null;
  /** Character count of the text the event concerns. A length is not content. */
  chars?: number | null;
  /** note_approved only: share of the AI draft surviving review, from retainedRatio(). */
  retainedRatio?: number | null;
  errorCode?: PilotErrorCode | null;
  editedSections?: number | null;
  formatChange?: 'bullets' | 'prose' | null;
  lengthChange?: 'shorter' | 'longer' | null;
}

export function newMetricSession(): string {
  return crypto.randomUUID();
}

/**
 * Records one event. Fire-and-forget BY DESIGN, which needs saying out loud in
 * a codebase that just spent a week removing unchecked writes: every other
 * write here is clinical or administrative state someone will act on, and
 * reporting success falsely is the harm. A metric is evidence about the
 * product, not about a patient — a failed metric write must never block, delay
 * or toast over a clinician mid-encounter. The failure is still checked and
 * still visible (console + the client error tracker picks up nothing here by
 * design), it is just not the clinician's problem.
 */
export function emitPilotMetric(
  physicianId: string | null | undefined,
  event: PilotMetricEvent,
  fields: PilotMetricFields = {},
): void {
  if (!physicianId) return;

  // Transport failure must not interrupt a save or clinical approval.
  try { void Promise.resolve(supabase
    .from('pilot_metric_events')
    .insert({
      physician_id: physicianId,
      event,
      session_id: fields.sessionId ?? null,
      note_id: fields.noteId ?? null,
      duration_ms: fields.durationMs ?? null,
      duration_sessions: fields.durationSessions ?? null,
      chars: fields.chars ?? null,
      retained_ratio: fields.retainedRatio ?? null,
      error_code: fields.errorCode ?? null,
      edited_sections: fields.editedSections ?? null,
      format_change: fields.formatChange ?? null,
      length_change: fields.lengthChange ?? null,
    }))
    .then(({ error }) => {
      if (error) console.error(`pilot metric ${event} not recorded`);
    }).catch(() => console.error(`pilot metric ${event} not recorded`));
  } catch { console.error(`pilot metric ${event} not recorded`); }
}

/**
 * The share of the AI draft's tokens that survive, in order, into the approved
 * note — "AI text acceptance" as a number in [0, 1].
 *
 * Token-level longest common subsequence over the DRAFT's length:
 *
 *   1.0   signed as written
 *   0.5   half the AI's words survived
 *   0.0   nothing the AI wrote remains
 *
 * Divided by the draft rather than the final on purpose: a clinician who keeps
 * the whole draft and adds two paragraphs of their own has accepted ALL of the
 * AI text, and dividing by the final would report otherwise. Additions are the
 * clinician's business; this measures what happened to the machine's words.
 *
 * Both texts stay in the browser. Only the ratio is ever transmitted.
 */
export function retainedRatio(draft: string, approved: string): number {
  const a = tokens(draft);
  const b = tokens(approved);
  if (a.length === 0) return 0;

  // Two-row LCS. Notes run to a few thousand tokens, so the quadratic table
  // is fine; the cap keeps a pathological paste from freezing the approve
  // button, at the cost of measuring only the first 8000 tokens of each.
  const CAP = 8000;
  const x = a.slice(0, CAP);
  const y = b.slice(0, CAP);

  let prev = new Int32Array(y.length + 1);
  let curr = new Int32Array(y.length + 1);
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      curr[j] = x[i - 1] === y[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], curr[j - 1]);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[y.length] / a.length;
}

/**
 * Case-insensitive word tokens. Punctuation is not a clinical edit — changing
 * "BP 120/80." to "BP 120/80" should read as fully retained — but numbers
 * absolutely are: 120 and 140 are different tokens, so a corrected value
 * lowers the ratio exactly as it should.
 */
function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}/.]+/u)
    // "." and "/" are token characters so "2.5" and "120/80" survive as single
    // tokens — but a sentence-final period then sticks to its word, making
    // "lisinopril." differ from "lisinopril". Trimming the edges keeps the
    // interior (the decimal, the ratio) and drops the punctuation.
    .map((t) => t.replace(/^[./]+|[./]+$/g, ''))
    .filter(Boolean);
}
