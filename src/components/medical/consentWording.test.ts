import { describe, it, expect, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/lib/api/client', () => ({ recordTelehealthDisclosure: async () => ({ recorded: true }) }));

const { consentWording } = await import('./VideoVisitRoomView');

/**
 * What a telehealth consent record claims.
 *
 * This is a document a college or a privacy commissioner may read back years
 * later, so what it asserts has to be true at the time it was written. The
 * previous version was fixed text — "consented to the use of a third-party
 * video platform" — which made no distinction between a contracted provider and
 * the public bridge, and the checkbox beside it went further and told the
 * patient the platform would not record them. That is not knowable about a
 * service nobody has an agreement with, and a false assurance in a consent
 * record is worse than no assurance.
 */
describe('consentWording', () => {
  it('names the bridge the encounter actually ran on', () => {
    // "A third-party video platform" is not something a patient can
    // meaningfully consent to, and not something anyone can audit later.
    expect(consentWording('video.clinic.example')).toContain('video.clinic.example');
    expect(consentWording('meet.jit.si')).toContain('meet.jit.si');
  });

  it('says the public bridge is under no agreement, in the record itself', () => {
    const text = consentWording('meet.jit.si');
    expect(text).toMatch(/no data-processing agreement/i);
  });

  it('does not make that claim about a configured private bridge', () => {
    // Asserting the absence of an agreement for a deployment that has one would
    // be its own untruth, in the opposite direction.
    expect(consentWording('video.clinic.example')).not.toMatch(/no data-processing agreement/i);
  });

  it('never claims the platform does not record the encounter', () => {
    // The claim that was removed. Nothing here may reintroduce it for any
    // bridge: it is unknowable for the public one and unverified for the rest.
    for (const bridge of ['meet.jit.si', 'video.clinic.example']) {
      expect(consentWording(bridge)).not.toMatch(/not be recorded|will not record/i);
    }
  });

  it('still records that consent was attested rather than signed', () => {
    // Verbal consent witnessed by the clinician is a different thing from a
    // patient signature, and the record has to say which it was.
    expect(consentWording('meet.jit.si')).toMatch(/attested by the treating clinician/i);
  });
});
