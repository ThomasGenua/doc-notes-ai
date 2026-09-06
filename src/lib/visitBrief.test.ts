import { describe, it, expect } from 'vitest';
import {
  canOpenSource, describeAge, groupChanges, isCurrentRequest, parseVisitBrief, requestToken,
} from './visitBrief';

const source = {
  id: 'lab-1', type: 'lab-result', clinicalDate: '2026-04-20T00:00:00.000Z',
  recordedAt: '2026-04-22T00:00:00.000Z', version: null, excerpt: 'HbA1c 58 mmol/mol',
};
const change = { kind: 'result-new', summary: 'HbA1c: 58 mmol/mol', sources: [source], conflict: false };
const response = {
  brief: 'One new result.', cached: true, generated_at: '2026-06-01T09:00:00.000Z',
  changes: [change], coverage: [{ category: 'Results', available: true }],
  window: { from: '2026-03-01T00:00:00.000Z', to: '2026-06-01T00:00:00.000Z', fromEncounterId: 'a1' },
  prior: { id: 'a1', scheduledAt: '2026-03-01T00:00:00.000Z', note: { id: 'n1', assessment: 'T2DM', plan: 'Metformin' } },
  stale: false, staleReason: '',
};

describe('parseVisitBrief', () => {
  it('reads a well-formed response', () => {
    const brief = parseVisitBrief(response)!;
    expect(brief.changes).toHaveLength(1);
    expect(brief.changes[0]!.sources[0]!.clinicalDate).toBe('2026-04-20T00:00:00.000Z');
    expect(brief.changes[0]!.sources[0]!.recordedAt).toBe('2026-04-22T00:00:00.000Z');
    expect(brief.prior?.note?.plan).toBe('Metformin');
    expect(brief.window.from).toBe('2026-03-01T00:00:00.000Z');
  });

  it('drops a source with no id, because that is not a citation', () => {
    // Shown as one, a fabricated line would get the look of a traceable one.
    const brief = parseVisitBrief({
      ...response,
      changes: [{ ...change, sources: [{ ...source, id: '' }] }],
    })!;
    expect(brief.changes).toEqual([]);
  });

  it('drops a change with no surviving source rather than showing it as a fact', () => {
    const brief = parseVisitBrief({ ...response, changes: [{ ...change, sources: [] }] })!;
    expect(brief.changes).toEqual([]);
  });

  it('drops a change of a kind it does not know', () => {
    const brief = parseVisitBrief({ ...response, changes: [{ ...change, kind: 'diagnosis-suggested' }] })!;
    expect(brief.changes).toEqual([]);
  });

  it('returns nothing for a response with no brief text', () => {
    expect(parseVisitBrief({ ...response, brief: '' })).toBeNull();
    expect(parseVisitBrief(null)).toBeNull();
    expect(parseVisitBrief('nonsense')).toBeNull();
  });

  it('keeps a null clinical date null instead of inventing one', () => {
    const brief = parseVisitBrief({
      ...response,
      changes: [{ ...change, sources: [{ ...source, clinicalDate: null }] }],
    })!;
    expect(brief.changes[0]!.sources[0]!.clinicalDate).toBeNull();
  });

  it('carries staleness through', () => {
    const brief = parseVisitBrief({ ...response, stale: true, staleReason: '1 new record' })!;
    expect(brief.stale).toBe(true);
    expect(brief.staleReason).toBe('1 new record');
  });
});

describe('groupChanges', () => {
  it('puts disagreements first and omits empty groups', () => {
    const grouped = groupChanges([
      { ...change, kind: 'result-new' },
      { ...change, kind: 'conflict', conflict: true, summary: 'Two doses' },
    ]);
    expect(grouped.map((g) => g.label)).toEqual(['Sources disagree', 'New results']);
  });
});

describe('describeAge', () => {
  const now = new Date('2026-06-01T12:00:00.000Z');
  it.each([
    ['2026-06-01T11:59:40.000Z', 'just now'],
    ['2026-06-01T11:30:00.000Z', '30 min ago'],
    ['2026-06-01T09:00:00.000Z', '3 h ago'],
    ['2026-05-25T12:00:00.000Z', '7 days ago'],
    [null, 'age unknown'],
  ])('%s → %s', (at, expected) => {
    expect(describeAge(at, now)).toBe(expected);
  });
});

describe('late responses', () => {
  it('a response is applied only if it is the latest request', () => {
    // A slow response for the previous patient landing in the current
    // patient's dialog is the wrong chart under the right name.
    const first = requestToken('appt-A', 1);
    const second = requestToken('appt-B', 2);
    expect(isCurrentRequest(first, second)).toBe(false);
    expect(isCurrentRequest(second, second)).toBe(true);
  });

  it('a second click on the same appointment supersedes the first', () => {
    expect(isCurrentRequest(requestToken('appt-A', 1), requestToken('appt-A', 2))).toBe(false);
  });
});

describe('canOpenSource', () => {
  it('opens notes in place and shows everything else as a reference', () => {
    expect(canOpenSource({ ...source, type: 'clinical-note' })).toBe(true);
    expect(canOpenSource(source)).toBe(false);
  });
});
