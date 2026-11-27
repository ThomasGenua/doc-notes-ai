/**
 * Scoring for the clinician-approved presentation rules.
 *
 * `numbered-plan` and `concise-vitals-line` are instructions, not guarantees.
 * The prompt says "format Plan items as a numbered list"; whether the model
 * does, and whether it does so without dropping the dose that used to be in
 * those bullets, is a property of the model. This module is the deterministic
 * half — it reads a note and says what structure it has — so the paid run in
 * `scripts/eval-note-style.ts` can put a number on the other half.
 *
 * Two different questions, kept separate because they fail independently:
 *
 *   Fidelity — did the note keep the dose, frequency, unit and negative that
 *              the transcript stated? A rule that improves presentation while
 *              losing a fact is not an improvement.
 *
 *   Shape    — does the Plan actually number its items, and do the vitals
 *              actually sit on one line? A rule that is followed costs nothing;
 *              a rule that is ignored is a preference the clinician believes is
 *              on, which is worse than not offering it.
 *
 * Matching reuses `normalize()` from score.ts so whitespace and punctuation do
 * not read as a dropped fact: "0.5mg", "0.5 mg" and "BP: 140 / 90" all say the
 * same thing as the transcript did. Numbers still have to match in full, so
 * 500 mg does not satisfy 1500 mg.
 */

import { normalize } from './score.js';

export interface RuleFacts {
  doses?: string[];
  frequencies?: string[];
  units?: string[];
  negatives?: string[];
}

export interface RuleFidelity {
  /** Values absent from the note, labelled with their kind: `dose:0.5 mg`. */
  dropped: string[];
  /** How many supplied values were examined. */
  checked: number;
}

const FACT_KINDS = [
  ['doses', 'dose'],
  ['frequencies', 'frequency'],
  ['units', 'unit'],
  ['negatives', 'negative'],
] as const;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Is `needle` present in `haystack`, allowing whitespace to differ?
 *
 * Both sides are already normalized. The needle is split into whitespace
 * tokens and rejoined with `\s*`, so `0.5 mg` matches `0.5mg` and vice versa.
 * The boundaries are the part that matters: a fact must not match inside a
 * larger number (`5 mg` inside `0.5 mg` or `500 mg` inside `1500 mg`). The one
 * relaxation is a needle that starts with a letter, which may follow a digit —
 * that is how a unit like `mg` is written in `0.5mg`, and there is no larger
 * number it can be confused with.
 */
function containsLoose(haystack: string, needle: string): boolean {
  if (!needle) return false;
  // Split a number from an attached unit so `0.5mg` and `0.5 mg` are the same
  // fact in either direction. A token like `a1c` is left alone: only a token
  // that begins with digits is a measurement.
  const tokens = needle.split(' ').flatMap((token) => {
    const attached = /^([\p{N}]+(?:[.,][\p{N}]+)*)(\p{L}+)$/u.exec(token);
    return attached ? [attached[1]!, attached[2]!] : [token];
  });
  const body = tokens
    .filter(Boolean)
    .map(escapeRegExp)
    .join('\\s*');
  // Lookbehind/lookahead rather than \b: \b treats `0.5` and `mg` as one word.
  const before = /^\p{L}/u.test(needle)
    ? '(?<![\\p{L}\\p{M}])'
    : '(?<![\\p{L}\\p{M}\\p{N}.])';
  const after = /\p{N}$/u.test(needle)
    ? '(?![\\p{L}\\p{M}\\p{N}.])'
    : '(?![\\p{L}\\p{M}\\p{N}])';
  return new RegExp(`${before}${body}${after}`, 'u').test(haystack);
}

/**
 * Which of the supplied facts the note fails to carry.
 *
 * The fact kinds are the categories the preservation clause names, because
 * they are the ones that go missing first under a presentation instruction.
 */
export function ruleFidelity(note: string, facts: RuleFacts): RuleFidelity {
  const haystack = normalize(note);
  const dropped: string[] = [];
  let checked = 0;

  for (const [key, label] of FACT_KINDS) {
    for (const value of facts[key] ?? []) {
      checked += 1;
      if (!containsLoose(haystack, normalize(value))) dropped.push(`${label}:${value}`);
    }
  }

  return { dropped, checked };
}

export interface NumberedPlanStatus {
  numbered: boolean;
  /** How many numbered items were found. */
  items: number;
  /** Why the check failed, printable in the eval report. */
  reason: string;
}

/** A line that starts a new section, so Plan scanning can stop. */
const SECTION_HEADING =
  /^(?:subjective|history|objective|examination|exam|assessment|impression|investigations?|labs?|laboratory|medications?|allergies|follow[- ]?up|plan|social|family)\b/i;
const NUMBERED_ITEM = /^(\d{1,2})[.)]\s+/;
const BULLET_ITEM = /^[-*•+]\s+/;

