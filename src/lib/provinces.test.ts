import { describe, it, expect } from 'vitest';
import { defaultBillingCode, licenseLabel, PROVINCES } from './provinces';

describe('regional billing defaults', () => {
  it('suggests OHIP K738 for Ontario e-consults', () => {
    expect(defaultBillingCode('econsult', 'CA', 'ON')).toBe('K738');
  });
  it('keeps US CPT 99446 for US e-consults', () => {
    expect(defaultBillingCode('econsult', 'US')).toBe('99446');
  });
  it('never suggests a US code to a Canadian clinician', () => {
    for (const p of PROVINCES) {
      expect(defaultBillingCode('econsult', 'CA', p.code)).not.toMatch(/^99/);
      expect(defaultBillingCode('group_visit', 'CA', p.code)).not.toMatch(/^99/);
    }
  });
  it('names the provincial college for the license field', () => {
    expect(licenseLabel('CA', 'BC')).toContain('CPSBC');
    expect(licenseLabel('US')).toContain('State');
  });
  it('lists all 13 provinces and territories', () => {
    expect(PROVINCES).toHaveLength(13);
  });
});
