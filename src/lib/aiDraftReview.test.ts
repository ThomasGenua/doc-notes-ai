// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmAiDraftReview, withScribeConsentLine } from './aiDraftReview';
afterEach(() => vi.restoreAllMocks());
describe('AI draft review and consent text', () => {
  it('keeps signed and manual copies unchanged', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(confirmAiDraftReview(true, true)).toBe(true);
    expect(confirmAiDraftReview(false, false)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });
  it('does not duplicate consent on regeneration and preserves clinician edits', () => {
    const prior = 'PLAN: synthetic plan\n\nAI scribe consent: Patient and guardian consented.';
    const regenerated = withScribeConsentLine(withScribeConsentLine('PLAN: revised plan'), prior);
    expect(regenerated.match(/AI scribe consent:/g)).toHaveLength(1);
    expect(regenerated).toContain('Patient and guardian consented.');
  });
});
