import { describe, expect, it } from 'vitest';
import { EMR_EXPORT_PROFILES, profileById } from './emrExportProfiles';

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
});
