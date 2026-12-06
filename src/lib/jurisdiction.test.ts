import { describe, it, expect } from 'vitest';
import {
  DEFAULT_JURISDICTION,
  JURISDICTIONS,
  hasModule,
  hiddenViews,
  jurisdictionOf,
  viewAvailable,
  practiceFeatures,
} from './jurisdiction';

/**
 * Jurisdiction decides what exists, not what things are called.
 *
 * The setting it replaces changed units and labels while leaving MIPS, EDI 837
 * and CPT lookup on screen — so a Canadian practice was shown a US revenue
 * cycle and told the system was configured for Canada. These tests are mostly
 * about absence, because absence is the whole point.
 */
import { VIEW_READINESS } from './viewReadiness';
describe('jurisdiction', () => {
  it('uses practice identity for US fields and consent even when the billing evaluation is off', () => {
    expect(practiceFeatures('us',false)).toEqual({usesUsDemographics:true,requiresVisitRecordingConsent:true,usesSignedCodingReview:true,signedBillingEnabled:false});
    expect(practiceFeatures('US',true).signedBillingEnabled).toBe(true);
    expect(practiceFeatures(undefined,true).usesUsDemographics).toBe(false);
    expect(practiceFeatures('CA',true).signedBillingEnabled).toBe(false);
  });
  it('preserves every Canadian navigation decision from before the US rollout', () => {
    const hidden = new Set(['edi-export','era-import','payer-management','claim-scrubber','denial-workqueue','denial-analytics',
      'claims-management','claims','superbills','mips-dashboard','risk-stratification','eligibility-check','batch-eligibility','prior-auth']);
    for (const view of Object.keys(VIEW_READINESS)) {
      for (const flag of [true,false]) expect(viewAvailable('CA',view,flag),view).toBe(!hidden.has(view));
    }
  });
  it('defaults to Canada, which is what the product says it is for', () => {
    // The landing page says "Built for Canadian family practice", the privacy
    // policy is written around PIPEDA, and signup defaults to CA. The previous
    // default of 'US' contradicted all three.
    expect(DEFAULT_JURISDICTION).toBe('CA');
    expect(jurisdictionOf(undefined).code).toBe('CA');
    expect(jurisdictionOf(null).code).toBe('CA');
    expect(jurisdictionOf('nonsense').code).toBe('CA');
  });

  it('keeps US billing opt-in and preserves the Canadian view matrix with either flag', () => {
    for (const flag of [false, true]) {
      for (const id of ['edi-export','era-import','claim-scrubber','claims','mips-dashboard','payer-management']) {
        expect(viewAvailable('CA', id, flag)).toBe(false);
        expect(viewAvailable('US', id, flag)).toBe(flag);
      }
      for (const id of ['fee-schedules','ohip-claims','code-lookup','notes','patients','settings']) {
        expect(viewAvailable('CA', id, flag)).toBe(true);
      }
      expect(viewAvailable('US','ohip-claims',flag)).toBe(false);
      expect(viewAvailable('US','superbills',flag)).toBe(false);
    }
  });

  it('is case-insensitive about the stored code', () => {
    expect(jurisdictionOf('ca').code).toBe('CA');
    expect(jurisdictionOf('us').code).toBe('US');
  });

  it('hides the X12 revenue cycle in Canada', () => {
    // There is no clearinghouse between a Canadian physician and their
    // provincial plan, so an 837 has nowhere to go.
    for (const view of ['edi-export', 'era-import', 'payer-management', 'claim-scrubber']) {
      expect(viewAvailable('CA', view), `${view} must be hidden in Canada`).toBe(false);
      expect(viewAvailable('US', view, true), `${view} must be available in the US`).toBe(true);
    }
  });

  it('hides CPT and CMS quality programmes in Canada', () => {
    expect(viewAvailable('CA', 'mips-dashboard')).toBe(false);
    expect(viewAvailable('CA', 'superbills')).toBe(false);
    expect(viewAvailable('US', 'mips-dashboard', true)).toBe(true);
  });

  it('leaves code lookup available everywhere — only its CPT tab is gated', () => {
    // Diagnosis lookup is a clinical tool, not a billing screen: a Canadian
    // clinician looks up ICD-10-CA and a UK one ICD-10. The CPT half is gated
    // inside CodeLookupView by hasModule(code, 'cpt_procedure_coding'), not by
    // hiding the whole view here. Refs #10.
    expect(viewAvailable('CA', 'code-lookup')).toBe(true);
    expect(viewAvailable('GB', 'code-lookup')).toBe(true);
    expect(viewAvailable('US', 'code-lookup')).toBe(true);
    // The view no longer hides in Canada, so it must not appear in the list.
    expect(hiddenViews('CA')).not.toContain('code-lookup');
    expect(hiddenViews('GB')).not.toContain('code-lookup');
    expect(hiddenViews('US')).not.toContain('code-lookup');
  });

  it('hides US fee schedules in Canada and vice versa', () => {
    // Symmetric: a US practice has no provincial fee schedule either.
    expect(viewAvailable('CA', 'fee-schedules')).toBe(true);
    expect(viewAvailable('US', 'fee-schedules')).toBe(false);
  });

  it('leaves clinical screens alone in both', () => {
    // Jurisdiction gates billing and regulatory reporting. A chart is a chart.
    for (const view of ['patients', 'notes', 'labs', 'prescriptions', 'immunizations']) {
      expect(viewAvailable('CA', view)).toBe(true);
      expect(viewAvailable('US', view)).toBe(true);
    }
  });

  it('names the right coding systems and currency', () => {
    expect(JURISDICTIONS.CA.diagnosisSystem).toBe('ICD-10-CA');
    expect(JURISDICTIONS.CA.currency).toBe('CAD');
    expect(JURISDICTIONS.US.diagnosisSystem).toBe('ICD-10-CM');
    expect(JURISDICTIONS.US.currency).toBe('USD');
  });

  it('calls a province a province', () => {
    // Small, and the kind of thing a clinician notices immediately when it is
    // wrong: "State" on a Canadian practice form.
    expect(JURISDICTIONS.CA.subdivisionLabel).toBe('Province or territory');
    expect(JURISDICTIONS.US.subdivisionLabel).toBe('State');
  });

  it('gives Canada no US billing module at all', () => {
    for (const module of [
      'x12_revenue_cycle',
      'cpt_procedure_coding',
      'cms_quality_programs',
      'commercial_payer_eligibility',
    ] as const) {
      expect(hasModule('CA', module), module).toBe(false);
    }
  });

  it('hides a substantial part of the navigation in Canada', () => {
    // A sanity floor rather than an exact number: if a change quietly emptied
    // the mapping, every US screen would reappear and the tests above would
    // still pass one by one.
    expect(hiddenViews('CA').length).toBeGreaterThanOrEqual(10);
    expect(hiddenViews('US')).toEqual(['fee-schedules', 'ohip-claims']);
    // Superbills (US CPT) stay hidden in Canada; code lookup does not. Refs #10.
    expect(hiddenViews('CA')).toContain('superbills');
    expect(hiddenViews('CA')).toContain('claim-scrubber');
    expect(hiddenViews('CA')).not.toContain('code-lookup');
  });
});
