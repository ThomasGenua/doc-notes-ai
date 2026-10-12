/**
 * Finding a quoted passage in the source it was quoted from.
 *
 * The grounding check hands back a claim and a quote. Showing the clinician
 * where that quote actually sits — in the transcript, in the chart, in a
 * dictation they added afterwards — is what turns a list of assertions into
 * something they can verify. That means a text location, and a text location
 * has to be derived from the stored source rather than from the model, because
 * the model is the thing being checked.
 *
 * WHY THIS IS NOT src/lib/grounding.ts's normalizeForMatch
 *
 * That function answers "is this quote in the sources at all", and it answers
 * it by flattening both sides: `[^a-z0-9'\s]` becomes a space. That is fine for
 * a yes/no, and unusable here for two reasons.
 *
 * It cannot produce an offset. Every collapse loses the correspondence between
 * the folded string and the original, so a match in the folded text says
 * nothing about where to highlight in the real one.
 *
 * And it erases most of the world's writing. `é` is not in `a-z0-9`, so
 * "céphalée" folds to "c phal e"; every character of "頭痛が三日続いています"
 * becomes a space. Both sides get the same treatment, so a match still
 * succeeds — but the quote is now nearly contentless, which is precisely when
 * a coincidence passes for a citation. This product is built for a bilingual
 * country and the transcription path already accepts a declared encounter
 * language, so that is not a hypothetical.
 *
 * WHAT IS FOLDED, AND WHAT IS NOT
 *
 * Folded: letter case, whitespace runs, and the typographic variants a
 * transcription engine and a model disagree about — curly versus straight
 * quotes, en/em dashes versus hyphens, the ellipsis character.
 *
 * Not folded: accents, scripts, digits, decimal points, units, negations. A
 * quote saying "0.5 mg" must not match "5 mg", "no chest pain" must not match
 * "chest pain", and "left" must not match "right". Those are the differences
 * the grounding check exists to surface, so a matcher that smooths them over
 * would confirm the exact errors it was built to catch.
 *
 * A second, looser pass drops sentence punctuation — but only where it is NOT
 * flanked by alphanumerics on both sides. "clear." loses its full stop; "0.5"
 * and "120/80" and "non-smoker" keep theirs. Which pass matched is reported,
 * because a lenient match is a slightly weaker claim than an exact one.
 *
 * A match here is provenance and nothing more. It establishes that these words
 * appear in that source. Whether the note's use of them is clinically right is
 * a question no string search can answer, and the panel says so.
 */

/** Indices into the ORIGINAL text. `end` is exclusive. */
export interface QuoteRange {
  start: number;
  end: number;
}

/**
 * A folded string plus, for each folded UTF-16 unit, where it came from.
 *
 * `starts[i]` and `ends[i]` are the original bounds of the character that
 * produced folded unit `i`. Two arrays rather than one because a fold is not
 * one-to-one in either direction: a whitespace run collapses several original
 * characters into one space, and a case fold can expand one character into
 * several (İ lowercases to two units). Both directions have to survive.
 */
interface Folded {
  text: string;
  starts: number[];
  ends: number[];
}

/** Quote characters a model and a transcription engine will disagree about. */
const QUOTE_FOLD: Record<string, string> = {
  '‘': "'",
  '’': "'",
  '‚': "'",
  '‛': "'",
  '′': "'",
  '“': '"',
  '”': '"',
  '„': '"',
  '‟': '"',
  '″': '"',
  '«': '"',
  '»': '"',
  // Dashes. A model reflowing prose swaps these freely, and none of them
  // changes what was said.
  '‐': '-',
  '‑': '-',
  '‒': '-',
  '–': '-',
  '—': '-',
  '―': '-',
  '−': '-',
  // The ellipsis, expanded rather than dropped: a quote ending "..." and one
  // ending "…" are the same quote.
  '…': '...',
};

