import { describe, expect, it } from 'vitest';
import type { Patient } from '@/types/medical';
import { buildPatientWrite, EMPTY_PATIENT_FORM, formFromPatient } from './patientForm';

const chart = (over: Partial<Patient> = {}): Patient => ({
  id: 'p1', firstName: 'Ada', lastName: 'Okoye', dateOfBirth: new Date(1962, 3, 11), allergies: ['Penicillin'],
  medicalHistory: ['Asthma'], currentMedications: ['Salbutamol'], createdAt: new Date(), updatedAt: new Date(),
  photoUrl: 'doc/photo.jpg', retentionUntil: new Date(2033, 11, 31), ...over,
});

describe('opening a chart in the form', () => {
  it('fills the dates with the stored day, not the day before', () => {
    const form = formFromPatient(chart());
    expect(form.dateOfBirth).toBe('1962-04-11');
    expect(form.retentionUntil).toBe('2033-12-31');
  });

  it('brings the photo into the form', () => {
    expect(formFromPatient(chart()).photoUrl).toBe('doc/photo.jpg');
  });

  it('starts a new chart empty', () => {
    expect(formFromPatient(null)).toEqual(EMPTY_PATIENT_FORM);
  });
});

describe('what saving writes', () => {
  const original = chart();

  it('leaves the photo and retention date alone when neither was touched', () => {
    const write = buildPatientWrite(formFromPatient(original), original, 'doc');
    // The old code wrote photo_url: null here, erasing the photo on every save.
    expect('photo_url' in write).toBe(false);
    expect('retention_until' in write).toBe(false);
  });

  it('writes the photo when it was changed, removed or added', () => {
    const changed = { ...formFromPatient(original), photoUrl: 'doc/new.jpg' };
    expect(buildPatientWrite(changed, original, 'doc').photo_url).toBe('doc/new.jpg');

    const removed = { ...formFromPatient(original), photoUrl: '' };
    expect(buildPatientWrite(removed, original, 'doc').photo_url).toBeNull();

    const bare = chart({ photoUrl: undefined });
    const added = { ...formFromPatient(bare), photoUrl: 'doc/new.jpg' };
    expect(buildPatientWrite(added, bare, 'doc').photo_url).toBe('doc/new.jpg');
  });

  it('writes the retention date when it was changed or cleared, on the day typed', () => {
    const changed = { ...formFromPatient(original), retentionUntil: '2040-06-30' };
    expect(buildPatientWrite(changed, original, 'doc').retention_until).toBe('2040-06-30');

    const cleared = { ...formFromPatient(original), retentionUntil: '' };
    expect(buildPatientWrite(cleared, original, 'doc').retention_until).toBeNull();
  });

  it('does not put an empty photo or date on a new chart, but keeps one that was set', () => {
    expect('photo_url' in buildPatientWrite({ ...EMPTY_PATIENT_FORM, firstName: 'A', lastName: 'B' }, null, 'doc')).toBe(false);
    const withPhoto = buildPatientWrite({ ...EMPTY_PATIENT_FORM, firstName: 'A', lastName: 'B', photoUrl: 'doc/x.jpg', retentionUntil: '2035-01-01' }, null, 'doc');
    expect(withPhoto.photo_url).toBe('doc/x.jpg');
    expect(withPhoto.retention_until).toBe('2035-01-01');
  });

  it('round-trips a date of birth without moving it', () => {
    const write = buildPatientWrite(formFromPatient(original), original, 'doc');
    expect(write.date_of_birth).toBe('1962-04-11');
  });

  it('splits and trims the list fields as before', () => {
    const write = buildPatientWrite(
      { ...formFromPatient(original), allergies: ' Penicillin ,, Latex ', medicalHistory: 'Asthma\n\n  Gout ' },
      original,
      'doc',
    );
    expect(write.allergies).toEqual(['Penicillin', 'Latex']);
    expect(write.medical_history).toEqual(['Asthma', 'Gout']);
  });
});
