import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { arrivalFor, type ArrivalFacts } from './arrival-rule.js';

const nothing: ArrivalFacts = {
  setupCompleted: false,
  clinicianRoles: 0,
  ownsRecords: false,
  staffRoles: 0,
  formerStaffRoles: 0,
  staffInvitations: 0,
  otherInvitations: 0,
};
const arrival = (facts: Partial<ArrivalFacts>) => arrivalFor({ ...nothing, ...facts });

describe('where an account starts', () => {
  it('is the workspace for a new account with nothing yet: the clinician setup', () => {
    assert.equal(arrival({}), 'workspace');
  });

  it('is the front desk for office staff', () => {
    assert.equal(arrival({ staffRoles: 1 }), 'front-desk');
    assert.equal(arrival({ staffRoles: 2 }), 'front-desk');
  });

  it('is still the front desk for former office staff, which says they are no longer staff', () => {
    assert.equal(arrival({ formerStaffRoles: 1 }), 'front-desk');
  });

  it('is the front desk for somebody invited as office staff and as nothing else', () => {
    assert.equal(arrival({ staffInvitations: 1 }), 'front-desk');
  });

  it('is the workspace for somebody also invited as a clinician: the dashboard answers both', () => {
    assert.equal(arrival({ staffInvitations: 1, otherInvitations: 1 }), 'workspace');
    assert.equal(arrival({ otherInvitations: 1 }), 'workspace');
  });

  it('is always the workspace when anything points to a clinician', () => {
    for (const clinician of [{ setupCompleted: true }, { clinicianRoles: 1 }, { ownsRecords: true }]) {
      assert.equal(arrival({ ...clinician, staffRoles: 1 }), 'workspace', JSON.stringify(clinician));
      assert.equal(arrival({ ...clinician, staffInvitations: 1 }), 'workspace', JSON.stringify(clinician));
      assert.equal(arrival({ ...clinician, formerStaffRoles: 1 }), 'workspace', JSON.stringify(clinician));
    }
  });
});
