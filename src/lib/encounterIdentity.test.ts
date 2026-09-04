import { describe, it, expect } from 'vitest';
import {
  consentCovers,
  describeIdentityViolation,
  identityViolation,
  isIdentityRefusal,
  type EncounterConsent,
} from './encounterIdentity';

const ADA = 'pat-ada';
const BEN = 'pat-ben';
const consent = (patientId: string): EncounterConsent => ({ patientId, kind: 'cross-border' });

describe('consent belongs to the patient it was given for', () => {
  it('covers the patient it names', () => {
    expect(consentCovers(consent(ADA), ADA)).toBe(true);
  });

  it('does not follow the encounter to another patient', () => {
    // The reachable case: choose Ada, tick consent — which is recorded against
    // Ada's chart — then move the picker to Ben before recording. A boolean
    // stays true, and Ben's encounter proceeds under consent Ben never gave
    // and Ada's chart carries the record of it.
    expect(consentCovers(consent(ADA), BEN)).toBe(false);
  });

  it('covers nobody when there is no patient', () => {
    expect(consentCovers(consent(ADA), null)).toBe(false);
  });

  it('covers nobody when consent was never given', () => {
    expect(consentCovers(null, ADA)).toBe(false);
  });
});

describe('what disagreement looks like', () => {
  it('accepts an encounter whose links all name the same patient', () => {
    expect(
      identityViolation({
        encounterPatientId: ADA,
        appointmentPatientId: ADA,
        recordingPatientId: ADA,
      }),
    ).toBeNull();
  });

  it('accepts an encounter with nothing linked to it', () => {
    // A note with no appointment is ordinary. Absent is not disagreement, and
    // treating it as a violation would block the walk-in case entirely.
    expect(identityViolation({ encounterPatientId: ADA })).toBeNull();
  });

  it('refuses an encounter with no patient', () => {
    expect(identityViolation({ encounterPatientId: null })).toBe('no-patient');
  });

  it('refuses a visit that belongs to someone else', () => {
    expect(
      identityViolation({ encounterPatientId: ADA, appointmentPatientId: BEN }),
    ).toBe('appointment-belongs-to-another-patient');
  });

  it('refuses a recording that belongs to someone else', () => {
    expect(
      identityViolation({ encounterPatientId: ADA, recordingPatientId: BEN }),
    ).toBe('recording-belongs-to-another-patient');
  });
});

describe('what the clinician is told', () => {
  it('says nothing was saved, because a retry cannot fix it', () => {
    // "Could not save" invites pressing the button again. This cannot be
    // retried into working, and which two things disagree is the part the
    // clinician needs in order to tell which one is wrong.
    const message = describeIdentityViolation('appointment-belongs-to-another-patient');
    expect(message).toMatch(/different patient/i);
    expect(message).toMatch(/nothing has been saved/i);
  });

  it('names the missing patient plainly', () => {
    expect(describeIdentityViolation('no-patient')).toMatch(/choose one/i);
  });
});

describe('recognising the database refusing on identity grounds', () => {
  it('recognises the trigger it raises', () => {
    expect(
      isIdentityRefusal('encounter_identity: appointment 1 belongs to patient 2'),
    ).toBe(true);
  });

  it('does not claim an unrelated failure is an identity problem', () => {
    // A network error dressed up as a wrong-patient warning would send a
    // clinician looking for a mix-up that never happened.
    expect(isIdentityRefusal('could not connect to the server')).toBe(false);
    expect(isIdentityRefusal(null)).toBe(false);
  });
});
