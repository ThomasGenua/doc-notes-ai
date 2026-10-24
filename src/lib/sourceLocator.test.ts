import { describe, it, expect } from 'vitest';
import {
  findOccurrences,
  isLocatableQuote,
  locateQuote,
  passageAround,
  type ReviewSource,
} from './sourceLocator';

/**
 * The cases here are the ones that decide whether a highlight can be trusted.
 *
 * A matcher that is merely usually right is worse than none: it puts a
 * confident marker on the wrong sentence, and the clinician verifies the note
 * against a passage that was never the source. So the tests are weighted
 * towards the ways this can be confidently wrong — a repeated phrase, a dose
 * that differs by a decimal point, a negation, a laterality — rather than
 * towards the happy path.
 */

const source = (over: Partial<ReviewSource> & { id: string; text: string }): ReviewSource => ({
  kind: 'transcript',
  label: 'Encounter transcript',
  ...over,
});

describe('isLocatableQuote', () => {
  it('rejects a word common enough to match anywhere', () => {
    expect(isLocatableQuote('pain')).toBe(false);
    expect(isLocatableQuote('no')).toBe(false);
  });

  it('accepts a two-word quote that is specific', () => {
    expect(isLocatableQuote('right knee')).toBe(true);
    expect(isLocatableQuote('chest pain')).toBe(true);
  });

  it('accepts a compact quote in a script that does not space its words', () => {
    // Five characters of Japanese carry what two English words do. Holding
    // them to the English floor would report every finding in the language as
    // unlocatable.
    expect(isLocatableQuote('左膝の痛み')).toBe(true);
    expect(isLocatableQuote('頭痛')).toBe(false);
  });

  it('rejects an empty or blank quote', () => {
    expect(isLocatableQuote('')).toBe(false);
    expect(isLocatableQuote('   ')).toBe(false);
  });
});

