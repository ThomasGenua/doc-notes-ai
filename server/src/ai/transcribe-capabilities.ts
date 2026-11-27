export type ProviderTiming = 'none' | 'segment';
export interface ProviderSegment { start: number; end: number; text: string; speakerId?: string }

/** Explicit capabilities for documented formats; unknown gateway models receive ordinary JSON. */
export function providerDiarization(model: string): boolean {
  return /(^|\/)(gpt-4o-transcribe-diarize|nova-2|nova-3)$/.test(model);
}
export function timingForModel(model: string): ProviderTiming {
  return /(^|\/)whisper-1$/.test(model) || providerDiarization(model) ? 'segment' : 'none';
}

export function transcriptionFields(model: string, bias: string, language: string | null): Record<string, string> {
  if (providerDiarization(model)) return { response_format: 'diarized_json', chunking_strategy: 'auto' };
  return {
    ...(bias ? { prompt: bias } : {}), ...(language ? { language } : {}),
    ...(timingForModel(model) === 'segment' ? { response_format: 'verbose_json', 'timestamp_granularities[]': 'segment' } : {}),
  };
}

/**
 * Validates Deepgram /v1/listen JSON output when acoustic diarization is active.
 * Speaker numbers become opaque labels (`Speaker 1`, `Speaker 2`, ...) — never
 * inferred clinical roles — and malformed/out-of-bounds spans fall back honestly
 * to plain text without claiming complete speaker separation.
 */
export function parseDeepgramResponse(
  raw: unknown,
  duration: number | null,
): { text: string; segments: ProviderSegment[] | null; diarized: boolean } {
  if (!raw || typeof raw !== 'object') return { text: '', segments: null, diarized: false };
  const results = (raw as { results?: Record<string, unknown> }).results;
  if (!results || typeof results !== 'object') return { text: '', segments: null, diarized: false };

  const channels = Array.isArray(results.channels) ? results.channels : [];
  const firstAlt = channels[0] && typeof channels[0] === 'object'
    ? ((channels[0] as { alternatives?: unknown[] }).alternatives?.[0] as { transcript?: unknown } | undefined)
    : undefined;
  const fallbackText = typeof firstAlt?.transcript === 'string' ? firstAlt.transcript.trim() : '';

  const utterances = Array.isArray(results.utterances) ? results.utterances : null;
  if (!utterances || utterances.length === 0 || utterances.length > 2000) {
    return { text: fallbackText, segments: null, diarized: false };
  }

  let previousStart = -1;
  const segments: ProviderSegment[] = [];
  for (const item of utterances) {
    if (!item || typeof item !== 'object') return { text: fallbackText, segments: null, diarized: false };
    const u = item as Record<string, unknown>;
    if (
      typeof u.start !== 'number' || typeof u.end !== 'number' ||
      !Number.isFinite(u.start) || !Number.isFinite(u.end) ||
      u.start < 0 || u.end <= u.start || u.start < previousStart ||
      (duration !== null && u.end > duration + 0.25) ||
      typeof u.transcript !== 'string' || !u.transcript.trim() || u.transcript.length > 200_000
    ) {
      return { text: fallbackText, segments: null, diarized: false };
    }
    const rawSpeaker = u.speaker;
    const speakerId =
      typeof rawSpeaker === 'number' && Number.isInteger(rawSpeaker) && rawSpeaker >= 0 && rawSpeaker <= 64
        ? `Speaker ${rawSpeaker + 1}`
        : typeof rawSpeaker === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(rawSpeaker)
          ? rawSpeaker
          : null;
    if (!speakerId) return { text: fallbackText, segments: null, diarized: false };
    previousStart = u.start;
    segments.push({ start: u.start, end: u.end, text: u.transcript.trim(), speakerId });
  }

  const text = fallbackText || segments.map((s) => s.text).join(' ');
  return { text, segments, diarized: segments.length > 0 };
}

/** Reject an invalid batch instead of silently skipping bad spans and claiming a complete separation. */
export function validatedProviderSegments(raw: unknown, model: string, duration: number | null): ProviderSegment[] | null {
  if (timingForModel(model) === 'none' || !Array.isArray(raw) || !raw.length || raw.length > 2000) return null;
  const diarized = providerDiarization(model);
  let previousStart = -1;
  const segments: ProviderSegment[] = [];
  for (const value of raw) {
    if (!value || typeof value !== 'object') return null;
    const s = value as Record<string, unknown>;
    if (typeof s.start !== 'number' || typeof s.end !== 'number' || !Number.isFinite(s.start) || !Number.isFinite(s.end) ||
        s.start < 0 || s.end <= s.start || s.start < previousStart || (duration !== null && s.end > duration + 0.05) ||
        typeof s.text !== 'string' || !s.text.trim() || s.text.length > 200000) return null;
    if (diarized && (typeof s.speaker !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(s.speaker))) return null;
    previousStart = s.start;
    segments.push({ start: s.start, end: s.end, text: s.text, ...(diarized ? { speakerId: String(s.speaker) } : {}) });
  }
  return segments;
}
