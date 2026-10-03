import { describe, expect, it } from 'vitest';
import {
  audioLinkForQuote,
  estimateCopy,
  indexMatches,
  progressCopy,
  transcriptHash,
  type IndexEstimate,
  type ListeningIndex,
} from './audioReviewIndex';

/**
 * What the screen may claim about a link, decided next to the transcript.
 *
 * The index is the server's; these are the rules that keep a shortcut honest
 * once it arrives: a quote links only when it is unambiguous in both the
 * transcript and the index, and it links to a sentence-level span only when
 * the provider measured one — never to a position inferred from text.
 */

const quote = 'Patient reports persistent cough';
const base: ListeningIndex = {
  id: 'idx-1',
  noteId: 'note-1',
  audioPath: 'phys/rec.wav',
  transcriptHash: 'h1',
  model: 'openai/gpt-4o-mini-transcribe',
  timing: 'segment',
  status: 'complete',
  totalSegments: 2,
  completedSegments: 2,
  segments: [
    { index: 0, start: 0, end: 60, text: 'Good morning. How are you today?', provider: null },
    { index: 1, start: 60, end: 120, text: `${quote} for three weeks.`, provider: null },
  ],
  requestsMade: 2,
  audioSecondsSent: 120,
  failure: null,
  updatedAt: '2026-09-22T00:00:00Z',
  completedAt: '2026-09-22T00:00:00Z',
  reused: false,
  resumedFrom: 0,
};
const transcript = `Good morning. How are you today? ${quote} for three weeks.`;

describe('which index counts', () => {
  it('is only the complete one for exactly this recording and transcript version', () => {
    expect(indexMatches(base, 'phys/rec.wav', 'h1')).toBe(true);
    expect(indexMatches(base, 'phys/other.wav', 'h1')).toBe(false);
    expect(indexMatches(base, 'phys/rec.wav', 'h2')).toBe(false);
    expect(indexMatches({ ...base, status: 'building' }, 'phys/rec.wav', 'h1')).toBe(false);
    expect(indexMatches(null, 'phys/rec.wav', 'h1')).toBe(false);
  });

  it('hashes the transcript as displayed, so an edit is a different version', async () => {
    const a = await transcriptHash(transcript);
    const b = await transcriptHash(`${transcript} `);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).not.toBe(a);
    expect(await transcriptHash(transcript)).toBe(a);
  });
});

describe('what a quote may link to', () => {
  it('links an exact, unique quote to its measured minute', () => {
    expect(audioLinkForQuote(base, 'phys/rec.wav', 'h1', transcript, quote)).toEqual({ start: 60, end: 120, timing: 'segment' });
  });

  it('offers nothing for short, absent, ambiguous or cross-index quotes', () => {
    expect(audioLinkForQuote(base, 'phys/rec.wav', 'h1', transcript, 'cough')).toBeNull();
    expect(audioLinkForQuote(base, 'phys/rec.wav', 'h1', transcript, 'not in the transcript at all')).toBeNull();
    expect(audioLinkForQuote(base, 'phys/rec.wav', 'h1', `${transcript} ${quote}`, quote)).toBeNull();
    const twice = { ...base, segments: [base.segments[0]!, base.segments[1]!, { ...base.segments[1]!, index: 2, start: 120, end: 180 }] };
    expect(audioLinkForQuote(twice, 'phys/rec.wav', 'h1', transcript, quote)).toBeNull();
  });

  it('offers nothing from an index for another recording or transcript', () => {
    expect(audioLinkForQuote(base, 'phys/other.wav', 'h1', transcript, quote)).toBeNull();
    expect(audioLinkForQuote(base, 'phys/rec.wav', 'h2', transcript, quote)).toBeNull();
  });

  it('narrows to the provider’s span only when the provider measured one', () => {
    const provided: ListeningIndex = {
      ...base,
      timing: 'provider-segment',
      segments: [
        base.segments[0]!,
        {
          ...base.segments[1]!,
          provider: [
            { start: 60, end: 71.5, text: 'Um, so.' },
            { start: 71.5, end: 78.2, text: `${quote} for three weeks.` },
          ],
        },
      ],
    };
    expect(audioLinkForQuote(provided, 'phys/rec.wav', 'h1', transcript, quote)).toEqual({ start: 71.5, end: 78.2, timing: 'provider-segment' });
    // The model said 'segment' but a segment happens to carry spans: not
    // trusted. The claim is the index's timing, not the presence of numbers.
    const contradictory = { ...provided, timing: 'segment' as const };
    expect(audioLinkForQuote(contradictory, 'phys/rec.wav', 'h1', transcript, quote)).toEqual({ start: 60, end: 120, timing: 'segment' });
    // Two provider spans contain the quote: back to the minute.
    const doubled = { ...provided, segments: [provided.segments[0]!, { ...provided.segments[1]!, provider: [...provided.segments[1]!.provider!, { start: 80, end: 85, text: quote }] }] };
    expect(audioLinkForQuote(doubled, 'phys/rec.wav', 'h1', transcript, quote)).toEqual({ start: 60, end: 120, timing: 'segment' });
  });

  it('falls back to the measured minute for invalid provider spans from legacy rows', () => {
    const outside: ListeningIndex = {
      ...base,
      timing: 'provider-segment',
      segments: [base.segments[0]!, { ...base.segments[1]!, provider: [{ start: 40, end: 130, text: `${quote} for three weeks.` }] }],
    };
    expect(audioLinkForQuote(outside, 'phys/rec.wav', 'h1', transcript, quote)).toEqual({ start: 60, end: 120, timing: 'segment' });
  });
});

describe('what is said before and during a build', () => {
  const estimate: IndexEstimate = {
    audioSeconds: 150,
    segments: 3,
    requests: 3,
    model: 'openai/gpt-4o-mini-transcribe',
    timing: 'segment',
    usdPerMinute: null,
    estimatedUsd: null,
    exceedsLimit: false,
    durationKnown: true,
    existing: null,
  };

  it('says the cost is not shown rather than showing nothing', () => {
    const { template, params } = estimateCopy(estimate);
    expect(template).toMatch(/not free/);
    expect(params).toEqual({ requests: 3, minutes: 2.5 });
  });

  it('shows the cost at the configured rate, rounded up', () => {
    const { template, params } = estimateCopy({ ...estimate, usdPerMinute: 0.006, estimatedUsd: 0.02 });
    expect(template).toMatch(/configured/);
    expect(params).toMatchObject({ requests: 3, cost: '0.02', rate: '0.006' });
  });

  it('counts only what a resume still has to send', () => {
    const { params } = estimateCopy({ ...estimate, existing: { ...base, status: 'cancelled', completedSegments: 2, totalSegments: 3 } });
    expect(params.requests).toBe(1);
    expect(params.minutes).toBe(0.5);
    const priced = estimateCopy({ ...estimate, usdPerMinute: 0.01, estimatedUsd: 0.03, existing: { ...base, status: 'cancelled', completedSegments: 2, totalSegments: 3 } });
    expect(priced.params.cost).toBe('0.01');
  });

  it('says no requests are needed when a finished index exists', () => {
    expect(estimateCopy({ ...estimate, existing: base }).template).toMatch(/No requests are needed/);
  });

  it('says where a build resumed from', () => {
    expect(progressCopy({ ...base, status: 'building', completedSegments: 2, totalSegments: 3, resumedFrom: 2 }).params).toEqual({ current: 3, total: 3, done: 2 });
    expect(progressCopy({ ...base, status: 'building', completedSegments: 0, totalSegments: 3 }).template).not.toMatch(/resumed/);
  });
});
