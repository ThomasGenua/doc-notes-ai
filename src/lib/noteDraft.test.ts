import { describe, it, expect } from 'vitest';
import {
  describeSaveState,
  draftIsStale,
  draftsDiffer,
  noteDraftFields,
  isDraftWorthRestoring,
  settleSaveState,
  shouldAutosave,
  type StoredDraft,
} from './noteDraft';

it('normalizes missing database text without trimming genuine edits', () => {
  expect(noteDraftFields({ notes: null })).toEqual({ chiefComplaint: '', notes: '', transcript: '' });
  expect(noteDraftFields({ notes: '  reviewed\n' }).notes).toBe('  reviewed\n');
});

const NOTE = {
  chiefComplaint: 'Shoulder pain',
  notes: 'SUBJECTIVE: two weeks of pain',
  transcript: 'It has been hurting since Tuesday.',
};

function draft(over: Partial<StoredDraft> = {}): StoredDraft {
  return {
    noteId: 'note-1',
    baseVersion: 3,
    updatedAt: '2026-09-02T11:00:00Z',
    ...NOTE,
    ...over,
  };
}

describe('when the editor writes a draft', () => {
  const base = {
    noteId: 'note-1',
    locked: false,
    isNew: false,
    saving: false,
    dirty: true,
  };

  it('writes once there is something unsaved', () => {
    expect(shouldAutosave(base)).toBe(true);
  });

  it('writes nothing when nothing has changed', () => {
    expect(shouldAutosave({ ...base, dirty: false })).toBe(false);
  });

  it('does not touch a signed note', () => {
    // The lock is the lock. A timer must not be the thing that writes to an
    // immutable record.
    expect(shouldAutosave({ ...base, locked: true })).toBe(false);
  });

  it('does not create a note that the clinician has not saved', () => {
    // A draft hangs off a note row. Autosaving a new one would mean creating
    // the note first, which is a decision rather than a timer's business.
    expect(shouldAutosave({ ...base, isNew: true, noteId: null })).toBe(false);
  });

  it('does not start a second write over the first', () => {
    expect(shouldAutosave({ ...base, saving: true })).toBe(false);
  });
});

describe('comparing text', () => {
  it.each(['chiefComplaint', 'notes', 'transcript'] as const)(
    'notices a change to %s',
    (field) => {
      expect(draftsDiffer(NOTE, { ...NOTE, [field]: 'something else' })).toBe(true);
    },
  );

  it('reports no change when every field matches', () => {
    expect(draftsDiffer(NOTE, { ...NOTE })).toBe(false);
  });
});

describe('what is worth offering back', () => {
  it('offers a draft that says something the note does not', () => {
    expect(isDraftWorthRestoring(draft({ notes: 'edited during review' }), NOTE)).toBe(true);
  });

  it('does not offer a draft identical to the note', () => {
    // It was saved through, or written and undone. Asking the clinician to
    // choose between two identical texts teaches them to dismiss the prompt
    // unread, which is how the one that mattered gets dismissed too.
    expect(isDraftWorthRestoring(draft(), NOTE)).toBe(false);
  });
});

describe('when the note moved underneath the draft', () => {
  it('notices a note saved from somewhere else', () => {
    expect(draftIsStale(draft({ baseVersion: 3 }), 5)).toBe(true);
  });

  it('is content when the note is where the draft left it', () => {
    expect(draftIsStale(draft({ baseVersion: 3 }), 3)).toBe(false);
  });

  it('does not claim staleness it cannot establish', () => {
    // An older draft carries no base version. Guessing "stale" would push the
    // clinician towards discarding real work on no evidence.
    expect(draftIsStale(draft({ baseVersion: null }), 5)).toBe(false);
    expect(draftIsStale(draft({ baseVersion: 3 }), null)).toBe(false);
  });
});

describe('what the clinician is told', () => {
  it('says plainly that unsaved text would be lost', () => {
    // Not "save failed": the text is still on screen, and what the clinician
    // needs to know is that it would not survive the tab closing.
    expect(describeSaveState('failed')).toMatch(/would be lost/i);
  });

  it('says nothing when there is nothing to say', () => {
    expect(describeSaveState('clean')).toBe('');
  });

  it.each([
    ['unsaved', /unsaved/i],
    ['saving', /saving/i],
    ['saved', /saved/i],
  ] as const)('describes %s', (state, pattern) => {
    expect(describeSaveState(state)).toMatch(pattern);
  });
});


describe('settling the save indicator', () => {
  it('clears "unsaved" once nothing differs from what was saved', () => {
    // A difference seen on the first render after a note opens is gone on the
    // next; nothing else ever cleared it.
    expect(settleSaveState('unsaved', false)).toBe('clean');
  });

  it('keeps "unsaved" while the form still differs', () => {
    expect(settleSaveState('unsaved', true)).toBe('unsaved');
  });

  it('leaves every other state alone', () => {
    for (const state of ['clean', 'saving', 'saved', 'failed'] as const) {
      expect(settleSaveState(state, false)).toBe(state);
      expect(settleSaveState(state, true)).toBe(state);
    }
  });
});
