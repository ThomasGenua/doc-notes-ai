import { describe, it, expect } from 'vitest';
import {
  addendaBlocks,
  carriesAddenda,
  filedCopyState,
  type NoteAddendum,
} from './addenda';

const at = (iso: string): Date => new Date(iso);
const iso = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ');

const addendum = (over: Partial<NoteAddendum> & { id: string; createdAt: Date }): NoteAddendum => ({
  body: 'Dose corrected to 2.5 mg.',
  reason: 'Transcription error',
  ...over,
});

describe('filedCopyState', () => {
  it('reports a note that was never confirmed', () => {
    expect(filedCopyState(null, []).status).toBe('never-filed');
    expect(filedCopyState(undefined, []).status).toBe('never-filed');
  });

  it('reports a confirmed note with no corrections as current', () => {
    const state = filedCopyState(at('2026-03-04T10:00:00Z'), []);
    expect(state.status).toBe('current');
  });

  it('reports a correction written after the handoff as amended', () => {
    // The case the whole feature exists for: the EMR holds a document that
    // predates the correction, and nothing used to notice.
    const state = filedCopyState(at('2026-03-04T10:00:00Z'), [
      addendum({ id: 'a1', createdAt: at('2026-03-04T14:00:00Z') }),
    ]);

    expect(state.status).toBe('amended');
    if (state.status !== 'amended') throw new Error('unreachable');
    expect(state.since.map((a) => a.id)).toEqual(['a1']);
  });

  it('does not count a correction written before the handoff', () => {
    // It was in the document that was filed, so it is not a reason to file
    // again.
    const state = filedCopyState(at('2026-03-04T10:00:00Z'), [
      addendum({ id: 'earlier', createdAt: at('2026-03-04T09:00:00Z') }),
    ]);
    expect(state.status).toBe('current');
  });

  it('counts only the corrections that came after, when there are both', () => {
    const state = filedCopyState(at('2026-03-04T10:00:00Z'), [
      addendum({ id: 'before', createdAt: at('2026-03-04T09:00:00Z') }),
      addendum({ id: 'after-2', createdAt: at('2026-03-05T09:00:00Z') }),
      addendum({ id: 'after-1', createdAt: at('2026-03-04T11:00:00Z') }),
    ]);

    expect(state.status).toBe('amended');
    if (state.status !== 'amended') throw new Error('unreachable');
    // Chronological, so "the filed copy predates these" reads in order.
    expect(state.since.map((a) => a.id)).toEqual(['after-1', 'after-2']);
  });

  it('treats a tie as amended rather than current', () => {
    // Asymmetric costs: a stale copy reported as current leaves a wrong
    // document in the system of record; a current copy reported as amended
    // costs one unnecessary re-file.
    const same = at('2026-03-04T10:00:00Z');
    expect(filedCopyState(same, [addendum({ id: 'tie', createdAt: same })]).status).toBe('amended');
  });

  it('treats an unusable confirmation date as never filed', () => {
    expect(filedCopyState(new Date('not a date'), []).status).toBe('never-filed');
  });
});

describe('carriesAddenda', () => {
  it('carries them on the documents that are the clinical note', () => {
    expect(carriesAddenda('clinical-summary')).toBe(true);
    expect(carriesAddenda('soap-note')).toBe(true);
    // A specialist reading a corrected note needs the correction.
    expect(carriesAddenda('referral-letter')).toBe(true);
  });

  it('keeps them out of a work or school note', () => {
    // That template exists to confirm attendance without clinical detail. An
    // addendum reading "corrected dose" would put exactly what it excludes in
    // front of an employer.
    expect(carriesAddenda('work-school-note')).toBe(false);
  });

  it('keeps them out of patient-facing documents', () => {
    // Addendum bodies are clinical shorthand addressed to another clinician.
    expect(carriesAddenda('patient-summary')).toBe(false);
    expect(carriesAddenda('after-visit-summary')).toBe(false);
    expect(carriesAddenda('medication-plan')).toBe(false);
  });
});

describe('addendaBlocks', () => {
  const addenda = [
    addendum({ id: 'b', createdAt: at('2026-03-05T09:00:00Z'), body: 'Second correction.' }),
    addendum({ id: 'a', createdAt: at('2026-03-04T11:00:00Z'), body: 'First correction.' }),
  ];

  it('renders them oldest first, numbered and dated', () => {
    const blocks = addendaBlocks(addenda, iso);

    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.heading).toBe('Addendum 1 — 2026-03-04 11:00');
    expect(blocks[0]!.body).toContain('First correction.');
    expect(blocks[1]!.heading).toBe('Addendum 2 — 2026-03-05 09:00');
  });

  it('carries the reason for the correction', () => {
    // Required by the schema and by anyone auditing the record later. A
    // correction with no stated reason is the thing a regulator asks about.
    const blocks = addendaBlocks(addenda, iso);
    expect(blocks[0]!.body).toContain('Reason for correction: Transcription error');
  });

  it('does not merge them into one block', () => {
    // Each correction stands on its own with its own timestamp, so a reader
    // can tell what was known when.
    const blocks = addendaBlocks(addenda, iso);
    expect(blocks[0]!.body).not.toContain('Second correction.');
  });

  it('returns nothing when there are none', () => {
    expect(addendaBlocks([], iso)).toEqual([]);
  });
});
