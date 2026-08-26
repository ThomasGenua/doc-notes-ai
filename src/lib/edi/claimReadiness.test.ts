import { describe, it, expect } from 'vitest';
import {
  assessClaimReadiness,
  diagnosisCodeOf,
  procedureCodeOf,
  relationshipCode,
  type ClaimReadinessInput,
} from './claimReadiness';

/**
 * A claim is a statement to an insurer that a named patient received a named
 * service for a named reason, on a date, for money.
 *
 * The exporter used to complete any missing part of that statement with a
 * plausible value — Z00.00 for the diagnosis, 99213 for the procedure, a 1980
 * birth date for the patient, the literal strings SENDER and RECEIVER for the
 * parties. These tests exist to keep every one of those a refusal.
 */

const complete: ClaimReadinessInput = {
  claim: {
    id: 'claim-1',
    patientId: 'patient-1',
    patientName: 'Margaret Adeyemi',
    totalBilled: 145.5,
    serviceDate: new Date('2026-06-02'),
    claimData: {
      diagnoses: [{ code: 'E11.9' }],
      serviceLines: [{ cptCode: '99214', charge: 145.5 }],
    },
  },
  patient: {
    firstName: 'Margaret',
    lastName: 'Adeyemi',
    dateOfBirth: new Date('1962-04-11'),
    gender: 'female',
    address: '14 Rue Sainte-Catherine',
  },
  insurance: { member_id: 'MEM-8891', is_primary: true, relationship_to_patient: 'self' },
  payer: { name: 'Example Health', electronic_payer_id: '12345' },
  practice: {
    name: 'Riverbend Family Practice',
    npi: '1234567893',
    tax_id: '98-7654321',
    address: '9 Mill Road',
    phone: '555-0100',
  },
};

/** A copy with one thing removed, so each test changes exactly one variable. */
function without(mutate: (input: ClaimReadinessInput) => void): ClaimReadinessInput {
  const copy: ClaimReadinessInput = JSON.parse(JSON.stringify(complete));
  // JSON round-trip turns Dates into strings; restore the ones that matter.
  copy.claim.serviceDate = complete.claim.serviceDate;
  if (copy.patient && complete.patient?.dateOfBirth) {
    copy.patient.dateOfBirth = complete.patient.dateOfBirth;
  }
  mutate(copy);
  return copy;
}

const fields = (result: { errors: { field: string }[] }) => result.errors.map((e) => e.field);

