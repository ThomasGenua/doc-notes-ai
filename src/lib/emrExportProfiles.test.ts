import { describe, expect, it } from 'vitest';
import { EMR_EXPORT_PROFILES, formatChartLetterForEmr, profileById } from './emrExportProfiles';
import type { NoteAddendum } from './addenda';

const NOTE = {
  patientName: 'Jane Doe',
  chiefComplaint: 'Follow-up, diabetes',
  noteText: 'Subjective\nDoing well.\n\nPlan\nContinue metformin.',
  encounterDate: '2026-09-04',
};

describe('EMR export profiles', () => {
  it('every profile formats the whole note with its header fields', () => {
    for (const profile of EMR_EXPORT_PROFILES) {
      const output = profile.format(NOTE);
      expect(output, profile.id).toContain('Jane Doe');
      expect(output, profile.id).toContain('2026-09-04');
      expect(output, profile.id).toContain('Continue metformin.');
      // The provenance line: an EMR reader must be able to see this note was
      // scribed and clinician-approved.
      expect(output, profile.id).toContain('reviewed and approved');
    }
  });

  it('every profile ships filing instructions that end at the ledger', () => {
    for (const profile of EMR_EXPORT_PROFILES) {
      expect(profile.instructions.length, profile.id).toBeGreaterThanOrEqual(3);
      expect(profile.instructions.at(-1), profile.id).toMatch(/confirm/i);
    }
  });

  it('names files without characters a clinic filesystem will fight', () => {
    for (const profile of EMR_EXPORT_PROFILES) {
      const name = profile.fileName({ ...NOTE, patientName: 'Ann-Marie O\'Brien / MRN 7' });
      expect(name, profile.id).toMatch(/^[A-Za-z0-9._-]+\.txt$/);
    }
  });

  it('falls back to the generic profile for unknown ids', () => {
    expect(profileById('epic-hyperspace').id).toBe('generic');
    expect(profileById(null).id).toBe('generic');
    expect(profileById('oscar').id).toBe('oscar');
  });

  describe('addenda', () => {
    const addenda: NoteAddendum[] = [
      { id: 'a2', body: 'Patient called back; no change.', reason: 'Phone follow-up', createdAt: new Date('2026-09-07T15:00:00Z') },
      { id: 'a1', body: 'Dose corrected to metformin 500 mg.', reason: 'Transcription error', createdAt: new Date('2026-09-05T15:00:00Z') },
    ];

    it('every profile puts the corrections after the signed text, dated, with their reasons', () => {
      for (const profile of EMR_EXPORT_PROFILES) {
        const output = profile.format({ ...NOTE, addenda });
        expect(output, profile.id).toContain('Continue metformin.');
        expect(output, profile.id).toContain('Dose corrected to metformin 500 mg.');
        expect(output, profile.id).toContain('Reason for correction: Transcription error');
        expect(output, profile.id).toContain('Reason for correction: Phone follow-up');
        expect(output, profile.id).toContain('September 5, 2026');
        expect(output, profile.id).toContain('signed and then corrected 2 times');
        // After the signed text, oldest first, and before the provenance footer.
        expect(output.indexOf('Continue metformin.'), profile.id).toBeLessThan(output.indexOf('Dose corrected'));
        expect(output.indexOf('Dose corrected'), profile.id).toBeLessThan(output.indexOf('Patient called back'));
        expect(output.indexOf('Patient called back'), profile.id).toBeLessThan(output.indexOf('reviewed and approved'));
      }
    });

    it('adds nothing for a note that was never corrected', () => {
      for (const profile of EMR_EXPORT_PROFILES) {
        expect(profile.format(NOTE), profile.id).not.toMatch(/addend/i);
        expect(profile.format({ ...NOTE, addenda: [] }), profile.id).toBe(profile.format(NOTE));
      }
    });
  });
});

describe('letter paste for an EMR', () => {
  it('keeps the letter text and says copying did not transmit it', () => {
    const text = formatChartLetterForEmr(profileById('oscar'), {
      patientName: 'Synthetic Patient', title: 'Referral', text: 'Exact letter body.', date: '2026-03-02',
    });
    expect(text).toContain('OSCAR Pro');
    expect(text).toContain('Exact letter body.');
    expect(text).toContain('did not transmit');
    expect(text).not.toContain('reviewed and approved');
  });
});
