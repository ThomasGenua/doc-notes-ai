import { describe, it, expect } from 'vitest';
import { buildReviewSources, snapshotOf, snapshotStillCurrent, sourceProvenance } from './reviewSources';
import { locateQuote } from './sourceLocator';
import type { NoteSupplement } from './noteSupplement';

const supplement = (over: Partial<NoteSupplement> & { id: string; body: string }): NoteSupplement => ({
  kind: 'finding',
  targetSection: null,
  createdAt: new Date('2026-03-04T15:00:00Z'),
  appliedAt: new Date('2026-03-04T15:01:00Z'),
  ...over,
});

const iso = (d: Date) => d.toISOString().slice(0, 10);

describe('buildReviewSources', () => {
  it('keeps the transcript, chart and each accepted supplement apart', () => {
    const sources = buildReviewSources({
      transcript: 'Patient reports right knee pain.',
      chart: 'Allergies: penicillin.',
      supplements: [supplement({ id: 's1', body: 'Chest clear on examination.' })],
    });

    expect(sources.map((s) => s.id)).toEqual(['transcript', 'supplement:s1', 'chart']);
    expect(sources.map((s) => s.kind)).toEqual(['transcript', 'supplement', 'chart']);
  });

  it('does not admit an instruction as a source', () => {
    // The distinction the supplement feature exists for: "say the chest was
    // clear" must never become evidence that the chest was clear.
    const sources = buildReviewSources({
      transcript: 'Transcript body.',
      supplements: [
        supplement({ id: 'i1', body: 'Move the differential into the plan.', kind: 'instruction' }),
      ],
    });
    expect(sources.map((s) => s.id)).toEqual(['transcript']);
  });

  it('does not admit a supplement the clinician never accepted', () => {
    const sources = buildReviewSources({
      transcript: 'Transcript body.',
      supplements: [supplement({ id: 'p1', body: 'Pending dictation.', appliedAt: null })],
    });
    expect(sources.map((s) => s.id)).toEqual(['transcript']);
  });

  it('omits a source with no text rather than listing it empty', () => {
    const sources = buildReviewSources({ transcript: 'Transcript body.', chart: '   ' });
    expect(sources.map((s) => s.id)).toEqual(['transcript']);
  });

  it('carries the date a supplement was dictated', () => {
    const [, second] = buildReviewSources({
      transcript: 'Transcript body.',
      supplements: [
        supplement({ id: 's1', body: 'Chest clear.', createdAt: new Date('2026-03-04T15:00:00Z') }),
      ],
      clinicianName: 'Dr Okafor',
    });
    expect(second!.recordedAt?.toISOString()).toBe('2026-03-04T15:00:00.000Z');
    expect(second!.author).toBe('Dr Okafor');
  });

  it('names the section a supplement was directed at', () => {
    const [, second] = buildReviewSources({
      transcript: 'Transcript body.',
      supplements: [supplement({ id: 's1', body: 'Chest clear.', targetSection: 'Objective' })],
    });
    expect(second!.label).toContain('Objective');
  });

  it('orders supplements by when they were dictated', () => {
    const sources = buildReviewSources({
      transcript: 'Transcript body.',
      supplements: [
        supplement({ id: 'late', body: 'Second addition.', createdAt: new Date('2026-03-04T16:00:00Z') }),
        supplement({ id: 'early', body: 'First addition.', createdAt: new Date('2026-03-04T15:00:00Z') }),
      ],
    });
    expect(sources.map((s) => s.id)).toEqual(['transcript', 'supplement:early', 'supplement:late']);
  });

  it('gives no date for the chart rather than inventing one', () => {
    // The chart block is assembled from live rows when the check runs, so it
    // has no date of its own. Stamping today's would be a fabricated
    // provenance on the one source a reader is most likely to trust.
    const sources = buildReviewSources({ transcript: 'Body.', chart: 'Allergies: none known.' });
    const chart = sources.find((s) => s.kind === 'chart')!;
    expect(chart.recordedAt).toBeNull();
    expect(sourceProvenance(chart, iso)).toBe('No recorded date or author');
  });

  it('attributes a supplement quote to the supplement, not the transcript', () => {
    // The end-to-end reason this module exists. composeSources glues the two
    // together for the model; separated here, the quote lands where it came
    // from.
    const sources = buildReviewSources({
      transcript: 'Doctor: I will examine you now.',
      supplements: [supplement({ id: 's1', body: 'Chest was clear with no added sounds.' })],
    });

    const match = locateQuote('Chest was clear with no added sounds', sources);
    expect(match.sourceId).toBe('supplement:s1');
  });
});

