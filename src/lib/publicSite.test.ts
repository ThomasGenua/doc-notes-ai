import { describe, it, expect } from 'vitest';
import { DEFAULT_PUBLIC_SITE_ORIGIN, publicSiteOrigin, publicSiteUrl } from './publicSite';
import { PILOT_ACCEPTANCE } from './pilotAcceptance';
import { handoffLabel } from './emrHandoff';

describe('public site origin', () => {
  it('is the real product domain, not a previous application platform preview', () => {
    expect(DEFAULT_PUBLIC_SITE_ORIGIN).toBe('https://gptdoc.ca');
    expect(publicSiteOrigin()).not.toMatch(/gptdoc\.app/i);
    expect(publicSiteUrl('/auth')).toBe(`${publicSiteOrigin()}/auth`);
  });
});

describe('pilot acceptance thresholds', () => {
  it('sets a bar for documentation time, corrections, export, sessions and retention', () => {
    expect(PILOT_ACCEPTANCE.syntheticEncounterCount).toBe(10);
    expect(PILOT_ACCEPTANCE.designPartnerCount.min).toBe(3);
    expect(PILOT_ACCEPTANCE.designPartnerCount.max).toBe(5);
    expect(PILOT_ACCEPTANCE.documentationTimeMedianMinutes).toBeLessThanOrEqual(10);
    expect(PILOT_ACCEPTANCE.criticalCorrectionRateMax).toBeLessThanOrEqual(0.1);
    expect(PILOT_ACCEPTANCE.exportConfirmedRateMin).toBeGreaterThanOrEqual(0.95);
    expect(PILOT_ACCEPTANCE.sessionFailureRateMax).toBeLessThanOrEqual(0.05);
    expect(PILOT_ACCEPTANCE.clinicianRetentionMin).toBeGreaterThanOrEqual(0.8);
  });
});

describe('EMR handoff labels', () => {
  it('does not treat approval as an EMR filing', () => {
    expect(handoffLabel('approved')).toBe('Awaiting EMR handoff');
    expect(handoffLabel('export_confirmed')).toBe('Filed in clinic EMR');
  });
});
