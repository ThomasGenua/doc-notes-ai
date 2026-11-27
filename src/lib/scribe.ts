import type { Json } from '@/lib/api/database.types';
import type { VisitContextData } from '@/lib/scribeWorkspace';
import type { TranscriptTurn, TranscriptSpeaker } from '@/types/medical';

/**
 * Shared helpers for the ambient scribe. Both the SOAP and diarization calls
 * are served by three different backends — the api edge functions, the
 * standalone API server, and the demo shim — and they do not agree on response
 * shape. Rather than teach every call site all three, the normalising happens
 * here.
 */

const SPEAKERS: readonly TranscriptSpeaker[] = ['clinician', 'patient', 'interpreter', 'other'];

/**
 * The generic `/ai/:name` route on the standalone server wraps free-text
 * completions as `{ content }`, the edge functions return a named key
 * (`soapNote` for voice-to-note, `soap` for regenerate-soap-from-transcript),
 * and a JSON-mode response that failed to parse arrives as `{ raw }`. Any of
 * them is a SOAP note; none of them is worth a bug report from a clinician.
 */
export function extractSoapNote(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const d = data as Record<string, unknown>;
  for (const key of ['soapNote', 'soap', 'content', 'raw']) {
    const value = d[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/**
 * Coerces a diarization response into turns we are willing to store.
 *
 * The edge function already filters and clamps speaker labels, but the
 * standalone server returns the model's JSON verbatim, so the same guarantees
 * have to hold here for the two paths to behave identically. An unrecognised
 * label becomes 'other' rather than dropping the turn — text with a vague
 * label still helps a clinician review the encounter.
 */
export function normalizeTurns(raw: unknown): TranscriptTurn[] {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { turns?: unknown } | null)?.turns)
      ? (raw as { turns: unknown[] }).turns
      : [];

  const turns: TranscriptTurn[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const { speaker, text, participant: rawParticipant } = item as { speaker?: unknown; text?: unknown; participant?: unknown };
    const participant = typeof rawParticipant === 'string' ? rawParticipant.replace(/[\r\n\t]/g, ' ').trim().slice(0, 80) || undefined : undefined;
    if (typeof text !== 'string' || !text.trim()) continue;
    const label = SPEAKERS.includes(speaker as TranscriptSpeaker)
      ? (speaker as TranscriptSpeaker)
      : 'other';

    // Consecutive same-speaker turns are merged so the transcript reads as
    // conversation rather than as a list of fragments.
    const previous = turns[turns.length - 1];
    if (previous && previous.speaker === label && previous.participant === participant) {
      previous.text = `${previous.text} ${text.trim()}`;
    } else {
      turns.push({ speaker: label, text: text.trim(), ...(participant ? { participant } : {}) });
    }
  }
  return turns;
}

/**
 * Widens turns to the generated `Json` column type.
 *
 * api's `Json` only admits object types carrying an index signature, which
 * a named interface never does — the values are plain strings and round-trip
 * through jsonb unchanged, so the assertion is kept to this one boundary rather
 * than repeated at each insert.
 */
export function turnsToJson(turns: TranscriptTurn[]): Json {
  return turns as unknown as Json;
}

export const SPEAKER_LABELS: Record<TranscriptSpeaker, string> = {
  clinician: 'Doctor',
  patient: 'Patient',
  interpreter: 'Interpreter',
  other: 'Other',
};

/**
 * Renders turns back to text for prompting. Labelling the speakers materially
 * improves SOAP generation: "have you had any chest pain" is history-taking
 * when the clinician says it and a symptom report when the patient does, and a
 * flat transcript leaves the model to guess.
 */
export function turnsToPrompt(turns: TranscriptTurn[]): string {
  return turns.map((t) => `${SPEAKER_LABELS[t.speaker]}${t.participant ? ` (${t.participant.replace(/[\r\n\t]/g, ' ')})` : ''}: ${t.text}`).join('\n');
}

/** mm:ss for a recording length. Hours are not expected in a clinic encounter. */
export function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * The reason an AI call failed, in the words the caller gave.
 *
 * `e instanceof Error` is not enough. The API client resolves to
 * `{ data, error }` where `error` is a plain object, so every call site that
 * threw it and then tested for Error reported its own generic fallback and
 * discarded the one line that said why — including the server's validation
 * messages, which are written to be read by a clinician ("no section titled
 * ...", "noteLength must be one of ...").
 */
/**
 * Converts audio-level diarized segments into editable transcript turns using
 * opaque speaker labels (`Speaker 1`, `Speaker 2`) without guessing clinical
 * roles, merging adjacent utterances from the same acoustic speaker.
 */
export function segmentsToAcousticTurns(
  segments: ReadonlyArray<{ text: string; speakerId?: string }>,
): TranscriptTurn[] {
  const turns: TranscriptTurn[] = [];
  for (const segment of segments) {
    const text = segment.text.trim();
    if (!text) continue;
    const participant = segment.speakerId?.replace(/[\r\n\t]/g, ' ').trim().slice(0, 80) || undefined;
    const previous = turns[turns.length - 1];
    if (previous && previous.speaker === 'other' && previous.participant === participant) {
      previous.text = `${previous.text} ${text}`;
    } else {
      turns.push({ speaker: 'other', text, ...(participant ? { participant } : {}) });
    }
  }
  return turns;
}

/**
 * Formats clinician-supplied pre-visit context so note grounding recognizes
 * facts sourced from the scratchpad or attached labs/documents as `chart`.
 */
export function formatVisitContextForGrounding(context: VisitContextData | null | undefined): string {
  if (!context) return '';
  const parts: string[] = [];
  if (context.scratchpad.trim()) {
    parts.push(`Clinician scratchpad:\n${context.scratchpad.trim()}`);
  }
  for (const source of context.sources) {
    parts.push(`[${source.kind.toUpperCase()}] ${source.label}:\n${source.excerpt}`);
  }
  return parts.join('\n\n');
}

export function gatewayErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return fallback;
}
