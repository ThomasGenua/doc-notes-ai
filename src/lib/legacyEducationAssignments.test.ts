import { describe, it, expect } from 'vitest';
import { parseLegacyEducationAssignments } from './legacyEducationAssignments';

/**
 * A one-way move of records that pair a patient with a diagnosis. Dropping one
 * loses a record the clinician can still see in the browser; admitting a
 * malformed one puts a diagnosis on a chart, so the parser is strict about the
 * content and forgiving about everything else.
 */
const valid = {
  id: 'a-1',
  patientName: 'Margaret Okonkwo',
  handoutTitle: 'Living with Type 2 Diabetes',
  language: 'English',
  diagnosis: 'E11.9',
  assignedAt: '2026-05-04T09:00:00.000Z',
};

describe('parseLegacyEducationAssignments', () => {
  it('carries a well-formed row across', () => {
    const [row] = parseLegacyEducationAssignments([valid]);
    expect(row.patientName).toBe('Margaret Okonkwo');
    expect(row.handoutTitle).toBe('Living with Type 2 Diabetes');
    expect(row.diagnosis).toBe('E11.9');
    expect(row.assignedAt).toBe('2026-05-04T09:00:00.000Z');
    expect(row.acknowledgedAt).toBeUndefined();
  });

  it('never produces a patient id from the stored name', () => {
    const [row] = parseLegacyEducationAssignments([valid]);
    expect(row).not.toHaveProperty('patientId');
  });

  it('drops a row with no handout, since the handout is the content', () => {
    expect(parseLegacyEducationAssignments([{ ...valid, handoutTitle: '  ' }])).toEqual([]);
    expect(parseLegacyEducationAssignments([{ ...valid, handoutTitle: undefined }])).toEqual([]);
  });

  it('keeps a row whose name was never filled in', () => {
    // The one most in need of a human deciding who it belongs to.
    const [row] = parseLegacyEducationAssignments([{ ...valid, patientName: '' }]);
    expect(row.patientName).toBe('');
    expect(row.handoutTitle).toBe('Living with Type 2 Diabetes');
  });

  it('carries an acknowledgement through when there is one', () => {
    const [row] = parseLegacyEducationAssignments([
      { ...valid, acknowledgedAt: '2026-05-06T12:00:00.000Z' },
    ]);
    expect(row.acknowledgedAt).toBe('2026-05-06T12:00:00.000Z');
  });

  it('drops an unparseable acknowledgement rather than inventing one', () => {
    // Claiming a patient acknowledged a handout is a stronger statement than
    // saying nothing, so a date that cannot be read becomes no date.
    const [row] = parseLegacyEducationAssignments([{ ...valid, acknowledgedAt: 'sometime' }]);
    expect(row.acknowledgedAt).toBeUndefined();
  });

  it('falls back to now for an unparseable assigned date', () => {
    const [row] = parseLegacyEducationAssignments([{ ...valid, assignedAt: 'last spring' }]);
    expect(Number.isNaN(new Date(row.assignedAt).getTime())).toBe(false);
  });

  it('defaults a missing language rather than dropping the row', () => {
    expect(parseLegacyEducationAssignments([{ ...valid, language: undefined }])[0].language).toBe('English');
  });

  it('keeps the good rows when one is malformed', () => {
    const out = parseLegacyEducationAssignments([valid, null, 'nonsense', { ...valid, id: 'a-2' }]);
    expect(out.map((r) => r.id)).toEqual(['a-1', 'a-2']);
  });

  it('survives the shapes storage holds when something has gone wrong', () => {
    expect(parseLegacyEducationAssignments(null)).toEqual([]);
    expect(parseLegacyEducationAssignments({})).toEqual([]);
    expect(parseLegacyEducationAssignments('[]')).toEqual([]);
  });
});
