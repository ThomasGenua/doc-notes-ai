/**
 * The recording listening index, as the screen holds it.
 *
 * The index itself is built and kept by the server (server/src/ai/
 * audio-index.ts, migration 0014): the browser asks for one, polls its
 * progress, and receives the completed segments. What stays here is the part
 * that has to be decided next to the transcript on screen — whether a quote
 * may link to the recording at all, and to what.
 *
 * TIMING IS A CLAIM, AND IT IS THE SERVER'S TO MAKE. `timing: 'segment'` means
 * every boundary is a measured one-minute cut of the recording and a link
 * plays that minute. `'provider-segment'` means the transcription provider
 * returned its own timestamps and the link may seek to the provider's span
 * that contains the quote. The screen never infers a sentence position from
 * text; if the provider did not say where a sentence is, the minute is what
 * is offered.
 */

export interface ProviderSpan {
  start: number;
  end: number;
  text: string;
  /** Audio-provider label scoped to its independent minute request. */
  speakerId?: string;
}

export type AudioSpeakerRole = 'clinician' | 'patient' | 'caregiver' | 'interpreter' | 'other';

export interface AudioReviewSegment {
  index: number;
  start: number;
  end: number;
  text: string;
  provider: ProviderSpan[] | null;
}

export type IndexTiming = 'segment' | 'provider-segment';
export type IndexStatus = 'building' | 'complete' | 'cancelled' | 'failed';

/** What the server reports about an index; the shape of every response. */
export interface ListeningIndex {
  id: string;
  noteId: string;
  audioPath: string;
  transcriptHash: string;
  model: string;
  timing: IndexTiming;
  status: IndexStatus;
  totalSegments: number;
  completedSegments: number;
  segments: AudioReviewSegment[];
  requestsMade: number;
  audioSecondsSent: number;
  failure: string | null;
  updatedAt: string;
  completedAt: string | null;
  reused: boolean;
  resumedFrom: number;
  speakerSource?: 'audio-provider' | 'none';
  speakerRoles?: Record<string, AudioSpeakerRole>;
  speakerLinks?: Record<string, string>;
  speakerVersion?: number;
  speakerUndoAvailable?: boolean;
}

export interface IndexEstimate {
  audioSeconds: number;
  segments: number;
  requests: number;
  model: string;
  timing: IndexTiming;
  usdPerMinute: number | null;
  estimatedUsd: number | null;
  exceedsLimit: boolean;
  durationKnown: boolean;
  existing: ListeningIndex | null;
  maxMinutes?: number;
  speakerCapability?: 'audio-provider' | 'none';
}

/** A link the screen may offer: where to seek, and how precise that is. */
export interface AudioLink {
  start: number;
  end: number;
  timing: IndexTiming;
}

/**
 * SHA-256 of the transcript as displayed, hex.
 *
 * Computed on the text the quotes will be matched against — turns joined
 * exactly as the review shows them, or the raw transcript — because that is
 * the version an index is bound to. The server stores the hash and compares;
 * it never needs the text again.
 */
export async function transcriptHash(transcript: string): Promise<string> {
  const bytes = new TextEncoder().encode(transcript);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Whether this index is the one for the recording and transcript on screen. */
export function indexMatches(index: ListeningIndex | null, audioPath: string | null | undefined, hash: string | null): index is ListeningIndex {
  return Boolean(index && audioPath && hash && index.audioPath === audioPath && index.transcriptHash === hash && index.status === 'complete');
}

/**
 * Where a verified quote may jump to, or null.
 *
 * The rules that decide "null" are the ones that keep a link honest, and they
 * have not loosened: the quote must be at least twelve characters, occur
 * exactly once in the transcript, and occur exactly once across the index's
 * segments. Ambiguity gets no shortcut, because a shortcut to the wrong minute
 * of a patient's visit is worse than no shortcut.
 *
 * With provider timing, the link narrows to the provider's span containing
 * the quote — only if exactly one span does. Otherwise it stays the minute.
 */
export function audioLinkForQuote(
  index: ListeningIndex | null,
  audioPath: string | null | undefined,
  hash: string | null,
  transcript: string,
  quote: string,
): AudioLink | null {
  if (!indexMatches(index, audioPath, hash)) return null;
  const text = quote.trim();
  if (text.length < 12) return null;
  if (transcript.indexOf(text) < 0 || transcript.indexOf(text) !== transcript.lastIndexOf(text)) return null;
  const matches = index.segments.filter((s) => s.text.includes(text));
  if (matches.length !== 1) return null;
  const segment = matches[0]!;
  if (segment.text.indexOf(text) !== segment.text.lastIndexOf(text)) return null;

  if (index.timing === 'provider-segment' && segment.provider) {
    const spans = segment.provider.filter((p) => p.text.includes(text));
    if (spans.length === 1) {
      const span = spans[0]!;
      // Legacy rows may contain unchecked timing. A bad span gets only the
      // measured minute, rather than a clamped timestamp labelled precise.
      if (Number.isFinite(span.start) && Number.isFinite(span.end) && span.start >= segment.start && span.end <= segment.end && span.end > span.start) {
        return { start: span.start, end: span.end, timing: 'provider-segment' };
      }
    }
  }
  return { start: segment.start, end: segment.end, timing: 'segment' };
}

/**
 * The sentence shown before a build is confirmed.
 *
 * Returned as a catalog template and its parameters rather than a composed
 * string, so the screen translates it. "Not configured" is said out loud: an
 * estimate that shows nothing where the cost should be reads as free.
 */
export function estimateCopy(estimate: IndexEstimate): { template: string; params: Record<string, string | number> } {
  const alreadySent = estimate.existing?.audioSecondsSent ?? 0;
  const remainingSeconds = Math.max(0, estimate.audioSeconds - alreadySent);
  const minutes = Math.round((remainingSeconds / 60) * 10) / 10;
  if (estimate.existing?.status === 'complete') {
    return { template: 'An index for this recording and transcript already exists. No requests are needed.', params: {} };
  }
  const remaining = estimate.existing ? Math.max(0, estimate.segments - estimate.existing.completedSegments) : estimate.segments;
  if (estimate.estimatedUsd !== null && estimate.usdPerMinute !== null) {
    return {
      template: '{requests} request(s) for {minutes} min of audio, about ${cost} at the configured ${rate}/min.',
      params: { requests: remaining, minutes, cost: (Math.ceil(remainingSeconds / 60 * estimate.usdPerMinute * 100) / 100).toFixed(2), rate: estimate.usdPerMinute.toFixed(3) },
    };
  }
  return {
    template: '{requests} request(s) for {minutes} min of audio. No per-minute rate is configured, so the cost is not shown — it is not free.',
    params: { requests: remaining, minutes },
  };
}

/** Progress, as a template the screen translates. */
export function progressCopy(index: ListeningIndex): { template: string; params: Record<string, string | number> } {
  if (index.resumedFrom > 0 && index.status === 'building') {
    return {
      template: 'Indexing segment {current} of {total} (resumed after {done} already done)',
      params: { current: Math.min(index.totalSegments, index.completedSegments + 1), total: index.totalSegments, done: index.resumedFrom },
    };
  }
  return {
    template: 'Indexing segment {current} of {total}',
    params: { current: Math.min(index.totalSegments, index.completedSegments + 1), total: index.totalSegments },
  };
}
