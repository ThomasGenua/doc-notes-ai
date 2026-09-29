import { describe, expect, it } from 'vitest';
import { noteExcerpt, noteKind } from './timelineNotes';

describe('what a note is on the timeline', () => {
  it('is signed when the database says so', () => {
    expect(noteKind({ status: 'approved', signed_at: '2026-05-01T00:00:00Z' })).toBe('signed');
    expect(noteKind({ status: 'approved' })).toBe('signed');
    expect(noteKind({ status: 'draft', signed_at: '2026-05-01T00:00:00Z' })).toBe('signed');
  });

  it('is rejected when the clinician rejected the draft', () => {
    expect(noteKind({ status: 'rejected' })).toBe('rejected');
  });

  it('is an unsigned draft in every other state, including a status nobody has heard of', () => {
    for (const status of ['draft', 'soap_pending', 'transcript_pending', 'pending_review', 'mystery', null, undefined]) {
      expect(noteKind({ status }), String(status)).toBe('draft');
    }
  });
});

describe('the excerpt', () => {
  it('is the start of the note text on one line', () => {
    expect(noteExcerpt('Cough for a week.\n\nLungs clear.')).toBe('Cough for a week. Lungs clear.');
  });

  it('drops headings and emphasis marks', () => {
    expect(noteExcerpt('## Subjective\n**Cough** for a week')).toBe('Subjective Cough for a week');
  });

  it('cuts a long note at a word with an ellipsis', () => {
    const long = 'word '.repeat(100);
    const out = noteExcerpt(long, 40)!;
    expect(out.length).toBeLessThanOrEqual(41);
    expect(out.endsWith('…')).toBe(true);
    expect(out).not.toMatch(/wor…$/);
  });

  it('is null when there is no text', () => {
    expect(noteExcerpt('   \n ')).toBeNull();
    expect(noteExcerpt(null)).toBeNull();
    expect(noteExcerpt(undefined)).toBeNull();
  });
});