describe('assessClaimReadiness', () => {
  it('accepts a claim that has everything', () => {
    const result = assessClaimReadiness(complete);
    expect(result.errors).toEqual([]);
    expect(result.isValid).toBe(true);
  });

  it('refuses a claim with no diagnosis rather than supplying Z00.00', () => {
    // The old fallback asserted "general adult medical examination without
    // abnormal findings" — a clinical claim nobody made.
    const result = assessClaimReadiness(without((c) => { c.claim.claimData!.diagnoses = []; }));
    expect(result.isValid).toBe(false);
    expect(fields(result)).toContain('diagnoses');
  });

  it('refuses a claim with no service line rather than supplying 99213', () => {
    const result = assessClaimReadiness(without((c) => { c.claim.claimData!.serviceLines = []; }));
    expect(result.isValid).toBe(false);
    expect(fields(result)).toContain('serviceLines');
  });

  it('refuses a service line whose procedure code is missing', () => {
    const result = assessClaimReadiness(
      without((c) => { c.claim.claimData!.serviceLines = [{ charge: 90 }]; }),
    );
    expect(result.isValid).toBe(false);
    expect(fields(result)).toContain('serviceLines[0].cptCode');
  });

  it('refuses a patient with no recorded date of birth', () => {
    // Was new Date('1980-01-01'): either the payer rejects it, or it matches
    // somebody by accident and the claim lands on the wrong person.
    const result = assessClaimReadiness(without((c) => { delete c.patient!.dateOfBirth; }));
    expect(result.isValid).toBe(false);
    expect(fields(result)).toContain('patient.dateOfBirth');
  });

  it('refuses to send without a practice NPI or an electronic payer ID', () => {
    // These were the literal strings 'SENDER' and 'RECEIVER'.
    const noNpi = assessClaimReadiness(without((c) => { c.practice!.npi = ''; }));
    expect(fields(noNpi)).toContain('practice.npi');

    const noPayer = assessClaimReadiness(without((c) => { c.payer!.electronic_payer_id = null; }));
    expect(fields(noPayer)).toContain('payer.electronic_payer_id');
  });

  it('refuses when no chart matches the claim', () => {
    const result = assessClaimReadiness(
      without((c) => { c.patient = null; delete c.claim.patientId; }),
    );
    expect(result.isValid).toBe(false);
    expect(fields(result)).toContain('patient');
    // The message names the patient so an operator can find the claim.
    expect(result.errors.find((e) => e.field === 'patient')?.message).toContain('Margaret Adeyemi');
  });

  it('refuses without a subscriber member ID', () => {
    const result = assessClaimReadiness(without((c) => { c.insurance = null; }));
    expect(fields(result)).toContain('insurance.member_id');
  });

  it('reports unknown sex as a warning, not an error', () => {
    // The distinction the whole module turns on: 'U' is a real 837 value
    // meaning unknown, so sending it states something true. A birth date has no
    // equivalent — there is no way to say "unknown" in that field.
    const result = assessClaimReadiness(without((c) => { c.patient!.gender = ''; }));
    expect(result.isValid).toBe(true);
    expect(result.warnings.map((w) => w.field)).toContain('patient.gender');
  });

  it('reports every problem at once rather than stopping at the first', () => {
    // An operator fixing claims one rejected field at a time gives up.
    const result = assessClaimReadiness(
      without((c) => {
        c.practice!.npi = '';
        c.claim.claimData!.diagnoses = [];
        c.claim.claimData!.serviceLines = [];
        delete c.patient!.dateOfBirth;
      }),
    );
    expect(result.errors.length).toBeGreaterThanOrEqual(4);
  });

  it('refuses a zero or negative total', () => {
    expect(fields(assessClaimReadiness(without((c) => { c.claim.totalBilled = 0; })))).toContain(
      'claim.totalBilled',
    );
  });
});

describe('code extraction', () => {
  it('accepts a diagnosis as a bare string or an object', () => {
    // claimData is untyped JSON written by several screens.
    expect(diagnosisCodeOf('E11.9')).toBe('E11.9');
    expect(diagnosisCodeOf({ code: 'I10' })).toBe('I10');
  });

  it('returns null for a shape it cannot read, rather than guessing', () => {
    expect(diagnosisCodeOf({})).toBeNull();
    expect(diagnosisCodeOf(null)).toBeNull();
    expect(diagnosisCodeOf('   ')).toBeNull();
    expect(procedureCodeOf({ charge: 90 })).toBeNull();
  });

  it('reads a procedure code from either field name', () => {
    expect(procedureCodeOf({ cptCode: '99214' })).toBe('99214');
    expect(procedureCodeOf({ code: '99396' })).toBe('99396');
  });
});

describe('relationshipCode', () => {
  it('distinguishes relationships that the original conflated', () => {
    // The original was `relationship === 'self' ? '18' : '18'` — identical
    // branches, so every claim said the subscriber was the patient.
    expect(relationshipCode('self')).toBe('18');
    expect(relationshipCode('spouse')).toBe('01');
    expect(relationshipCode('child')).toBe('19');
    expect(relationshipCode('spouse')).not.toBe(relationshipCode('self'));
  });

  it('falls back to "other relationship" rather than to self', () => {
    // Defaulting to self would be the same wrong assertion the bug made.
    expect(relationshipCode('grandparent')).toBe('G8');
    expect(relationshipCode(undefined)).toBe('18');
  });
});
