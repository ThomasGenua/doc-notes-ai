import { describe, expect, it } from 'vitest';
import { claimPrefill, daysUntilStale, splitOntarioCard, unbilledCutoff, unbilledSignedNotes } from './ohipFromNote';

const note = (over: Partial<Parameters<typeof claimPrefill>[0]> = {}) => ({
  id: 'n1', patient_id: 'p1', appointment_id: null, signed_at: '2026-11-02T20:00:00Z', created_at: '2026-11-02T15:00:00Z', ...over,
});

describe('signed notes not yet billed to OHIP', () => {
  it('lists signed notes with no claim, oldest first', () => {
    const notes = [note({ id: 'b', created_at: '2026-11-05T15:00:00Z' }), note({ id: 'a' }), note({ id: 'c' })];
    expect(unbilledSignedNotes(notes, [{ note_id: 'c' }, { note_id: null }]).map((n) => n.id)).toEqual(['a', 'b']);
  });

  it('leaves out unsigned notes and notes with no patient', () => {
    expect(unbilledSignedNotes([note({ signed_at: null }), note({ id: 'x', patient_id: null })], [])).toEqual([]);
  });

  it('looks back six months, the OHIP submission limit', () => {
    expect(unbilledCutoff(new Date('2026-11-09T00:00:00Z'))).toBe('2026-05-10T00:00:00.000Z');
    expect(daysUntilStale('2026-11-09', '2026-11-09')).toBe(183);
    expect(daysUntilStale('2026-05-10', '2026-11-09')).toBe(0);
  });
});

describe('claim pre-fill from a signed note', () => {
  const patient = { id: 'p1', date_of_birth: '1980-04-01', health_card_number: '9876543217AB', health_card_province: 'ON' };

  it('splits an Ontario card into health number and version code', () => {
    expect(splitOntarioCard('9876543217AB', 'ON')).toEqual({ healthNumber: '9876543217', versionCode: 'AB' });
    expect(splitOntarioCard('9876543217', 'ON')).toEqual({ healthNumber: '9876543217', versionCode: '' });
  });

  it('does not put another province’s card on an OHIP claim', () => {
    expect(splitOntarioCard('9123456789', 'BC')).toEqual({ healthNumber: '', versionCode: '' });
  });

  it('uses the visit date in Ontario time, not UTC', () => {
    // 9 pm in Toronto on Nov 2 is already Nov 3 in UTC.
    expect(claimPrefill(note(), patient, '2026-11-03T02:00:00Z').serviceDate).toBe('2026-11-02');
  });

  it('falls back to the day the note was started when it has no visit', () => {
    expect(claimPrefill(note(), patient).serviceDate).toBe('2026-11-02');
  });

  it('pre-fills only chart facts, never a fee or diagnostic code', () => {
    expect(claimPrefill(note(), patient)).toEqual({
      noteId: 'n1', patientId: 'p1', healthNumber: '9876543217', versionCode: 'AB', patientDob: '1980-04-01', serviceDate: '2026-11-02',
    });
  });
});
