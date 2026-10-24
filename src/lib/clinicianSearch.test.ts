import { describe, expect, it } from 'vitest';
import { clinicianSearchPattern, escapeIlike } from './clinicianSearch';

describe('clinician search patterns', () => {
  it('leaves an ordinary name alone inside the contains wildcards', () => {
    expect(escapeIlike('Ada')).toBe('Ada');
    expect(clinicianSearchPattern('Ada')).toBe('%Ada%');
  });

  it('refuses a one-character query and a lone wildcard', () => {
    expect(clinicianSearchPattern('a')).toBeNull();
    expect(clinicianSearchPattern('%')).toBeNull();
    expect(clinicianSearchPattern('  _  ')).toBeNull();
    expect(clinicianSearchPattern('   ')).toBeNull();
  });

  it('makes % and _ literal, so 100% does not match every name', () => {
    expect(clinicianSearchPattern('100%')).toBe('%100\\%%');
    expect(clinicianSearchPattern('a_b')).toBe('%a\\_b%');
    expect(clinicianSearchPattern('a\\b')).toBe('%a\\\\b%');
  });
});
