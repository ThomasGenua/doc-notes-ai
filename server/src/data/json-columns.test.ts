import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { encodeJson } from './column-types.js';

/**
 * jsonb columns are bound as JSON text; array columns are not.
 *
 * The two need OPPOSITE encodings for the same JavaScript value, which is why
 * guessing from the value cannot work. node-pg renders a JS array as a Postgres
 * array literal — `{"a","b"}` — which is exactly right for
 * `patients.allergies text[]` and is not JSON at all. Bound to jsonb, Postgres
 * tried to parse that literal as JSON and rejected it.
 *
 * The consequence was that attaching a drafted note never worked: the scribe
 * writes `patient_notes.sections` as a jsonb array, so every attach 400'd once
 * a template had split the note into sections. The screen said "Could not
 * attach" — it was not silent — but the note could not be filed.
 */

const MAP = new Map([
  ['patient_notes', new Set(['sections', 'transcript_turns'])],
]);

describe('binding values for json columns', () => {
  test('an array bound to jsonb becomes JSON text', () => {
    const out = encodeJson('patient_notes', { sections: [{ heading: 'Subjective' }] }, MAP);
    assert.equal(typeof out.sections, 'string');
    assert.deepEqual(JSON.parse(out.sections as string), [{ heading: 'Subjective' }]);
  });

  test('an object bound to jsonb becomes JSON text', () => {
    // Objects happened to work before, because node-pg stringifies them. Doing
    // it here as well keeps one rule rather than two.
    const out = encodeJson('patient_notes', { transcript_turns: { a: 1 } }, MAP);
    assert.equal(out.transcript_turns, '{"a":1}');
  });

  test('a column that is not json is left exactly as it was', () => {
    // The regression that would break every text[] write in the tree.
    const allergies = ['Penicillin', 'Sulfa'];
    const out = encodeJson('patient_notes', { allergies }, MAP);
    assert.equal(out.allergies, allergies, 'must be the same array, not a JSON string');
  });

  test('a table with no json columns passes through untouched', () => {
    const row = { first_name: 'A', allergies: ['x'] };
    assert.equal(encodeJson('patients', row, MAP), row);
  });

  test('null and undefined are not encoded into the strings "null"/"undefined"', () => {
    const out = encodeJson('patient_notes', { sections: null, transcript_turns: undefined }, MAP);
    assert.equal(out.sections, null);
    assert.equal(out.transcript_turns, undefined);
  });

  test('a string is left alone, so JSON text is not double-encoded', () => {
    const out = encodeJson('patient_notes', { sections: '[{"heading":"S"}]' }, MAP);
    assert.equal(out.sections, '[{"heading":"S"}]');
  });
});
