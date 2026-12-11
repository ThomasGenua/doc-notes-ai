import { describe, it, expect } from 'vitest';
import { consentKindOf, consentNotice } from './aiConsent';

describe('scribe consent copy', () => {
  it('defaults to the cross-border notice — that is the honest fallback', () => {
    expect(consentKindOf(null)).toBe('cross-border');
    expect(consentNotice('cross-border')).toMatch(/outside Canada/);
    expect(consentNotice('in-canada')).toMatch(/hosted in Canada/);
    expect(consentNotice('in-canada')).not.toMatch(/outside Canada/);
    for (const kind of ['in-canada', 'cross-border'] as const) expect(consentNotice(kind)).toMatch(/express verbal consent/);
  });

  it('names the destination of written note content in both deployments', () => {
    expect(consentNotice('in-canada', 'written-note')).toMatch(/processes data in Canada/);
    expect(consentNotice('cross-border', 'written-note')).toMatch(/processes data outside Canada/);
    for (const kind of ['in-canada', 'cross-border'] as const) {
      expect(consentNotice(kind, 'written-note')).toMatch(/send this note's content/);
      expect(consentNotice(kind, 'written-note')).not.toMatch(/record this encounter|patient's voice/i);
    }
  });

  it('only calls inference in-Canada when the boundary says so', () => {
    expect(
      consentKindOf({
        providers: { openai: true, anthropic: false },
        gatewayHost: 'ai.example.ca',
        residesInCanada: true,
        acknowledged: true,
        defaultGateway: false,
        consentKind: 'in-canada',
        consentNotice: consentNotice('in-canada'),
        consentNoticeVersion: '2026-08-24',
      }),
    ).toBe('in-canada');
  });
});
