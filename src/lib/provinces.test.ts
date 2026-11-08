import { describe, it, expect } from 'vitest';
import { billingCodeHint, defaultBillingCode, licenseLabel, PROVINCES } from './provinces';

describe('regional billing defaults', () => {
  it('suggests OHIP K738 for Ontario e-consults', () => {
    expect(defaultBillingCode('econsult', 'CA', 'ON')).toBe('K738');
  });
  it('suggests AHCIP 03.01R for Alberta e-consults', () => {
    expect(defaultBillingCode('econsult', 'CA', 'AB')).toBe('03.01R');
  });
  it('suggests RAMQ 15894 for Quebec e-consults', () => {
    expect(defaultBillingCode('econsult', 'CA', 'QC')).toBe('15894');
  });
  it('leaves codes it could not confirm empty', () => {
    expect(defaultBillingCode('econsult', 'CA', 'BC')).toBe('');
    expect(defaultBillingCode('group_visit', 'CA', 'BC')).toBe('');
    expect(defaultBillingCode('group_visit', 'CA', 'AB')).toBe('');
    expect(defaultBillingCode('group_visit', 'CA', 'QC')).toBe('');
  });
  it('points BC group visits at the MSP in-person and virtual ranges', () => {
    expect(billingCodeHint('group_visit', 'CA', 'BC')).toContain('13763–13781');
    expect(billingCodeHint('group_visit', 'CA', 'BC')).toContain('13783–13810');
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