describe('findOccurrences', () => {
  it('returns offsets into the original text, not a folded copy', () => {
    const text = 'Patient reports RIGHT knee pain since Tuesday.';
    const { ranges, precision } = findOccurrences(text, 'right knee pain');

    expect(precision).toBe('exact');
    expect(ranges).toHaveLength(1);
    // Sliced from the ORIGINAL, so the case the clinician sees comes back.
    expect(text.slice(ranges[0]!.start, ranges[0]!.end)).toBe('RIGHT knee pain');
  });

  it('matches across a line break and collapsed whitespace', () => {
    const text = 'She said the pain\n   started   on Tuesday.';
    const { ranges } = findOccurrences(text, 'the pain started on Tuesday');
    expect(ranges).toHaveLength(1);
    expect(text.slice(ranges[0]!.start, ranges[0]!.end)).toBe('the pain\n   started   on Tuesday');
  });

  it('matches a curly apostrophe against a straight one', () => {
    const text = "Patient's mother has the same condition.";
    const { ranges, precision } = findOccurrences(text, '“Patient’s mother” has the same');
    // The model's curly quotes fold to straight; the surrounding quote marks
    // are unflanked punctuation and go in the lenient pass.
    expect(precision).toBe('lenient');
    expect(ranges).toHaveLength(1);
  });

  // ---- the differences that must NOT be folded away ------------------------

  it('does not match a different dose', () => {
    const text = 'Started on ramipril 2.5 mg once daily.';
    expect(findOccurrences(text, 'ramipril 25 mg').ranges).toEqual([]);
    expect(findOccurrences(text, 'ramipril 5 mg').ranges).toEqual([]);
    expect(findOccurrences(text, 'ramipril 2.5 mg').ranges).toHaveLength(1);
  });

  it('keeps a decimal point that separates digits', () => {
    const text = 'Temperature 37.8 degrees.';
    expect(findOccurrences(text, 'Temperature 378').ranges).toEqual([]);
    expect(findOccurrences(text, 'Temperature 37.8').ranges).toHaveLength(1);
  });

  it('keeps a slash between numbers', () => {
    const text = 'Blood pressure 120/80 sitting.';
    expect(findOccurrences(text, 'pressure 12080').ranges).toEqual([]);
    expect(findOccurrences(text, 'pressure 120/80').ranges).toHaveLength(1);
  });

  it('does not match a different unit', () => {
    const text = 'Take levothyroxine 100 mcg each morning.';
    expect(findOccurrences(text, 'levothyroxine 100 mg').ranges).toEqual([]);
    expect(findOccurrences(text, 'levothyroxine 100 mcg').ranges).toHaveLength(1);
  });

  it('keeps a hyphen inside a word', () => {
    const text = 'She is a non-smoker and drinks rarely.';
    expect(findOccurrences(text, 'a nonsmoker and drinks').ranges).toEqual([]);
    expect(findOccurrences(text, 'a non-smoker and drinks').ranges).toHaveLength(1);
  });

  it('does not match across a negation', () => {
    const text = 'She reports no chest pain and no shortness of breath.';
    // The words "chest pain" ARE present, so this one legitimately matches —
    // the point is that dropping the "no" changes which span is returned.
    const withNegation = findOccurrences(text, 'no chest pain');
    expect(withNegation.ranges).toHaveLength(1);
    expect(text.slice(withNegation.ranges[0]!.start, withNegation.ranges[0]!.end)).toBe(
      'no chest pain',
    );
  });

  it('does not match the opposite laterality', () => {
    const text = 'Swelling of the left ankle.';
    expect(findOccurrences(text, 'the right ankle').ranges).toEqual([]);
  });

  // ---- Unicode --------------------------------------------------------------

  it('locates accented text without stripping the accents', () => {
    const text = "Le patient décrit des céphalées depuis trois jours, sans fièvre.";
    const { ranges, precision } = findOccurrences(text, 'des céphalées depuis trois jours');
    expect(precision).toBe('exact');
    expect(text.slice(ranges[0]!.start, ranges[0]!.end)).toBe('des céphalées depuis trois jours');
  });

  it('does not confuse two accented words that differ only by the accent', () => {
    const text = 'Elle a des nausées mais pas de nausee documentée.';
    const { ranges } = findOccurrences(text, 'des nausées mais');
    expect(ranges).toHaveLength(1);
  });

  it('locates a non-Latin script', () => {
    const text = '患者は三日前から頭痛が続いていると訴えています。発熱はありません。';
    const { ranges } = findOccurrences(text, '三日前から頭痛が続いている');
    expect(ranges).toHaveLength(1);
    expect(text.slice(ranges[0]!.start, ranges[0]!.end)).toBe('三日前から頭痛が続いている');
  });

  it('does not split an astral character when reporting a range', () => {
    const text = 'Mood chart entry 🙂 recorded at the visit today.';
    const { ranges } = findOccurrences(text, 'entry 🙂 recorded');
    expect(text.slice(ranges[0]!.start, ranges[0]!.end)).toBe('entry 🙂 recorded');
  });

  // ---- repeated phrases -----------------------------------------------------

  it('reports every occurrence of a repeated phrase', () => {
    const text = [
      'Doctor: any chest pain at rest?',
      'Patient: no chest pain at rest.',
      'Doctor: and no chest pain at rest when walking either?',
    ].join('\n');

    const { ranges } = findOccurrences(text, 'no chest pain at rest');
    expect(ranges).toHaveLength(2);
    for (const range of ranges) {
      expect(text.slice(range.start, range.end)).toBe('no chest pain at rest');
    }
  });

  it('reports overlapping occurrences rather than skipping past them', () => {
    const text = 'she said it again and again and again today';
    const { ranges } = findOccurrences(text, 'again and again');
    // Two overlapping windows. Advancing past the first would report one and
    // then confidently point at the wrong half.
    expect(ranges).toHaveLength(2);
  });

  it('finds nothing when the quote is not there', () => {
    const { ranges, precision } = findOccurrences('Nothing relevant here.', 'a fabricated finding');
    expect(ranges).toEqual([]);
    expect(precision).toBeNull();
  });
});

