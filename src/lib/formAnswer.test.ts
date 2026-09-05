import { describe, it, expect } from 'vitest';
import {
  acceptAnswer,
  acceptsRegeneration,
  approvalIsIntact,
  editAnswer,
  emptyAnswer,
  isClinicianAuthored,
  isUnanswered,
  rejectAnswer,
  unresolvedRequired,
  type FieldAnswer,
} from './formAnswer';
import { parseTemplateFields, type FormTemplate, type FormTemplateField } from './formTemplate';

const factual: FormTemplateField = {
  id: 'diagnosis',
  label: 'Diagnosis',
  type: 'text',
  required: true,
  answerKind: 'factual',
};
const judgment: FormTemplateField = {
  id: 'fitness',
  label: 'Fit for work?',
  type: 'choice',
  options: ['Yes', 'No', 'With modifications'],
  required: true,
  answerKind: 'judgment',
};

function suggested(over: Partial<FieldAnswer> = {}): FieldAnswer {
  return {
    ...emptyAnswer(factual),
    state: 'suggested',
    proposed: 'Type 2 diabetes mellitus',
    value: 'Type 2 diabetes mellitus',
    ...over,
  };
}

describe('a judgment field is never a model’s to answer', () => {
  it('opens as the clinician’s own and says why', () => {
    const answer = emptyAnswer(judgment);
    expect(answer.state).toBe('clinician');
    expect(answer.limitation).toMatch(/your judgement/i);
    expect(isClinicianAuthored(answer)).toBe(true);
  });

  it('cannot be moved into an accepted model suggestion', () => {
    // acceptAnswer only promotes `suggested`, and a judgment field never
    // reaches that state — so there is no path by which a model's answer to
    // "fit for work?" becomes an accepted one.
    const answer = emptyAnswer(judgment);
    expect(acceptAnswer(answer)).toEqual(answer);
  });

  it('is not offered for regeneration', () => {
    expect(acceptsRegeneration(emptyAnswer(judgment))).toBe(false);
  });
});

describe('a factual field starts unanswered, not blank-and-fine', () => {
  it('opens as needs-info', () => {
    // "The record does not say" is a finding, and often the honest thing to
    // put on the form. It is not the same as an empty box.
    expect(emptyAnswer(factual).state).toBe('needs-info');
    expect(isUnanswered(emptyAnswer(factual))).toBe(true);
  });
});

describe('accept, edit and reject', () => {
  it('accepting takes the proposal as the answer', () => {
    const accepted = acceptAnswer(suggested());
    expect(accepted.state).toBe('accepted');
    expect(accepted.value).toBe('Type 2 diabetes mellitus');
  });

  it('editing keeps the proposal so the change stays showable', () => {
    const edited = editAnswer(suggested(), 'Type 2 diabetes mellitus, diet controlled');
    expect(edited.state).toBe('edited');
    expect(edited.proposed).toBe('Type 2 diabetes mellitus');
    expect(isClinicianAuthored(edited)).toBe(true);
  });

  it('rejecting leaves the field visibly blank rather than quietly filled', () => {
    const rejected = rejectAnswer(suggested());
    expect(rejected.state).toBe('rejected');
    expect(rejected.value).toBe('');
    expect(isUnanswered(rejected)).toBe(true);
  });

  it('never accepts a conflict on the clinician’s behalf', () => {
    // The silent resolution this module exists to prevent: two notes with
    // different doses, and the software picking one.
    const conflicted = suggested({ state: 'conflict', value: '' });
    expect(acceptAnswer(conflicted)).toEqual(conflicted);
  });
});

