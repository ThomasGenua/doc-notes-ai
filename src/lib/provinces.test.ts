import { describe, it, expect } from 'vitest';
import { isOntarioPractice, ontarioLineRate, billingCodeHint, defaultBillingCode, LAB_COVERAGE_NOTES, labCoverageNote, labRequisitionRule, licenseLabel, PROVINCES, provinceFromUser, requisitionPaymentLabel, scheduleBillingCode, suggestedBillingCode } from './provinces';

describe('regional billing defaults', () => {
  it('gates Ontario practice reports on both clinic country and subdivision', () => {
    for (const value of ['ON', ' Ontario ', 'ca-on']) expect(isOntarioPractice('CA', value)).toBe(true);
    expect(isOntarioPractice('US', 'ON')).toBe(false);
    expect(isOntarioPractice('CA', 'QC')).toBe(false);
    expect(isOntarioPractice('CA', null)).toBe(false);
  });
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

describe('fee schedule codes', () => {
  const entry = (over: Partial<import('./provinces').ScheduleEntry>) => ({ cpt_code: 'X1', service_key: 'econsult', payer_id: null, effective_date: null, termination_date: null, ...over });
  const today = '2026-11-09';

  it('fills the BC e-consult code from the doctor’s own fee schedule, where the province has none', () => {
    expect(defaultBillingCode('econsult', 'CA', 'BC')).toBe('');
    expect(suggestedBillingCode('econsult', 'CA', 'BC', [entry({ cpt_code: 'G10001' })], today)).toBe('G10001');
  });

  it('fills AB and QC group visit codes the same way', () => {
    const own = [entry({ cpt_code: '03.05JA', service_key: 'group_visit' })];
    expect(suggestedBillingCode('group_visit', 'CA', 'AB', own, today)).toBe('03.05JA');
    expect(suggestedBillingCode('group_visit', 'CA', 'QC', [], today)).toBe('');
  });

  it('prefers the doctor’s marked code over the provincial default', () => {
    expect(suggestedBillingCode('econsult', 'CA', 'ON', [entry({ cpt_code: 'K739' })], today)).toBe('K739');
    expect(suggestedBillingCode('econsult', 'CA', 'ON', [], today)).toBe('K738');
  });

  it('ignores entries for another service, not yet in effect, or ended', () => {
    const entries = [
      entry({ cpt_code: 'A', service_key: 'group_visit' }),
      entry({ cpt_code: 'B', effective_date: '2026-12-01' }),
      entry({ cpt_code: 'C', termination_date: '2026-11-08' }),
      entry({ cpt_code: 'D', service_key: null }),
    ];
    expect(scheduleBillingCode(entries, 'econsult', today)).toBe('');
  });

  it('prefers an all-payer entry, then the most recent one', () => {
    const entries = [
      entry({ cpt_code: 'PAYER', payer_id: 'p1', effective_date: '2026-10-01' }),
      entry({ cpt_code: 'OLD', effective_date: '2025-01-01' }),
      entry({ cpt_code: 'NEW', effective_date: '2026-04-01' }),
    ];
    expect(scheduleBillingCode(entries, 'econsult', today)).toBe('NEW');
  });
});

describe('lab requisition rules', () => {
  it('names Ontario form 4422-84 and requires a payment choice', () => {
    const rule = labRequisitionRule('CA', 'ON');
    expect(rule.formName).toContain('4422-84');
    expect(rule.paymentChoice).toBe(true);
    expect(rule.payments).toEqual(['insured', 'uninsured', 'wsib']);
  });
  it('names the BC standard outpatient form without a payment choice', () => {
    expect(labRequisitionRule('CA', 'BC')).toEqual({ formName: 'BC Standard Outpatient Laboratory Requisition', paymentChoice: false, payments: [] });
  });
  it('names no form where there is no province-wide one, or in the US', () => {
    expect(labRequisitionRule('CA', 'QC').formName).toBeNull();
    expect(labRequisitionRule('CA', null).paymentChoice).toBe(false);
    expect(labRequisitionRule('US', 'ON').formName).toBeNull();
  });
  it('labels payment in the words of the Ontario form', () => {
    expect(requisitionPaymentLabel('insured', 'ON')).toBe('OHIP/Insured');
    expect(requisitionPaymentLabel('uninsured', 'ON')).toBe('Third Party/Uninsured');
    expect(requisitionPaymentLabel('wsib', 'ON')).toBe('WSIB');
    expect(requisitionPaymentLabel('insured', 'MB')).toBe('MHSAL/Insured');
    expect(requisitionPaymentLabel('uninsured', 'ON', 'fr')).toBe('Tiers/Non assuré');
    expect(requisitionPaymentLabel('wsib', 'ON', 'fr')).toBe('CSPAAT');
  });
  it('reminds about Ontario vitamin D and PSA coverage without deciding it', () => {
    expect(labCoverageNote('CA', 'ON', 'Vitamin D, 25-Hydroxy')).toBe('on_vitamin_d');
    expect(LAB_COVERAGE_NOTES.on_vitamin_d).toMatch(/osteoporosis/);
    expect(labCoverageNote('CA', 'ON', '25-OH vit D')).toBe('on_vitamin_d');
    expect(labCoverageNote('CA', 'ON', 'PSA (Prostate Specific Antigen)')).toBe('on_psa');
    expect(LAB_COVERAGE_NOTES.on_psa).toMatch(/Screening PSA is uninsured/);
    expect(labCoverageNote('CA', 'ON', 'Complete Blood Count (CBC)')).toBeNull();
    expect(labCoverageNote('CA', 'BC', 'Vitamin D')).toBeNull();
    expect(labCoverageNote('US', 'ON', 'PSA')).toBeNull();
  });
});

describe('clinician province from account metadata', () => {
  it('reads the recorded province, including lowercase and untrimmed values', () => {
    expect(provinceFromUser({ user_metadata: { province: 'BC' } })).toBe('BC');
    expect(provinceFromUser({ user_metadata: { province: 'qc' } })).toBe('QC');
  });
  it('falls back to the default instead of throwing when it is missing or unknown', () => {
    expect(provinceFromUser(null)).toBe('ON');
    expect(provinceFromUser({ user_metadata: {} })).toBe('ON');
    expect(provinceFromUser({ user_metadata: { province: 42 } })).toBe('ON');
    expect(provinceFromUser({ user_metadata: { province: 'XX' } })).toBe('ON');
  });
});

it('uses the exact selected Ontario code and integer units for fixed rates only', () => {
  const fees = [{ code: 'A007A', unitCents: 1501 }, { code: 'K030A' }];
  expect(ontarioLineRate(fees, 'A007A', 3)).toBe(4503);
  expect(ontarioLineRate(fees, 'A007', 2)).toBeNull();
  expect(ontarioLineRate(fees, 'K030A', 2)).toBeNull();
  expect(ontarioLineRate(fees, 'A007A', 2.5)).toBeNull();
});