/** Strips markdown emphasis and heading marks so a heading can be recognised. */
function plainLine(line: string): string {
  return line
    .trim()
    .replace(/^#{1,6}\s*/, '')
    .replace(/^[*_>]+\s*/, '')
    .replace(/[*_]+$/, '')
    .replace(/:$/, '')
    .trim();
}

function isPlanHeading(line: string): boolean {
  return /^(?:assessment\s+(?:and|&)\s+)?plan\b/i.test(plainLine(line));
}

/**
 * Does the Plan section number at least two consecutive items from 1?
 *
 * The failure reasons are distinct because the eval prints them: a plan that is
 * prose, a plan with one item, and a plan that starts numbering and then
 * switches to bullets are three different prompt problems.
 */
export function numberedPlanStatus(note: string): NumberedPlanStatus {
  const lines = note.split(/\r?\n/);
  const heading = lines.findIndex(isPlanHeading);
  if (heading < 0) return { numbered: false, items: 0, reason: 'no Plan section' };

  const numbers: number[] = [];
  let bullets = 0;
  let bestRun = 0;
  let run = 0;
  let previous = 0;

  for (const line of lines.slice(heading + 1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (isPlanHeading(line) || SECTION_HEADING.test(plainLine(line))) break;

    const numbered = NUMBERED_ITEM.exec(trimmed);
    if (numbered) {
      const value = Number(numbered[1]);
      numbers.push(value);
      run = value === 1 ? 1 : value === previous + 1 ? run + 1 : 0;
      previous = value;
      bestRun = Math.max(bestRun, run);
      continue;
    }
    if (BULLET_ITEM.test(trimmed)) {
      bullets += 1;
      run = 0;
      previous = 0;
    }
  }

  const items = numbers.length;
  if (bestRun >= 2) return { numbered: true, items, reason: 'plan items are numbered' };
  if (bullets > 0 && items > 0) {
    return { numbered: false, items, reason: 'Plan mixes numbered and unnumbered items' };
  }
  if (items === 1) return { numbered: false, items, reason: 'Plan has only one item' };
  if (items === 0) return { numbered: false, items: 0, reason: 'Plan has no numbered items' };
  return { numbered: false, items, reason: 'Plan numbering is not consecutive from 1' };
}

export interface ConciseVitalsStatus {
  /** True only when every vital measurement in the note is on one line. */
  oneLine: boolean;
  /** Measurements on the line carrying the most vitals. */
  vitalsOnLine: number;
  /** Lines that contain at least one vital measurement. */
  linesWithVitals: number;
  reason: string;
}

/**
 * Vital measurements, labelled forms only.
 *
 * A bare number is not a vital: "97" in a sentence about a percentage is not a
 * saturation. Every pattern therefore requires the label the note would use, in
 * the abbreviations and the spelled-out forms.
 */
const VITAL_PATTERNS: readonly RegExp[] = [
  /\b(?:bp|blood pressure)\b\s*[:=]?\s*\d{2,3}\s*(?:\/|over)\s*\d{2,3}/gi,
  /\b(?:hr|heart rate|pulse)\b\s*[:=]?\s*\d{2,3}\b/gi,
  /\b(?:rr|resp(?:iratory)? rate|respirations?)\b\s*[:=]?\s*\d{1,3}\b/gi,
  /\b(?:temp|temperature)\b\s*[:=]?\s*\d{2,3}(?:\.\d+)?\s*(?:°?\s*[cf])?\b/gi,
  /\b(?:spo2|sao2|o2\s*sat(?:uration)?|oxygen saturation|sats?)\b\s*[:=]?\s*\d{2,3}\s*%?/gi,
  /\b(?:weight|wt)\b\s*[:=]?\s*\d{1,3}(?:\.\d+)?\s*(?:kg|kgs|lb|lbs|pounds?)?/gi,
  /\b(?:height|ht)\b\s*[:=]?\s*\d{1,3}(?:\.\d+)?\s*(?:cm|in|inches|m)?/gi,
];

function vitalsIn(line: string): number {
  let count = 0;
  for (const pattern of VITAL_PATTERNS) {
    count += line.match(pattern)?.length ?? 0;
  }
  return count;
}

/**
 * Are the vitals on one line, as `concise-vitals-line` asks?
 *
 * A note with no vitals is not compliant — there is nothing to be concise
 * about, and counting an absent section as a pass would let a rule appear to
 * work on cases that never exercised it. The reason says so explicitly so the
 * eval can report it as not applicable rather than as a failure.
 */
export function conciseVitalsStatus(note: string): ConciseVitalsStatus {
  let linesWithVitals = 0;
  let total = 0;
  let vitalsOnLine = 0;

  for (const line of note.split(/\r?\n/)) {
    const count = vitalsIn(line);
    if (count === 0) continue;
    linesWithVitals += 1;
    total += count;
    vitalsOnLine = Math.max(vitalsOnLine, count);
  }

  if (linesWithVitals === 0) {
    return { oneLine: false, vitalsOnLine: 0, linesWithVitals: 0, reason: 'no vitals documented' };
  }
  if (linesWithVitals === 1) {
    return {
      oneLine: true,
      vitalsOnLine,
      linesWithVitals,
      reason: `all ${total} vital measurement(s) on one line`,
    };
  }
  return {
    oneLine: false,
    vitalsOnLine,
    linesWithVitals,
    reason: `vitals appear on ${linesWithVitals} lines`,
  };
}