describe('approval survives only what it described', () => {
  it('an edit drops the approval on that field', () => {
    const approved = suggested({ state: 'accepted', approvedAt: '2026-09-05T10:00:00Z' });
    expect(editAnswer(approved, 'something else').approvedAt).toBeNull();
  });

  it('a rejection drops it too', () => {
    const approved = suggested({ state: 'accepted', approvedAt: '2026-09-05T10:00:00Z' });
    expect(rejectAnswer(approved).approvedAt).toBeNull();
  });

  it('the document is approved only while every answered field still is', () => {
    const stamped = suggested({ state: 'accepted', approvedAt: '2026-09-05T10:00:00Z' });
    expect(approvalIsIntact({ a: stamped })).toBe(true);
    expect(approvalIsIntact({ a: stamped, b: suggested() })).toBe(false);
    // An unanswered field does not need a stamp; it is not claiming anything.
    expect(approvalIsIntact({ a: stamped, b: emptyAnswer(factual) })).toBe(true);
  });

  it('an empty draft is not approved', () => {
    expect(approvalIsIntact({})).toBe(false);
  });
});

describe('regeneration preserves what a person decided', () => {
  it.each([
    ['suggested', true],
    ['needs-info', true],
    ['accepted', false],
    ['edited', false],
    ['clinician', false],
    ['rejected', false],
    ['conflict', false],
  ] as const)('%s accepts regeneration: %s', (state, expected) => {
    expect(acceptsRegeneration(suggested({ state }))).toBe(expected);
  });
});

describe('unresolvedRequired', () => {
  const template: FormTemplate = {
    id: 't', name: 'T', description: '', version: 1, fields: [factual, judgment,
      { id: 'optional', label: 'Notes', type: 'textarea', required: false, answerKind: 'factual' }],
  };

  it('names every required field that would go out blank', () => {
    const unresolved = unresolvedRequired(template, {
      diagnosis: emptyAnswer(factual),
      fitness: emptyAnswer(judgment),
    });
    expect(unresolved.map((f) => f.id)).toEqual(['diagnosis', 'fitness']);
  });

  it('does not count an optional field', () => {
    const unresolved = unresolvedRequired(template, {
      diagnosis: suggested({ state: 'accepted' }),
      fitness: { ...emptyAnswer(judgment), value: 'With modifications' },
    });
    expect(unresolved).toEqual([]);
  });

  it('counts a rejected field, because rejecting does not answer it', () => {
    const unresolved = unresolvedRequired(template, {
      diagnosis: rejectAnswer(suggested()),
      fitness: { ...emptyAnswer(judgment), value: 'Yes' },
    });
    expect(unresolved.map((f) => f.id)).toEqual(['diagnosis']);
  });
});

describe('parseTemplateFields', () => {
  it('treats a field with no declared answerKind as judgment', () => {
    // The safe direction. A judgment field wrongly marked factual is a model
    // answering "fit for work?" from a medication list; the reverse merely
    // means a clinician types something themselves.
    const [field] = parseTemplateFields([{ id: 'a', label: 'Prognosis', type: 'text' }]);
    expect(field?.answerKind).toBe('judgment');
  });

  it('keeps a field of a type it cannot draft, as text', () => {
    // Dropping it would make the form quietly ask less than the real one.
    const [field] = parseTemplateFields([
      { id: 'a', label: 'Signature', type: 'signature', answerKind: 'factual' },
    ]);
    expect(field?.type).toBe('text');
  });

  it('drops the builder’s section headings, which are not fields', () => {
    expect(parseTemplateFields([{ id: 'h', label: 'Part A', type: 'section' }])).toEqual([]);
  });

  it('demotes a choice field with no options to free text', () => {
    const [field] = parseTemplateFields([
      { id: 'a', label: 'Status', type: 'choice', options: [], answerKind: 'factual' },
    ]);
    expect(field?.type).toBe('text');
  });

  it('ignores duplicates and unusable entries rather than throwing', () => {
    const fields = parseTemplateFields([
      { id: 'a', label: 'A', type: 'text', answerKind: 'factual' },
      { id: 'a', label: 'Repeat', type: 'text' },
      { id: '', label: 'No id', type: 'text' },
      null,
      'nonsense',
    ]);
    expect(fields.map((f) => f.id)).toEqual(['a']);
  });
});
