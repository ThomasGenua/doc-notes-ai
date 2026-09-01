import { describe, expect, it } from 'vitest';
import { buildAfterVisitSummaryText } from './pdfGenerator';
import type { PatientNote } from '@/types/medical';

/**
 * The after-visit summary is the one document from a visit that the patient
 * carries out of the building, so the date on it is the date they will act on.
 * This file had no tests at all; these cover the part that is a correctness
 * question rather than a layout one.
 */
function note(overrides: Partial<PatientNote> = {}): PatientNote {
  return {
    id: 'note-1',
    patientId: 'pat-1',
    patientName: 'Margaret Adeyemi',
    chiefComplaint: 'Cough',
    notes: 'Reviewed symptoms.',
    createdAt: new Date('2026-03-04T14:00:00Z'),
    updatedAt: new Date('2026-03-04T14:00:00Z'),
    ...overrides,
  } as PatientNote;
}

describe('after-visit summary text', () => {
  it('gives the follow-up date the patient was actually booked for', () => {
    // follow_up_date is a `date` column and arrives as 'YYYY-MM-DD', which
    // parses to UTC midnight — the previous evening in every Canadian
    // timezone. Rendering it in local or clinic time prints March 9 for a
    // March 10 appointment, which is a missed appointment.
    const text = buildAfterVisitSummaryText(note({ followUpDate: new Date('2026-03-10') }));
    expect(text).toContain('March 10, 2026');
    expect(text).not.toContain('March 9, 2026');
  });

  it('spells the month rather than leaving the reader to guess a convention', () => {
    const text = buildAfterVisitSummaryText(note({ followUpDate: new Date('2026-03-04') }));
    // 03/04/2026 reads as two different days a month apart depending on which
    // convention the reader assumes, and Canada uses more than one.
    expect(text).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
  });

  it('says so plainly when no follow-up was booked', () => {
    expect(buildAfterVisitSummaryText(note())).toContain('As directed by your care team');
  });
});
