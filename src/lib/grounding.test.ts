import { describe, it, expect } from 'vitest';
import { normalizeClaims, checkEvidence, summarize, type GroundedClaim } from './grounding';

const claim = (over: Partial<GroundedClaim> = {}): GroundedClaim => ({
  text: 'Patient reports chest pain',
  section: 'subjective',
  status: 'supported',
  evidence: 'I have been having chest pain',
  ...over,
});

describe('normalizeClaims', () => {
  it('accepts the documented response shape', () => {
    const out = normalizeClaims({
      claims: [{ text: 'BP 140/90', section: 'objective', status: 'supported', evidence: 'BP was 140 over 90' }],
    });
    expect(out).toEqual([
      { text: 'BP 140/90', section: 'objective', status: 'supported', evidence: 'BP was 140 over 90' },
    ]);
  });

  it('sorts worst first, so the panel opens on what matters', () => {
    const out = normalizeClaims({
      claims: [
        { text: 'a', section: 'plan', status: 'supported', evidence: 'x' },
        { text: 'b', section: 'plan', status: 'unsupported', evidence: '' },
        { text: 'c', section: 'plan', status: 'contradicted', evidence: 'y' },
        { text: 'd', section: 'plan', status: 'chart', evidence: 'z' },
      ],
    });
    expect(out.map((c) => c.status)).toEqual(['contradicted', 'unsupported', 'chart', 'supported']);
  });

  it('drops a claim with an unrecognised status rather than defaulting it', () => {
    // Defaulting to 'supported' would hide a real finding behind a parse bug;
    // defaulting to 'unsupported' would invent one.
    const out = normalizeClaims({ claims: [{ text: 'a', section: 'plan', status: 'probably-fine' }] });
    expect(out).toEqual([]);
  });

  it('falls back to the "other" section but keeps the claim', () => {
    // The section is presentational; the status is the finding. Losing a
    // contradicted claim because the model wrote an odd section name would be
    // the wrong trade.
    const out = normalizeClaims({ claims: [{ text: 'a', section: 'vitals', status: 'contradicted', evidence: 'x' }] });
    expect(out[0].section).toBe('other');
    expect(out[0].status).toBe('contradicted');
  });

  it('survives the shapes a model actually returns when it goes wrong', () => {
    expect(normalizeClaims(null)).toEqual([]);
    expect(normalizeClaims({})).toEqual([]);
    expect(normalizeClaims({ claims: 'none' })).toEqual([]);
    expect(normalizeClaims({ claims: [null, 42, 'text'] })).toEqual([]);
    expect(normalizeClaims({ claims: [{ status: 'supported' }] })).toEqual([]);
  });

  it('accepts a bare array as well as the wrapped object', () => {
    const out = normalizeClaims([{ text: 'a', section: 'plan', status: 'unsupported', evidence: '' }]);
    expect(out).toHaveLength(1);
  });

  it('caps a runaway response', () => {
    const many = Array.from({ length: 500 }, (_, i) => ({
      text: `claim ${i}`, section: 'plan', status: 'supported', evidence: 'x',
    }));
    expect(normalizeClaims({ claims: many })).toHaveLength(200);
  });
});

describe('checkEvidence', () => {
  const transcript = 'Doctor: what brings you in? Patient: I have been having chest pain since Tuesday.';

  it('keeps a claim whose quote really is in the transcript', () => {
    const out = checkEvidence([claim()], transcript);
    expect(out[0].status).toBe('supported');
  });

  it('demotes a claim whose quote was invented', () => {
    // The worst output this feature can produce is a fabrication wearing a
    // verification badge: a claim marked supported on the strength of a quote
    // that is not in the source.
    const out = checkEvidence([claim({ evidence: 'the patient denied any chest pain' })], transcript);
    expect(out[0].status).toBe('unsupported');
    expect(out[0].evidence).toBe('');
  });

  it('demotes a supported claim that quoted nothing at all', () => {
    const out = checkEvidence([claim({ evidence: '' })], transcript);
    expect(out[0].status).toBe('unsupported');
  });

  it('tolerates reflowed whitespace, case and smart quotes', () => {
    // A model quoting accurately still reflows line breaks, and rejecting
    // correct quotes for cosmetic reasons would turn every supported claim
    // into a false flag — which trains the clinician to ignore the panel.
    const out = checkEvidence(
      [claim({ evidence: 'I  have\n been   HAVING chest pain' })],
      transcript,
    );
    expect(out[0].status).toBe('supported');
  });

  it('leaves unsupported and contradicted claims alone', () => {
    const out = checkEvidence(
      [
        claim({ status: 'unsupported', evidence: '' }),
        // Not demoted on a quoting technicality: it is already a "look at this"
        // flag and it is the most serious finding the check produces.
        claim({ status: 'contradicted', evidence: 'a quote that is not present' }),
      ],
      transcript,
    );
    expect(out.map((c) => c.status)).toEqual(['unsupported', 'contradicted']);
  });

  it('matches chart-derived claims against the chart, not only the transcript', () => {
    const sources = `${transcript}\n\nCHART: Current Medications: metformin 500mg BID`;
    const out = checkEvidence(
      [claim({ status: 'chart', evidence: 'metformin 500mg BID' })],
      sources,
    );
    expect(out[0].status).toBe('chart');
  });
});

describe('summarize', () => {
  it('counts each status', () => {
    const s = summarize([
      claim({ status: 'contradicted' }),
      claim({ status: 'unsupported' }),
      claim({ status: 'chart' }),
      claim({ status: 'supported' }),
      claim({ status: 'supported' }),
    ]);
    expect(s).toEqual({ total: 5, contradicted: 1, unsupported: 1, chart: 1, supported: 2, clean: false });
  });

  it('does not call a note clean while an unsupported assertion stands', () => {
    // An unsupported assertion in a note that is about to be signed is the
    // finding this whole feature exists for — "no contradictions" is not the
    // bar.
    expect(summarize([claim({ status: 'unsupported', evidence: '' })]).clean).toBe(false);
  });

  it('is clean when everything traces to the transcript or the chart', () => {
    expect(summarize([claim(), claim({ status: 'chart' })]).clean).toBe(true);
  });

  it('treats an empty result as clean', () => {
    expect(summarize([]).clean).toBe(true);
  });
});
