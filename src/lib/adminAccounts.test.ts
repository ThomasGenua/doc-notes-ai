import { describe, expect, it } from 'vitest';
import {
  accessSummary,
  adminSection,
  adminSectionPath,
  auditDetailLine,
  auditEventLabel,
  clinicSeats,
  licenceSummary,
  replacedVerifiedNumber,
  stripeReason,
  verificationLabel,
  type AccountAccessColumns,
} from './adminAccounts';

const day = (iso: string) => iso.slice(0, 10);
const access = (over: Partial<AccountAccessColumns>): AccountAccessColumns => ({
  access_level: 'full',
  access_reason: 'trial',
  trial_note_limit: null,
  trial_notes_used: null,
  trial_finish_until: null,
  payment_due_by: null,
  ...over,
});

describe('the section in the address', () => {
  it('opens the dashboard for no section, and for one that does not exist', () => {
    expect(adminSection(null)).toBe('dashboard');
    expect(adminSection('')).toBe('dashboard');
    expect(adminSection('organizations')).toBe('dashboard');
    expect(adminSection('integrations')).toBe('dashboard');
    expect(adminSection('constructor')).toBe('dashboard');
  });

  it('opens a section that exists, at one address', () => {
    expect(adminSection('verifications')).toBe('verifications');
    expect(adminSectionPath('dashboard')).toBe('/admin');
    expect(adminSectionPath('users')).toBe('/admin?section=users');
  });
});

describe('what an account may do', () => {
  it('counts the free notes of an account that has not paid', () => {
    expect(accessSummary(access({ trial_note_limit: 10, trial_notes_used: 3 }), day)).toEqual({
      label: 'Free notes: 3 of 10 used',
      detail: null,
      tone: 'trial',
    });
  });

  it('says when the free notes are gone, and until when drafts can be finished', () => {
    expect(
      accessSummary(access({ access_level: 'finishing', access_reason: 'trial_ended', trial_finish_until: '2026-11-24T10:00:00.000Z' }), day),
    ).toEqual({ label: 'Free notes used', detail: 'Can finish drafts until 2026-11-24', tone: 'attention' });
    expect(accessSummary(access({ access_level: 'read_only', access_reason: 'trial_ended' }), day)).toEqual({
      label: 'Free notes used',
      detail: 'Read only',
      tone: 'stopped',
    });
  });

  it('names the plan of a subscriber, and the deadline after a failed renewal', () => {
    expect(accessSummary({ ...access({ access_reason: 'subscription' }), plan_key: 'pro_yearly' }, day)).toEqual({
      label: 'Subscribed',
      detail: 'Yearly plan',
      tone: 'paying',
    });
    expect(
      accessSummary({ ...access({ access_reason: 'subscription', payment_due_by: '2026-11-17T00:00:00.000Z' }), plan_key: 'pro_monthly' }, day),
    ).toEqual({ label: 'Payment failed', detail: 'Full access until 2026-11-17', tone: 'attention' });
  });

  it('says an ended subscription can still read, and that no plan cannot document', () => {
    expect(accessSummary(access({ access_level: 'read_only', access_reason: 'lapsed' }), day).label).toBe('Subscription ended');
    expect(accessSummary(access({ access_level: 'none', access_reason: 'no_plan' }), day)).toEqual({
      label: 'No plan',
      detail: 'Cannot document',
      tone: 'stopped',
    });
    expect(accessSummary(access({ access_reason: 'superadmin' }), day).label).toBe('Administrator');
  });
});

describe('a clinic’s office staff', () => {
  it('are said to be that, and not to be on free notes they are not there for', () => {
    expect(accessSummary({ ...access({ trial_note_limit: 10, trial_notes_used: 0 }), office_staff: true }, day)).toEqual({
      label: 'Office staff', detail: 'Their seat is the clinic’s: see Clinics', tone: 'neutral',
    });
  });
});

