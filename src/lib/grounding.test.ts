import { describe, it, expect } from 'vitest';
import { normalizeClaims, checkEvidence, summarize, type GroundedClaim, normalizeOmissions, checkOmissions, isInconclusive } from './grounding';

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
    const out = checkEvidence([claim()], { transcript });
    expect(out[0].status).toBe('supported');
  });

  it('demotes a claim whose quote was invented', () => {
    // The worst output this feature can produce is a fabrication wearing a
    // verification badge: a claim marked supported on the strength of a quote
    // that is not in the source.
    const out = checkEvidence([claim({ evidence: 'the patient denied any chest pain' })], { transcript });
    expect(out[0].status).toBe('unsupported');
    expect(out[0].evidence).toBe('');
  });

  it('demotes a supported claim that quoted nothing at all', () => {
    const out = checkEvidence([claim({ evidence: '' })], { transcript });
    expect(out[0].status).toBe('unsupported');
  });

  it('tolerates reflowed whitespace, case and smart quotes', () => {
    // A model quoting accurately still reflows line breaks, and rejecting
    // correct quotes for cosmetic reasons would turn every supported claim
    // into a false flag — which trains the clinician to ignore the panel.
    const out = checkEvidence(
      [claim({ evidence: 'I  have\n been   HAVING chest pain' })],
      { transcript },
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
      { transcript },
    );
    expect(out.map((c) => c.status)).toEqual(['unsupported', 'contradicted']);
    // The warning stands, but the words nobody said are gone and the panel is
    // told the citation could not be checked.
    expect(out[1].evidence).toBe('');
    expect(out[1].evidenceVerified).toBe(false);
  });

  it('matches chart-derived claims against the chart, not only the transcript', () => {
    const out = checkEvidence(
      [claim({ status: 'chart', evidence: 'metformin 500mg BID' })],
      { transcript, chart: 'Current Medications: metformin 500mg BID' },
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
    expect(s).toEqual({ total: 5, contradicted: 1, unsupported: 1, chart: 1, supported: 2, omissions: 0, clean: false });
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

describe('normalizeOmissions', () => {
  it('accepts the documented response shape', () => {
    const out = normalizeOmissions({
      omissions: [{ summary: 'Penicillin allergy discussed.', quote: 'penicillin brings me out in hives', category: 'allergy' }],
    });
    expect(out).toEqual([
      { summary: 'Penicillin allergy discussed.', quote: 'penicillin brings me out in hives', category: 'allergy' },
    ]);
  });

  it('drops an omission with no quote, because nothing can verify it', () => {
    // A summary alone cannot be checked against the transcript, and an
    // unverifiable assertion that an allergy is missing is exactly the output
    // this must never produce.
    expect(normalizeOmissions({ omissions: [{ summary: 'Allergy missing.', category: 'allergy' }] })).toEqual([]);
  });

  it('drops an omission with no summary', () => {
    expect(normalizeOmissions({ omissions: [{ quote: 'some words', category: 'other' }] })).toEqual([]);
  });

  it('falls back to the "other" category rather than dropping the omission', () => {
    const out = normalizeOmissions({ omissions: [{ summary: 's', quote: 'q', category: 'invented' }] });
    expect(out[0].category).toBe('other');
  });

  it('accepts a bare array as well as the wrapped object', () => {
    expect(normalizeOmissions([{ summary: 's', quote: 'q', category: 'symptom' }])).toHaveLength(1);
  });

  it('survives the shapes a model actually returns when it goes wrong', () => {
    expect(normalizeOmissions(null)).toEqual([]);
    expect(normalizeOmissions('nope')).toEqual([]);
    expect(normalizeOmissions({ omissions: 'nope' })).toEqual([]);
    expect(normalizeOmissions({ omissions: [null, 3, 'x'] })).toEqual([]);
  });

  it('caps a runaway response', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ summary: `s${i}`, quote: `q${i}`, category: 'other' }));
    expect(normalizeOmissions({ omissions: many }).length).toBeLessThanOrEqual(12);
  });
});

describe('checkOmissions', () => {
  const transcript = 'Patient says penicillin brings me out in hives. Blood pressure was 150 over 95.';

  it('keeps an omission whose quote really is in the transcript', () => {
    const kept = checkOmissions(
      [{ summary: 'Penicillin allergy.', quote: 'penicillin brings me out in hives', category: 'allergy' }],
      transcript,
    );
    expect(kept).toHaveLength(1);
  });

  it('drops an omission whose quote was invented', () => {
    // A fabricated omission is worse than a missed one: it sends the clinician
    // hunting the transcript for something nobody said.
    const kept = checkOmissions(
      [{ summary: 'Sulfa allergy.', quote: 'allergic to sulfa drugs', category: 'allergy' }],
      transcript,
    );
    expect(kept).toEqual([]);
  });

  it('tolerates reflowed whitespace and smart quotes, as claim evidence does', () => {
    const kept = checkOmissions(
      [{ summary: 'BP.', quote: 'Blood   pressure was\n150 over 95', category: 'measurement' }],
      transcript,
    );
    expect(kept).toHaveLength(1);
  });
});

/**
 * Synthetic clinical fixtures. Every string here is invented — no real
 * encounter, patient or clinician appears in this file, which is the same rule
 * the pilot metrics follow.
 *
 * These exercise the categories where transcription and generation errors
 * actually land, rather than the parser's edge cases covered above.
 */