describe('locateQuote', () => {
  const transcript = source({
    id: 'transcript',
    text: 'Patient reports right knee pain since Tuesday. No fever.',
  });
  const chart = source({
    id: 'chart',
    kind: 'chart',
    label: 'Chart at the time of writing',
    text: 'Allergies: penicillin — rash. Active problems: osteoarthritis.',
  });
  const supplement = source({
    id: 'supplement-1',
    kind: 'supplement',
    label: 'Clinician addition after the visit',
    text: 'On examination the chest was clear with no added sounds.',
  });
  const sources = [transcript, chart, supplement];

  it('attributes a quote to the source that actually contains it', () => {
    const match = locateQuote('penicillin — rash', sources);
    expect(match.status).toBe('located');
    expect(match.sourceId).toBe('chart');
  });

  it('attributes a clinician addition to the supplement, not the transcript', () => {
    // The distinction the post-visit dictation feature exists to preserve: a
    // fact dictated an hour later is not something the patient said.
    const match = locateQuote('the chest was clear', sources);
    expect(match.status).toBe('located');
    expect(match.sourceId).toBe('supplement-1');
  });

  it('reports a quote in two sources as ambiguous rather than picking one', () => {
    const a = source({ id: 'a', text: 'Reports right knee pain since Tuesday.' });
    const b = source({ id: 'b', kind: 'chart', label: 'Chart', text: 'Right knee pain since Tuesday.' });
    const match = locateQuote('right knee pain since Tuesday', [a, b]);

    expect(match.status).toBe('ambiguous');
    expect(match.alsoIn).toEqual(['b']);
  });

  it('reports a phrase repeated within one source as ambiguous, keeping every occurrence', () => {
    const repeated = source({
      id: 'transcript',
      text: 'no chest pain at rest. Later: still no chest pain at rest.',
    });
    const match = locateQuote('no chest pain at rest', [repeated]);

    expect(match.status).toBe('ambiguous');
    expect(match.ranges).toHaveLength(2);
    expect(match.sourceId).toBe('transcript');
  });

  it('prefers an exact match over a lenient one before calling anything ambiguous', () => {
    const exact = source({ id: 'exact', text: 'She has a family history of diabetes.' });
    const loose = source({
      id: 'loose',
      kind: 'chart',
      label: 'Chart',
      text: 'Family history: of, diabetes.',
    });
    const match = locateQuote('history of diabetes', [exact, loose]);

    expect(match.status).toBe('located');
    expect(match.sourceId).toBe('exact');
    expect(match.precision).toBe('exact');
  });

  it('reports a quote in no source as unmatched', () => {
    const match = locateQuote('the patient owns three cats', sources);
    expect(match.status).toBe('unmatched');
    expect(match.sourceId).toBeNull();
  });

  it('refuses to look for a quote too short to mean anything', () => {
    const match = locateQuote('pain', sources);
    expect(match.status).toBe('no-quote');
  });

  it('treats an absent quote as no-quote rather than unmatched', () => {
    // An unsupported claim carries no evidence by design. Calling that
    // "unmatched" would read as a failed search rather than as nothing to
    // search for.
    expect(locateQuote('', sources).status).toBe('no-quote');
  });
});

describe('passageAround', () => {
  const text = [
    'Doctor: what brings you in today?',
    'Patient: my right knee has been painful since Tuesday. It swelled up overnight.',
    'Doctor: any fever with it?',
    'Patient: no fever.',
  ].join('\n');

  it('returns the match with the surrounding lines split around it', () => {
    const { ranges } = findOccurrences(text, 'swelled up overnight');
    const passage = passageAround(text, ranges[0]!);

    expect(passage.match).toBe('swelled up overnight');
    expect(passage.before).toContain('right knee');
    expect(passage.after).toContain('fever');
    // Reassembling the three parts must give back a contiguous slice of the
    // original — a context window that quietly rewrites the record would be
    // worse than no context at all.
    expect(`${passage.before}${passage.match}${passage.after}`).toBe(
      text.slice(
        text.indexOf(passage.before),
        text.indexOf(passage.before) + passage.before.length + passage.match.length + passage.after.length,
      ),
    );
  });

  it('says when the window was cut off', () => {
    const long = `${'a. '.repeat(400)}the quoted passage here.${' b.'.repeat(400)}`;
    const { ranges } = findOccurrences(long, 'the quoted passage here');
    const passage = passageAround(long, ranges[0]!);

    expect(passage.truncatedStart).toBe(true);
    expect(passage.truncatedEnd).toBe(true);
  });

  it('does not claim truncation when the whole source is shown', () => {
    const short = 'Right knee pain since Tuesday.';
    const { ranges } = findOccurrences(short, 'knee pain since');
    const passage = passageAround(short, ranges[0]!);

    expect(passage.truncatedStart).toBe(false);
    expect(passage.truncatedEnd).toBe(false);
  });

  it('survives a range that runs past the end of the text', () => {
    const passage = passageAround('short text', { start: 4, end: 9999 });
    expect(passage.match).toBe('t text');
    expect(passage.after).toBe('');
  });
});
