import { describe, it, expect } from 'vitest';
import { extractSoapNote, normalizeTurns, turnsToPrompt, formatDuration } from './scribe';

it('keeps named caregivers separate and persists their attribution through prompts', () => {
  const turns = normalizeTurns([{ speaker: 'other', text: 'First', participant: 'Mother' }, { speaker: 'other', text: 'Second', participant: 'Father' }]);
  expect(turns).toHaveLength(2);
  expect(turnsToPrompt(turns)).toBe('Other (Mother): First\nOther (Father): Second');
  expect(normalizeTurns([{ speaker: 'patient', text: 'Third', participant: 'Name\ninjection' }])[0].participant).toBe('Name injection');
});

describe('extractSoapNote', () => {
  // Three backends serve these calls and none of them agree on the key. This
  // is why regeneration silently failed on two of the three before the shape
  // handling was centralised.
  it.each([
    ['voice-to-note edge function', { soapNote: 'A' }, 'A'],
    ['regenerate edge function', { soap: 'B' }, 'B'],
    ['standalone API server', { content: 'C' }, 'C'],
    ['json-mode parse fallback', { raw: 'D' }, 'D'],
  ])('reads the note from the %s shape', (_label, payload, expected) => {
    expect(extractSoapNote(payload)).toBe(expected);
  });

  it('prefers the most specific key when several are present', () => {
    expect(extractSoapNote({ soapNote: 'first', soap: 'second' })).toBe('first');
  });

  it('trims, and treats whitespace-only as absent', () => {
    expect(extractSoapNote({ soapNote: ' padded ' })).toBe('padded');
    expect(extractSoapNote({ soapNote: '   ' })).toBe('');
  });

  it('returns empty for anything unrecognised', () => {
    expect(extractSoapNote(null)).toBe('');
    expect(extractSoapNote(undefined)).toBe('');
    expect(extractSoapNote('a string')).toBe('');
    expect(extractSoapNote({ other: 'x' })).toBe('');
  });
});

describe('normalizeTurns', () => {
  it('accepts both the wrapped and bare array forms', () => {
    expect(normalizeTurns({ turns: [{ speaker: 'clinician', text: 'Hello' }] }))
      .toEqual([{ speaker: 'clinician', text: 'Hello' }]);
    expect(normalizeTurns([{ speaker: 'patient', text: 'Hi' }]))
      .toEqual([{ speaker: 'patient', text: 'Hi' }]);
  });

  it('downgrades an unknown speaker rather than dropping the text', () => {
    // The standalone server returns the model's JSON verbatim, so the label
    // cannot be trusted to be one of the three. Text with a vague label still
    // helps a clinician review the encounter.
    expect(normalizeTurns([{ speaker: 'nurse', text: 'x' }]))
      .toEqual([{ speaker: 'other', text: 'x' }]);
    expect(normalizeTurns([{ text: 'no label' }]))
      .toEqual([{ speaker: 'other', text: 'no label' }]);
  });

  it('merges consecutive turns by the same speaker', () => {
    expect(normalizeTurns([
      { speaker: 'clinician', text: 'One.' },
      { speaker: 'clinician', text: 'Two.' },
      { speaker: 'patient', text: 'Three.' },
    ])).toEqual([
      { speaker: 'clinician', text: 'One. Two.' },
      { speaker: 'patient', text: 'Three.' },
    ]);
  });

  it('does not mutate its input while merging', () => {
    const source = [
      { speaker: 'clinician', text: 'A' },
      { speaker: 'clinician', text: 'B' },
    ];
    normalizeTurns(source);
    expect(source[0].text).toBe('A');
  });

  it('discards junk without throwing', () => {
    expect(normalizeTurns(null)).toEqual([]);
    expect(normalizeTurns({})).toEqual([]);
    expect(normalizeTurns('nope')).toEqual([]);
    expect(normalizeTurns({ turns: 'not-an-array' })).toEqual([]);
    expect(normalizeTurns([null, 42, { speaker: 'patient', text: '  ' }, 'x'])).toEqual([]);
  });
});

describe('turnsToPrompt', () => {
  it('labels each turn so the model knows who spoke', () => {
    expect(turnsToPrompt([
      { speaker: 'clinician', text: 'Q?' },
      { speaker: 'patient', text: 'A.' },
    ])).toBe('Clinician: Q?\nPatient: A.');
  });

  it('renders nothing for no turns', () => {
    expect(turnsToPrompt([])).toBe('');
  });
});

describe('formatDuration', () => {
  it.each([
    [0, '0:00'],
    [9, '0:09'],
    [61, '1:01'],
    [600, '10:00'],
    [-5, '0:00'],
    [59.6, '1:00'],
  ])('renders %s seconds as %s', (input, expected) => {
    expect(formatDuration(input)).toBe(expected);
  });
});
