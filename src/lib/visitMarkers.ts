export interface VisitMarker {
  id: string;
  kind: 'review' | 'medication' | 'followup' | 'question';
  reviewed: boolean;
  recording: { capture: string; second: number } | null;
  range: { start: number; end: number } | null;
}
export const markerLimit = 50;
type Range = NonNullable<VisitMarker['range']>;

export function selectionRange(text: string, start: number, end: number): Range | null {
  const raw = text.slice(start, end);
  if (!raw.trim() || raw.trim().length > 600) return null;
  return { start: start + raw.length - raw.trimStart().length, end: start + raw.trimEnd().length };
}

// Offsets alone are stored in the working copy. A deleted word must never
// survive inside a second private copy or leave a marker on unrelated text.
export function reanchorMarkers(markers: VisitMarker[], before: string, after: string) {
  if (after === before || after.startsWith(before + '\n')) return markers;
  const word = (text: string, offset: number) => /[\p{L}\p{N}]/u.test(text[offset] ?? '');
  const context = (text: string, range: Range) => text.slice(Math.max(0, range.start - 80), range.end + 80);
  return markers.map((m) => {
    if (!m.range) return m;
    const quote = before.slice(m.range.start, m.range.end);
    const start = after.indexOf(quote);
    const end = start + quote.length;
    // A surviving duplicate or a substring of an edited dose could be the
    // wrong passage. A nearby edit (for example a negation) needs review.
    if (
      !quote ||
      start < 0 ||
      after.indexOf(quote, start + 1) !== -1 ||
      before.indexOf(quote) !== m.range.start ||
      before.indexOf(quote, m.range.start + 1) !== -1 ||
      word(before, m.range.start - 1) !== word(after, start - 1) ||
      word(before, m.range.end) !== word(after, end)
    )
      return { ...m, range: null, reviewed: false };
    const range = { start, end };
    return { ...m, range, reviewed: m.reviewed && context(before, m.range) === context(after, range) };
  });
}

// A local navigational index, never a proposed order or an inferred task.
export function transcriptMatches(text: string, query: string) {
  const term = query.trim();
  if (!term) return [];
  const results: Range[] = [];
  const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  for (const match of text.matchAll(pattern)) {
    results.push({ start: match.index, end: match.index + match[0].length });
    if (results.length === 1000) break;
  }
  return results;
}

export function playbackStart(
  marker: VisitMarker,
  audio?: { captureId?: string; durationSeconds: number } | null,
) {
  const point = marker.recording;
  if (!point || !audio || audio.captureId !== point.capture || point.second > audio.durationSeconds + 1)
    return null;
  return Math.max(0, point.second - 5);
}
