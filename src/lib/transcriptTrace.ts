/// <reference lib="es2022.intl" />
// Literal alignment, not a clinical assertion. Never ignore case, signs,
// punctuation or negation when deciding whether words are identical.
const normalize = (s: string) => s.trim().replace(/\s+/gu, ' ');
const tokens = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
function sentences(text: string, max: number) {
  const items: string[] = [];
  if (typeof Intl.Segmenter !== 'function') {
    // Line-level fallback on older browsers. Mark every such scan as partial.
    const lines = text.slice(0, 150000).split(/\r?\n/);
    if (text.length > 150000) lines.pop();
    return {
      items: lines
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, max),
      partial: true,
    };
  }
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
  for (const part of segmenter.segment(text.slice(0, 150000))) {
    const line = part.segment.trim();
    if (!line) continue;
    if (items.length >= max) return { items, partial: true };
    // Never promote a clipped sentence to a match.
    if (text.length > 150000 && part.index + part.segment.length >= 150000) break;
    items.push(line);
  }
  return { items, partial: text.length > 150000 };
}
export function transcriptTrace(current: string, transcript: string, original: string) {
  const claims = sentences(current, 300),
    source = sentences(transcript, 1800),
    draft = sentences(original, 300);
  const originals = new Set(draft.items.map(normalize));
  const literal = new Map<string, number>(),
    index = new Map<string, number[]>();
  const words = source.items.map((s, i) => {
    if (!literal.has(normalize(s))) literal.set(normalize(s), i);
    const values = tokens(s);
    for (const w of values) {
      const hits = index.get(w) ?? [];
      hits.push(i);
      index.set(w, hits);
    }
    return values;
  });
  const lines = claims.items.map((text, i) => {
    const same = literal.get(normalize(text));
    let found = same;
    if (same === undefined) {
      const terms = tokens(text),
        scores = new Map<number, number>();
      for (const term of terms)
        for (const hit of index.get(term) ?? []) scores.set(hit, (scores.get(hit) ?? 0) + 1);
      let best = 0.39;
      for (const [hit, count] of scores) {
        const score = (2 * count) / (terms.size + words[hit]!.size);
        if (count >= 2 && score > best) {
          found = hit;
          best = score;
        }
      }
    }
    return {
      text,
      i,
      original: originals.has(normalize(text)),
      literal: same !== undefined,
      excerpt: found === undefined ? undefined : source.items[found],
      position: found === undefined ? undefined : found + 1,
    };
  });
  return {
    lines,
    unmatched: lines.filter((l) => !l.literal).length,
    partial: claims.partial || source.partial || draft.partial,
  };
}