describe('what a clinic pays for', () => {
  it('says whether a plan is paid for, and whether it is enough for who the clinic has', () => {
    expect(clinicSeats('active', 3, 2)).toEqual({ label: 'Paying', detail: '2 of 3 seats used', tone: 'paying' });
    expect(clinicSeats('active', 1, 3)).toEqual({ label: 'Paying', detail: '1 seat for 3: 2 not covered', tone: 'attention' });
    expect(clinicSeats('past_due', 2, 5)).toEqual({ label: 'Payment failed', detail: '2 of 2 seats used', tone: 'attention' });
    expect(clinicSeats('canceled', 2, 1)).toEqual({ label: 'Ended', detail: 'Had 2 seats', tone: 'stopped' });
  });

  it('does not call an unpaid checkout a plan', () => {
    for (const status of [null, 'incomplete', 'incomplete_expired']) expect(clinicSeats(status, null, 2)).toEqual({ label: 'Not bought', detail: '2 in the clinic', tone: 'neutral' });
    expect(clinicSeats(null, null, 0).detail).toBeNull();
  });
});

describe('why a Stripe event was not applied', () => {
  it('says what to do for a reason it knows, and shows one it does not as recorded', () => {
    expect(stripeReason('unknown_price')).toContain('Set the price id');
    expect(stripeReason('StripeConnectionError')).toBe('StripeConnectionError');
    expect(stripeReason(null)).toBe('—');
  });
});

describe('the licence an account gave', () => {
  const none = { license_number: null, licensing_college: null, province: null, country: null };

  it('names the college of the province, which setup never asks for', () => {
    expect(licenceSummary({ ...none, license_number: ' 123456 ', province: 'ON', country: 'CA' })).toEqual({
      number: '123456',
      college: 'CPSO',
      region: 'Ontario',
    });
    expect(licenceSummary({ ...none, license_number: '40404', province: 'BC' }).college).toBe('CPSBC');
  });

  it('prefers the regulator the clinician named', () => {
    expect(licenceSummary({ ...none, license_number: '9', licensing_college: 'Collège des médecins du Québec', province: 'QC' }).college)
      .toBe('Collège des médecins du Québec');
  });

  it('says nothing it does not know', () => {
    expect(licenceSummary(none)).toEqual({ number: null, college: null, region: null });
    expect(licenceSummary({ ...none, license_number: '   ', country: 'US' })).toEqual({ number: null, college: null, region: 'US' });
  });

  it('shows the number that was checked before only when the one on file differs', () => {
    const row = { ...none, license_number: 'NEW-2', last_verified_license_number: 'OLD-1' };
    expect(replacedVerifiedNumber({ ...row, professional_verification_status: 'pending' })).toBe('OLD-1');
    expect(replacedVerifiedNumber({ ...row, verification_status: 'pending' })).toBe('OLD-1');
    // Verified again: the number on file is the one that was checked.
    expect(replacedVerifiedNumber({ ...row, professional_verification_status: 'verified' })).toBeNull();
    // Suspended and restored with the same number: nothing was replaced.
    expect(replacedVerifiedNumber({ ...row, license_number: 'OLD-1', professional_verification_status: 'pending' })).toBeNull();
    expect(replacedVerifiedNumber({ ...none, professional_verification_status: 'pending' })).toBeNull();
  });
});

describe('the words for a record', () => {
  it('names each verification status, and treats an unknown one as waiting', () => {
    expect(verificationLabel('pending')).toBe('To review');
    expect(verificationLabel('needs_more_information')).toBe('More information asked');
    expect(verificationLabel(undefined)).toBe('To review');
  });

  it('says what an administrator did, and shows an event it does not know as recorded', () => {
    expect(auditEventLabel('ACCOUNT_SUSPENDED')).toBe('Account suspended');
    expect(auditEventLabel('DOCTOR_VERIFIED')).toBe('Licence verified');
    expect(auditEventLabel('SOMETHING_NEW_HAPPENED')).toBe('Something new happened');
  });

  it('puts the reason, the change and the number next to it', () => {
    expect(auditDetailLine({ reason: 'Licence under review by the College.' })).toBe('Licence under review by the College.');
    expect(auditDetailLine({ from: 'pending', to: 'verified', licence: '123456' })).toBe('To review → Verified · Number 123456');
    expect(auditDetailLine({ verification_reset: true })).toBe('Verification reset');
    expect(auditDetailLine({})).toBe('');
    expect(auditDetailLine(null)).toBe('');
  });
});