/**
 * Punctuation dropped by the lenient pass, and only when unflanked.
 *
 * `-` and `/` are here deliberately: an em-dash used as a sentence break folds
 * to `-` and should go, while the hyphen in "non-smoker" and the slash in
 * "120/80" are flanked and stay. `.` likewise — "clear." loses it, "0.5" keeps
 * it. Getting that wrong in the other direction would let "0.5 mg" match
 * "05 mg", which is the class of error this whole feature exists to catch.
 */
const LENIENT_DROP = /[.,;:!?"'()[\]{}\-/]/;

/**
 * Whitespace, including the non-breaking kinds a paste or a PDF brings in.
 *
 * `\s` already covers them in JavaScript — NBSP, the en/em quad family, the
 * ideographic space, the byte-order mark — so listing them out would only be a
 * chance to miss one.
 */
const WHITESPACE = /\s/;

function isAlphanumeric(ch: string | undefined): boolean {
  if (!ch) return false;
  // Unicode-aware on purpose: "é" and "頭" are alphanumeric for the purpose of
  // deciding whether a full stop is inside a word or ending a sentence.
  return /[\p{L}\p{N}]/u.test(ch);
}

/**
 * Folds text for matching while keeping a way back to the original offsets.
 *
 * Iterated by code point rather than by UTF-16 unit so an astral character —
 * an emoji in a pasted message, a rarer CJK ideograph — is never split down
 * the middle, which would produce a lone surrogate and a highlight that starts
 * inside a character.
 */
function fold(text: string, lenient: boolean): Folded {
  let out = '';
  const starts: number[] = [];
  const ends: number[] = [];

  // Code points, with their original UTF-16 bounds.
  const points: Array<{ ch: string; start: number; end: number }> = [];
  let index = 0;
  for (const ch of text) {
    points.push({ ch, start: index, end: index + ch.length });
    index += ch.length;
  }

  let pendingSpace = false;
  for (let i = 0; i < points.length; i++) {
    const point = points[i]!;
    const ch = point.ch;

    if (WHITESPACE.test(ch)) {
      // A run of whitespace becomes one space, attributed to the first
      // character of the run so a highlight starting at a line break lands on
      // the break rather than after it.
      if (!pendingSpace && out.length > 0) {
        out += ' ';
        starts.push(point.start);
        ends.push(point.end);
        pendingSpace = true;
      }
      continue;
    }
    pendingSpace = false;

    const mapped = QUOTE_FOLD[ch] ?? ch;

    if (lenient && mapped.length === 1 && LENIENT_DROP.test(mapped)) {
      const prev = points[i - 1]?.ch;
      const next = points[i + 1]?.ch;
      // Inside a word or a number it is load-bearing; between them it is
      // typography.
      if (!(isAlphanumeric(prev) && isAlphanumeric(next))) continue;
    }

    const lowered = mapped.toLowerCase();
    // Indexed per UTF-16 unit, deliberately, because `indexOf` reports UTF-16
    // offsets. Iterating `lowered` with for..of walks CODE POINTS, so an emoji
    // appended two units to `out` while pushing one entry here — and every
    // offset after it in the document was short by one.
    out += lowered;
    for (let unit = 0; unit < lowered.length; unit++) {
      starts.push(point.start);
      ends.push(point.end);
    }
  }

  return { text: out, starts, ends };
}

/**
 * Floors below which a quote is too common to be evidence of anything.
 *
 * `pain` occurs in most consultations, so a navigation target built on it
 * points at a coincidence rather than a citation. src/lib/grounding.ts applies
 * the same two-word, eight-character floor before believing a citation at all.
 *
 * The second pair exists because that floor is a floor on English. Japanese,
 * Chinese, Korean, Thai, Khmer and Lao are all in the transcription model's
 * accepted set, none of them separates words with spaces, and a character in
 * those scripts is closer to a morpheme than to a letter. "左膝の痛み" is five
 * characters and entirely specific; requiring eight would push every finding in
 * those languages into "source unavailable" — which reads as the feature not
 * working rather than as the deliberate refusal it would be.
 */
const MIN_QUOTE_WORDS = 2;
const MIN_QUOTE_CHARS = 8;
const MIN_UNSPACED_CHARS = 5;

/** Whether a quote is specific enough to be worth locating. */
export function isLocatableQuote(quote: string): boolean {
  const trimmed = quote.trim();
  if (!trimmed) return false;

  // Code points, not UTF-16 units: an emoji or a rarer ideograph is one
  // character to a reader and two to `.length`.
  const points = [...trimmed].length;

  if (!/\s/.test(trimmed)) return points >= MIN_UNSPACED_CHARS;

  const words = trimmed.split(/\s+/).filter(Boolean).length;
  return words >= MIN_QUOTE_WORDS && points >= MIN_QUOTE_CHARS;
}

/**
 * Every place a quote appears in a text, as offsets into the original.
 *
 * Overlapping occurrences are reported. "ha ha ha" contains "ha ha" twice, and
 * a matcher that advanced past each hit would report one — then confidently
 * highlight the wrong half of a repeated phrase, which is the exact failure
 * this returns a list to avoid.
 */
export function findOccurrences(
  text: string,
  quote: string,
): { ranges: QuoteRange[]; precision: 'exact' | 'lenient' | null } {
  const trimmed = quote.trim();
  if (!text || !trimmed) return { ranges: [], precision: null };

  for (const lenient of [false, true]) {
    const haystack = fold(text, lenient);
    const needle = fold(trimmed, lenient).text.trim();
    if (!needle) continue;

    const ranges: QuoteRange[] = [];
    let from = 0;
    for (;;) {
      const at = haystack.text.indexOf(needle, from);
      if (at < 0) break;
      const start = haystack.starts[at];
      const end = haystack.ends[at + needle.length - 1];
      if (start !== undefined && end !== undefined) ranges.push({ start, end });
      from = at + 1;
    }

    if (ranges.length > 0) return { ranges, precision: lenient ? 'lenient' : 'exact' };
  }

  return { ranges: [], precision: null };
}

/**
 * A source document a finding can point at.
 *
 * `text` is the stored text, exactly as stored. Offsets are computed against
 * it and mean nothing against a trimmed or re-wrapped copy, so callers must
 * hand over the same string they will render.
 */
export interface ReviewSource {
  id: string;
  kind: 'transcript' | 'chart' | 'supplement' | 'intake';
  /** What to call it on screen. */
  label: string;
  text: string;
  /** When the source was recorded, where that is known. */
  recordedAt?: Date | null;
  /** Who recorded it, where that is known. */
  author?: string | null;
  /** A version or revision marker, where the record carries one. */
  version?: string | null;
}

export type SourceMatchStatus =
  /** One source, one place. The only status that yields a navigation target. */
  | 'located'
  /** Found, but in more than one place or more than one source. */
  | 'ambiguous'
  /** Not in any source. For an unsupported finding this is the expected answer. */
  | 'unmatched'
  /** Too short or absent to look for. */
  | 'no-quote';

export interface SourceMatch {
  status: SourceMatchStatus;
  /** The source the ranges are in. Null unless something was found. */
  sourceId: string | null;
  ranges: QuoteRange[];
  /** Other sources containing the same quote, which is what makes it ambiguous. */
  alsoIn: string[];
  precision: 'exact' | 'lenient' | null;
}

const UNMATCHED: SourceMatch = {
  status: 'unmatched',
  sourceId: null,
  ranges: [],
  alsoIn: [],
  precision: null,
};

/**
 * Which source a quote came from, and where in it.
 *
 * Attribution is derived rather than believed. The model is asked which source
 * it used, and this does not consult that answer: the quote is looked for in
 * each stored document and attributed to the one that actually contains it.
 * The two disagree in exactly the case worth catching — a claim marked as
 * coming from the transcript whose words are only in the chart.
 *
 * Nothing is chosen when the answer is not singular. A quote in two places is
 * reported as ambiguous with every occurrence attached, so the panel can offer
 * "1 of 3" rather than highlight one and imply it is the one.
 */
export function locateQuote(quote: string, sources: readonly ReviewSource[]): SourceMatch {
  if (!isLocatableQuote(quote)) {
    return { status: 'no-quote', sourceId: null, ranges: [], alsoIn: [], precision: null };
  }

  const hits: Array<{ source: ReviewSource; ranges: QuoteRange[]; precision: 'exact' | 'lenient' }> = [];
  for (const source of sources) {
    const found = findOccurrences(source.text, quote);
    if (found.ranges.length > 0 && found.precision) {
      hits.push({ source, ranges: found.ranges, precision: found.precision });
    }
  }

  if (hits.length === 0) return UNMATCHED;

  // An exact match beats a lenient one before anything is called ambiguous:
  // a quote that appears verbatim in the transcript and punctuation-loosely in
  // the chart is not genuinely in two places.
  const exact = hits.filter((h) => h.precision === 'exact');
  const considered = exact.length > 0 ? exact : hits;

  const primary = considered[0]!;
  const ambiguous = considered.length > 1 || primary.ranges.length > 1;

  return {
    status: ambiguous ? 'ambiguous' : 'located',
    sourceId: primary.source.id,
    ranges: primary.ranges,
    alsoIn: considered.slice(1).map((h) => h.source.id),
    precision: primary.precision,
  };
}

/** A located passage, split so the matched span can be marked in the middle. */
export interface Passage {
  before: string;
  match: string;
  after: string;
  /** Whether text was cut off at each end, so the panel can say so. */
  truncatedStart: boolean;
  truncatedEnd: boolean;
}

/** How much of the surrounding source to show on each side, in code units. */
const CONTEXT_RADIUS = 220;

/**
 * The quote with enough of its surroundings to read it in context.
 *
 * A quote on its own is not much better than no quote: "no chest pain" reads
 * differently when the next line is "but she did describe pressure". The
 * window is widened to the nearest sentence or line boundary inside the radius
 * so it starts and ends somewhere a person would start and end reading.
 *
 * The original text is sliced, never a folded copy — what the clinician reads
 * is the record, accents, punctuation and all.
 */
export function passageAround(text: string, range: QuoteRange, radius = CONTEXT_RADIUS): Passage {
  const start = Math.max(0, Math.min(range.start, text.length));
  const end = Math.max(start, Math.min(range.end, text.length));

  const windowStart = boundaryBefore(text, Math.max(0, start - radius), start);
  const windowEnd = boundaryAfter(text, Math.min(text.length, end + radius), end);

  return {
    before: text.slice(windowStart, start),
    match: text.slice(start, end),
    after: text.slice(end, windowEnd),
    truncatedStart: windowStart > 0,
    truncatedEnd: windowEnd < text.length,
  };
}

/**
 * The nearest sentence or line start at or after `from`, before `limit`.
 *
 * Falls back to `from` when there is no boundary in the window, and steps off
 * a low surrogate so a slice never begins inside a character.
 */
function boundaryBefore(text: string, from: number, limit: number): number {
  const slice = text.slice(from, limit);
  // The FIRST boundary in the window, not the last. Snapping to the nearest
  // one behind the quote would hand back the fragment it sits in — "It " — and
  // call that context. The point is to show as much as the radius allows and
  // begin where a reader would begin.
  const first = slice.match(/[\n.!?\u3002\uff01\uff1f]\s*(?=\S)/);
  const at = first?.index !== undefined ? from + first.index + first[0].length : from;
  return safeIndex(text, at);
}

function boundaryAfter(text: string, to: number, floor: number): number {
  const slice = text.slice(floor, to);
  let best = -1;
  for (const m of slice.matchAll(/[\n.!?\u3002\uff01\uff1f]/g)) {
    if (m.index !== undefined) best = m.index + m[0].length;
  }
  return safeIndex(text, best >= 0 ? floor + best : to);
}

/** Nudges an index off the trailing half of a surrogate pair. */
function safeIndex(text: string, at: number): number {
  if (at <= 0 || at >= text.length) return Math.max(0, Math.min(at, text.length));
  const code = text.charCodeAt(at);
  // A low surrogate here means the index landed mid-character.
  return code >= 0xdc00 && code <= 0xdfff ? at - 1 : at;
}
