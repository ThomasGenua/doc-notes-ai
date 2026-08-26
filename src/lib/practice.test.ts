import { describe, it, expect } from 'vitest';
import { preferredMembership, MEMBERSHIP_PRECEDENCE, type MembershipRow } from './practice';

/**
 * Which practice "your practice" means decides which billing jurisdiction the
 * whole application runs in — whether MIPS, CPT and 837 export exist at all.
 * Picking the wrong row for a clinician who covers two clinics shows them the
 * other clinic's revenue cycle.
 */

const row = (over: Partial<MembershipRow> = {}): MembershipRow => ({
  practice_id: 'p-1',
  role: 'provider',
  is_active: true,
  joined_at: '2026-01-01T00:00:00Z',
  ...over,
});

describe('preferredMembership', () => {
  it('returns null when there is nothing to choose from', () => {
    expect(preferredMembership([])).toBeNull();
  });

  it('returns the only active membership', () => {
    expect(preferredMembership([row({ practice_id: 'solo' })])?.practice_id).toBe('solo');
  });

  it('prefers the stronger role', () => {
    const picked = preferredMembership([
      row({ practice_id: 'staff-clinic', role: 'staff' }),
      row({ practice_id: 'owned-clinic', role: 'owner' }),
    ]);
    expect(picked?.practice_id).toBe('owned-clinic');
  });

  it('ranks every role the schema allows, best first', () => {
    // Asserted over the whole list rather than one pair, so reordering the
    // constant cannot quietly invert the choice.
    const rows = [...MEMBERSHIP_PRECEDENCE]
      .reverse()
      .map((role, i) => row({ practice_id: role, role, joined_at: `2026-0${i + 1}-01T00:00:00Z` }));
    expect(preferredMembership(rows)?.practice_id).toBe(MEMBERSHIP_PRECEDENCE[0]);
  });

  it('excludes memberships that have been deactivated', () => {
    // is_active = false is how a departure is recorded. A clinician who has
    // left must not still be billing under that clinic's jurisdiction.
    const picked = preferredMembership([
      row({ practice_id: 'left-this-one', role: 'owner', is_active: false }),
      row({ practice_id: 'current', role: 'staff' }),
    ]);
    expect(picked?.practice_id).toBe('current');
  });

  it('returns null when every membership is inactive', () => {
    expect(preferredMembership([row({ role: 'owner', is_active: false })])).toBeNull();
  });

  it('treats a missing is_active as active', () => {
    // The column is NOT NULL DEFAULT true in the schema, but a narrowed
    // select() that omits it must not read as "deactivated".
    expect(preferredMembership([row({ is_active: undefined })])?.practice_id).toBe('p-1');
  });

  it('breaks a role tie toward the earliest join', () => {
    const picked = preferredMembership([
      row({ practice_id: 'covering', joined_at: '2026-06-01T00:00:00Z' }),
      row({ practice_id: 'home', joined_at: '2020-01-01T00:00:00Z' }),
    ]);
    expect(picked?.practice_id).toBe('home');
  });

  it('prefers a row with a join date over one without', () => {
    const picked = preferredMembership([
      row({ practice_id: 'undated', joined_at: null }),
      row({ practice_id: 'dated', joined_at: '2026-06-01T00:00:00Z' }),
    ]);
    expect(picked?.practice_id).toBe('dated');
  });

  it('sorts an unrecognised role last rather than first', () => {
    // indexOf returns -1 for an unknown role; used directly that would
    // outrank 'owner' and hand the practice to a row nobody meant to write.
    const picked = preferredMembership([
      row({ practice_id: 'garbage', role: 'superuser' }),
      row({ practice_id: 'real', role: 'owner' }),
    ]);
    expect(picked?.practice_id).toBe('real');
  });

  it('still returns something when every role is unrecognised', () => {
    expect(preferredMembership([row({ role: 'weird' })])?.practice_id).toBe('p-1');
  });

  it('ignores a row with no practice_id', () => {
    const picked = preferredMembership([
      row({ practice_id: '', role: 'owner' }),
      row({ practice_id: 'real', role: 'staff' }),
    ]);
    expect(picked?.practice_id).toBe('real');
  });

  it('does not mutate the array it was given', () => {
    const rows = [row({ practice_id: 'a', role: 'staff' }), row({ practice_id: 'b', role: 'owner' })];
    preferredMembership(rows);
    expect(rows.map((r) => r.practice_id)).toEqual(['a', 'b']);
  });
});