describe('sourceProvenance', () => {
  it('translates the patient role without translating clinician names or source text', () => {
    const source = buildReviewSources({transcript:'',intake:{intakeId:'intake',submittedAt:'2026-10-12T12:00:00Z',answers:{concerns:'Original patient words'}}})[0];
    expect(sourceProvenance(source,iso,key=>key==='Patient'?'Paciente':key)).toBe('2026-10-12 · Paciente');
    expect(source.text).toBe('Original patient words');
  });
  it('reads out date, author and version when they are known', () => {
    const line = sourceProvenance(
      {
        id: 'x',
        kind: 'supplement',
        label: 'Addition',
        text: 'body',
        recordedAt: new Date('2026-03-04T15:00:00Z'),
        author: 'Dr Okafor',
        version: '2',
      },
      iso,
    );
    expect(line).toBe('2026-03-04 · Dr Okafor · version 2');
  });
});

describe('snapshotOf / snapshotStillCurrent', () => {
  const base = {
    patientId: 'patient-1',
    encounterId: 'note-1',
    note: 'Subjective\nRight knee pain.',
    sources: buildReviewSources({ transcript: 'Right knee pain since Tuesday.' }),
  };

  it('matches itself', () => {
    expect(snapshotStillCurrent(snapshotOf(base), snapshotOf(base))).toBe(true);
  });

  it('changes when a single word of the note changes', () => {
    const edited = { ...base, note: 'Subjective\nLeft knee pain.' };
    expect(snapshotStillCurrent(snapshotOf(base), snapshotOf(edited))).toBe(false);
  });

  it('changes when the patient changes', () => {
    const other = { ...base, patientId: 'patient-2' };
    expect(snapshotStillCurrent(snapshotOf(base), snapshotOf(other))).toBe(false);
  });

  it('changes when the encounter changes even for the same patient', () => {
    // Two visits on one day is the case this exists for.
    const other = { ...base, encounterId: 'note-2' };
    expect(snapshotStillCurrent(snapshotOf(base), snapshotOf(other))).toBe(false);
  });

  it('changes when the transcript is replaced', () => {
    const other = {
      ...base,
      sources: buildReviewSources({ transcript: 'A completely different consultation entirely.' }),
    };
    expect(snapshotStillCurrent(snapshotOf(base), snapshotOf(other))).toBe(false);
  });

  it('rejects same-length source edits under unchanged record IDs', () => {
    const original = {...base,sources:buildReviewSources({transcript:'',intake:{intakeId:'report',submittedAt:'2026-10-12T12:00:00Z',answers:{concerns:'right knee pain'}}})};
    const changed = {...original,sources:original.sources.map(s=>({...s,text:'right hand pain'}))};
    expect(original.sources[0].text.length).toBe(changed.sources[0].text.length);
    expect(snapshotStillCurrent(snapshotOf(original),snapshotOf(changed))).toBe(false);
  });

  it('changes when a supplement is accepted', () => {
    const other = {
      ...base,
      sources: buildReviewSources({
        transcript: 'Right knee pain since Tuesday.',
        supplements: [
          {
            id: 's1',
            body: 'Chest clear.',
            kind: 'finding' as const,
            targetSection: null,
            createdAt: new Date('2026-03-04T15:00:00Z'),
            appliedAt: new Date('2026-03-04T15:01:00Z'),
          },
        ],
      }),
    };
    expect(snapshotStillCurrent(snapshotOf(base), snapshotOf(other))).toBe(false);
  });

  it('is unchanged by anything that does not affect what was checked', () => {
    // The same inputs built twice must compare equal, or every response would
    // be discarded as stale and the panel would never show a result.
    const rebuilt = {
      ...base,
      sources: buildReviewSources({ transcript: 'Right knee pain since Tuesday.' }),
    };
    expect(snapshotStillCurrent(snapshotOf(base), snapshotOf(rebuilt))).toBe(true);
  });
});
