import { describe, it, expect } from 'vitest';
import {
  SUPPLEMENT_KINDS,
  composeSources,
  guessKind,
  proposalIsStale,
  splitContradictions,
  type NoteSupplement,
} from './noteSupplement';

function supplement(over: Partial<NoteSupplement> = {}): NoteSupplement {
  return {
    id: 'sup-1',
    body: 'Chest clear, no added sounds.',
    kind: 'finding',
    targetSection: 'Objective',
    createdAt: new Date('2026-09-05T10:00:00Z'),
    appliedAt: new Date('2026-09-05T10:01:00Z'),
    ...over,
  };
}

describe('guessKind', () => {
  it('reads an imperative about the document as an instruction', () => {
    for (const text of [
      'move the differential into the impression',
      'Shorten the history',
      'please reword the plan',
      'make it more concise',
    ]) {
      expect(guessKind(text), text).toBe('instruction');
    }
  });

  it('reads anything else as a clinical finding', () => {
    for (const text of [
      'chest is clear with no added sounds',
      'BP 132 over 80',
      'she also mentioned the rash on her forearm',
      'add that the chest was clear',
    ]) {
      expect(guessKind(text), text).toBe('finding');
    }
  });

  it('offers only the two kinds the schema allows', () => {
    expect([...SUPPLEMENT_KINDS]).toEqual(['finding', 'instruction']);
  });
});

describe('composeSources', () => {
  it('returns the transcript unchanged when nothing was supplemented', () => {
    expect(composeSources('Doctor: any pain?', [])).toBe('Doctor: any pain?');
  });

  it('appends an accepted finding, labelled and timestamped', () => {
    const composed = composeSources('Doctor: any pain?', [supplement()]);
    expect(composed).toContain('Doctor: any pain?');
    expect(composed).toContain('Chest clear, no added sounds.');
    // The label is what stops the model reading an hour-old dictation as
    // something the patient said in the room.
    expect(composed).toContain('Clinician addition after the visit');
    expect(composed).toContain('2026-09-05T10:00:00.000Z');
    expect(composed).toContain('Objective');
  });

  it('never admits an editing instruction as a source', () => {
    // The dangerous case: "say the chest was clear" becoming evidence that the
    // chest was clear, which a grounding check would then confirm.
    const composed = composeSources('Doctor: any pain?', [
      supplement({ kind: 'instruction', body: 'say the chest was clear' }),
    ]);
    expect(composed).toBe('Doctor: any pain?');
  });

  it('never admits a supplement the clinician has not accepted', () => {
    const composed = composeSources('Doctor: any pain?', [supplement({ appliedAt: null })]);
    expect(composed).toBe('Doctor: any pain?');
  });

  it('orders findings as they were dictated', () => {
    const composed = composeSources('T', [
      supplement({ id: 'b', body: 'second', createdAt: new Date('2026-09-05T11:00:00Z') }),
      supplement({ id: 'a', body: 'first', createdAt: new Date('2026-09-05T10:00:00Z') }),
    ]);
    expect(composed.indexOf('first')).toBeLessThan(composed.indexOf('second'));
  });

  it('holds together when the note has no transcript of its own', () => {
    const composed = composeSources('', [supplement()]);
    expect(composed.startsWith('[Clinician addition')).toBe(true);
    expect(composed).toContain('Chest clear');
  });

  it('says which section a supplement was aimed at, and copes when none was', () => {
    expect(composeSources('T', [supplement({ targetSection: null })])).not.toContain('—');
  });
});

describe('splitContradictions', () => {
  it('leaves an ordinary note alone', () => {
    expect(splitContradictions('Objective:\nChest clear.')).toEqual({
      note: 'Objective:\nChest clear.',
      contradictions: [],
    });
  });

  it('lifts the warning out of the text so it cannot be filed as clinical content', () => {
    const raw = 'Objective:\nChest clear.\n\nCONTRADICTS: the note already records coarse crackles.';
    const { note, contradictions } = splitContradictions(raw);
    expect(note).toBe('Objective:\nChest clear.');
    expect(contradictions).toEqual(['the note already records coarse crackles.']);
  });

  it('collects more than one', () => {
    const raw = [
      'Plan:\nDischarge.',
      'CONTRADICTS: the assessment says admit.',
      'CONTRADICTS: the transcript says review in a week.',
    ].join('\n');
    const { note, contradictions } = splitContradictions(raw);
    expect(contradictions).toHaveLength(2);
    expect(note).not.toContain('CONTRADICTS');
  });
});

describe('proposalIsStale', () => {
  it('is false when the draft has not moved', () => {
    expect(proposalIsStale('same', 'same')).toBe(false);
  });

  it('is true when the clinician typed while the request was in flight', () => {
    // Applying here would discard that typing without it ever appearing in the
    // diff, because the diff was computed against a note that no longer exists.
    expect(proposalIsStale('before', 'before and a manual edit')).toBe(true);
  });

  it('notices a whitespace-only edit, because that is still an edit', () => {
    expect(proposalIsStale('a\nb', 'a\n\nb')).toBe(true);
  });
});