describe('clinical categories the check exists for', () => {
  it('treats a negation as an assertion needing its own evidence', () => {
    // "No chest pain" is a claim about what was discussed. If absence was never
    // discussed, the note asserting it is unsupported — the model returning
    // supported with a quote that is not there must still be demoted.
    const checked = checkEvidence([{ text: 'Denies chest pain.', section: 'subjective', status: 'supported', evidence: 'no chest pain' }], { transcript: 'Patient reports a cough and a sore throat for three days.' });
    expect(checked[0].status).toBe('unsupported');
    expect(checked[0].evidence).toBe('');
  });

  it('keeps a negation that was genuinely discussed', () => {
    const checked = checkEvidence([{ text: 'Denies chest pain.', section: 'subjective', status: 'supported', evidence: 'no chest pain at all' }], { transcript: 'Any chest pain? No chest pain at all, doctor.' });
    expect(checked[0].status).toBe('supported');
  });

  it('demotes a dose that does not appear in the transcript', () => {
    const checked = checkEvidence([{ text: 'Metformin 1000 mg twice daily.', section: 'plan', status: 'supported', evidence: 'metformin 1000 milligrams twice a day' }], { transcript: 'We will start metformin 500 milligrams twice a day.' });
    expect(checked[0].status).toBe('unsupported');
  });

  it('keeps a dose quoted accurately', () => {
    const checked = checkEvidence([{ text: 'Metformin 500 mg BD.', section: 'plan', status: 'supported', evidence: 'metformin 500 milligrams twice a day' }], { transcript: 'We will start metformin 500 milligrams twice a day.' });
    expect(checked[0].status).toBe('supported');
  });

  it('demotes a vital sign the transcript does not contain', () => {
    const checked = checkEvidence([{ text: 'BP 120/80.', section: 'objective', status: 'supported', evidence: 'blood pressure 120 over 80' }], { transcript: 'Blood pressure today was 150 over 95.' });
    expect(checked[0].status).toBe('unsupported');
  });

  it('accepts an allergy traced to the chart rather than the transcript', () => {
    // Chart-derived content is correct even though it was never said aloud.
    // Without this the panel would flag every allergy line in every note.
    const checked = checkEvidence(
      [{ text: 'Allergic to penicillin.', section: 'subjective', status: 'chart', evidence: 'Allergies: penicillin' }],
      { transcript: 'Transcript with no allergy discussion.', chart: 'Allergies: penicillin' },
    );
    expect(checked[0].status).toBe('chart');

    // The separation is the point: the same quote present only in the
    // TRANSCRIPT must not satisfy a claim that says it came from the chart.
    const crossed = checkEvidence(
      [{ text: 'Allergic to penicillin.', section: 'subjective', status: 'chart', evidence: 'Allergies: penicillin' }],
      { transcript: 'Allergies: penicillin', chart: '' },
    );
    expect(crossed[0].status).toBe('unsupported');
  });

  it('reports a note as not clean when an allergy was discussed but not written', () => {
    const summary = summarize(
      [{ text: 'Cough for three days.', section: 'subjective', status: 'supported', evidence: 'cough for three days' }],
      [{ summary: 'Penicillin allergy discussed.', quote: 'penicillin brings me out in hives', category: 'allergy' }],
    );
    expect(summary.omissions).toBe(1);
    // Every claim in the note is supported, and the note is still not clean.
    // That is the whole point of checking the second direction.
    expect(summary.clean).toBe(false);
  });

  it('is clean when the note is grounded and nothing significant was left out', () => {
    const summary = summarize(
      [{ text: 'Cough for three days.', section: 'subjective', status: 'supported', evidence: 'cough for three days' }],
      [],
    );
    expect(summary.clean).toBe(true);
  });
});

describe('isInconclusive', () => {
  const one = [{ text: 't', section: 'subjective' as const, status: 'supported' as const, evidence: 'e' }];

  it('is inconclusive when a note with content produced no claims', () => {
    // The dangerous case: the model returned nothing usable and the panel
    // previously rendered that as "All assertions trace to the transcript".
    expect(isInconclusive({ claims: [] }, 'Patient seen for cough.', [])).toBe(true);
  });

  it('is inconclusive when the response is malformed', () => {
    expect(isInconclusive(null, 'A note.', [])).toBe(true);
    expect(isInconclusive('not json', 'A note.', [])).toBe(true);
    expect(isInconclusive({ nonsense: true }, 'A note.', [])).toBe(true);
  });

  it('is not inconclusive when claims came back', () => {
    expect(isInconclusive({ claims: [{}] }, 'A note.', one)).toBe(false);
  });

  it('is not inconclusive for an genuinely empty note', () => {
    // Nothing to audit is an honest zero.
    expect(isInconclusive({ claims: [] }, '   ', [])).toBe(false);
  });
});

describe('evidence quotes must be substantial', () => {
  const transcript = 'Patient reports pain in the right knee after a fall on Tuesday.';

  it('rejects a one-word quote that matches by coincidence', () => {
    // "pain" appears in most consultations. Matching on it verifies nothing.
    const out = checkEvidence(
      [{ text: 'Knee pain.', section: 'subjective', status: 'supported', evidence: 'pain' }],
      { transcript },
    );
    expect(out[0].status).toBe('unsupported');
  });

  it('keeps a short but specific clinical quote', () => {
    const out = checkEvidence(
      [{ text: 'Right knee.', section: 'objective', status: 'supported', evidence: 'right knee' }],
      { transcript },
    );
    // Two words but 10 characters — below the word floor, above the character
    // floor, and unambiguous. Rejecting it would make the check noisy.
    expect(out[0].status).toBe('supported');
  });
});
