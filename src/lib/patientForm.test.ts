import { describe, expect, it } from 'vitest';
import type { Patient } from '@/types/medical';
import { buildPatientWrite, EMPTY_PATIENT_FORM, formFromPatient, healthCardProblem } from './patientForm';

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

describe('health card on the chart', () => {
  const original = chart();
  it('saves an Ontario card without spaces, with its province', () => {
    const form = { ...formFromPatient(original), healthCardNumber: '9876 543 217 ab', healthCardProvince: 'ON' };
    const write = buildPatientWrite(form, original, 'doc');
    expect(write.health_card_number).toBe('9876543217AB');
    expect(write.health_card_province).toBe('ON');
  });
  it('refuses a number with no province, or one that fails the format', () => {
    expect(healthCardProblem({ ...EMPTY_PATIENT_FORM, healthCardNumber: '9876543217' })).not.toBeNull();
    expect(healthCardProblem({ ...EMPTY_PATIENT_FORM, healthCardNumber: '9876543218', healthCardProvince: 'ON' })).not.toBeNull();
  });
  it('allows a chart with no health card', () => {
    expect(healthCardProblem(EMPTY_PATIENT_FORM)).toBeNull();
  });
  it('leaves the card out of the update when it was not touched', () => {
    expect('health_card_number' in buildPatientWrite(formFromPatient(original), original, 'doc')).toBe(false);
  });
});
