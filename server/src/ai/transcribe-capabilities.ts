export type ProviderTiming = 'none' | 'segment';
export interface ProviderSegment { start: number; end: number; text: string; speakerId?: string }

/** Explicit capabilities for documented formats; unknown gateway models receive ordinary JSON. */
export function providerDiarization(model: string): boolean {
  return /(^|\/)gpt-4o-transcribe-diarize$/.test(model);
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
