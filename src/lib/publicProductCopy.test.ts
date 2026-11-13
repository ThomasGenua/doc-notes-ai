import { describe, expect, it } from 'vitest';
import { publicOfferCopy, publicProductCopy } from './publicProductCopy';

describe('public access wording', () => {
  it('separates a known free-note allowance from AI usage and verification', () => {
    expect(publicOfferCopy('en', 10)).toContain('first 10 saved notes are free, with no card');
    expect(publicOfferCopy('en', 10)).toContain('AI usage has a separate trial limit');
    expect(publicProductCopy('en').verification).toContain('does not automatically pause access after five days');
  });
  it('does not advertise free notes when the server offers none', () => {
    expect(publicOfferCopy('en', 0)).toContain('No free-note allowance');
    expect(publicOfferCopy('en', 0)).toContain('subscription is required');
    expect(publicOfferCopy('fr', 0)).toContain('Aucune allocation');
  });
  it.each([null, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('does not invent an allowance for %s', limit => {
    expect(publicOfferCopy('en', limit)).toContain('not yet been confirmed');
    expect(publicOfferCopy('en', limit)).not.toContain('notes are free');
    expect(publicOfferCopy('fr', limit)).toContain('pas encore confirmée');
  });
  it('gives the same boundaries in French and falls back to English for other public locales', () => {
    expect(publicOfferCopy('fr', 10)).toContain('10 premières notes enregistrées');
    expect(publicProductCopy('fr').verification).toContain('ne suspend pas automatiquement');
    expect(publicProductCopy('fr').emr).toContain('ni de confirmation automatique');
    expect(publicProductCopy('es')).toEqual(publicProductCopy('en'));
    expect(publicOfferCopy('es', 10)).toEqual(publicOfferCopy('en', 10));
  });
});
