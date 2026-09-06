import { describe, it, expect } from 'vitest';
import { renderFormDocument, wrap } from './formDocument';
import { emptyAnswer, editAnswer, acceptAnswer, rejectAnswer, type FieldAnswer } from './formAnswer';
import type { FormTemplate, FormTemplateField } from './formTemplate';

const diagnosis: FormTemplateField = {
  id: 'diagnosis', label: 'Primary condition', type: 'text', required: true,
  answerKind: 'factual', section: 'Part A',
};
const fitness: FormTemplateField = {
  id: 'fitness', label: 'Capacity for work', type: 'choice', options: ['Fit', 'Not fit'],
  required: true, answerKind: 'judgment', section: 'Part B',
};

const template: FormTemplate = {
  id: 't', name: 'Northmoor Capacity Statement (FICTIONAL DEMONSTRATION FORM)',
  description: '', version: 3, fields: [diagnosis, fitness],
};

const suggested = (value: string): FieldAnswer => ({
  ...emptyAnswer(diagnosis), state: 'suggested', proposed: value, value,
});

describe('a draft says so, unmissably', () => {
  const document = renderFormDocument(template, { diagnosis: suggested('T2DM') }, {
    patientLabel: 'Ada Okoye', approvedAt: null,
  });

  it('opens and closes with the draft warning', () => {
    // A draft that announces itself only in a footer is a draft somebody
    // prints the top of.
    expect(document.split('\n')[0]).toMatch(/DRAFT — NOT APPROVED/);
    expect(document.trimEnd().split('\n').at(-1)).toMatch(/DRAFT — NOT APPROVED/);
  });

  it('says it is not approved rather than leaving the line blank', () => {
    expect(document).toMatch(/Approved: not yet approved/);
  });

  it('does not print an unreviewed suggestion as an answer', () => {
    // The model's words are on screen as a suggestion, dashed border and
    // all. On the document there is no border: the text would read as the
    // clinician's. So it is shown as not answered, and says why.
    expect(document).not.toMatch(/^\s+T2DM$/m);
    expect(document).toMatch(/NOT ANSWERED — a drafted suggestion was never reviewed/);
  });
});

describe('an approved document', () => {
  const approvedAt = '2026-09-05T11:30:00.000Z';
  const answers = {
    diagnosis: { ...acceptAnswer(suggested('Type 2 diabetes mellitus')), approvedAt },
    fitness: { ...editAnswer(emptyAnswer(fitness), 'Fit with adjustments'), approvedAt },
  };
  const document = renderFormDocument(template, answers, { patientLabel: 'Ada Okoye', approvedAt });

  it('carries no draft warning', () => {
    expect(document).not.toMatch(/DRAFT/);
  });

  it('states the approval time as the approval, not as a source date', () => {
    // Conflating a source date with an attestation date would misdate the
    // thing the clinician is standing behind.
    expect(document).toMatch(/Approved by the clinician: 2026-09-05T11:30:00\.000Z/);
  });

  it('names the template version, so the shape answered is recoverable', () => {
    expect(document).toMatch(/Template version 3/);
  });

  it('identifies the patient', () => {
    expect(document).toMatch(/Patient: Ada Okoye/);
  });

  it('marks what the clinician wrote as theirs', () => {
    // On a form that carries a signature, who wrote a sentence is part of
    // what is being attested.
    const fitnessBlock = document.slice(document.indexOf('Capacity for work'));
    expect(fitnessBlock).toMatch(/\(written by the clinician\)/);
  });

  it('does not mark an accepted suggestion as clinician-written', () => {
    const block = document.slice(document.indexOf('Primary condition'), document.indexOf('PART B'));
    expect(block).not.toMatch(/written by the clinician/);
  });

  it('never claims the document was sent', () => {
    expect(document).toMatch(/Generation is not submission/);
    expect(document).not.toMatch(/\bsubmitted\b|\bfiled to\b|\bsent to\b/);
  });
});

describe('unanswered fields stay visible', () => {
  it('shows a required field that was never answered', () => {
    // Dropping it would let the form read as complete, and a reader has no way
    // to know the question was asked.
    const document = renderFormDocument(template, {
      diagnosis: emptyAnswer(diagnosis), fitness: emptyAnswer(fitness),
    }, { patientLabel: 'Ada Okoye', approvedAt: null });
    expect(document).toMatch(/Primary condition \*/);
    expect(document).toMatch(/NOT ANSWERED/);
  });

  it('says which kind of unanswered it is', () => {
    const conflicted: FieldAnswer = { ...emptyAnswer(diagnosis), state: 'conflict' };
    const document = renderFormDocument(template, { diagnosis: conflicted }, {
      patientLabel: 'A', approvedAt: null,
    });
    expect(document).toMatch(/the records disagree and the clinician has not resolved it/);
  });

  it('distinguishes a rejected suggestion from a silent record', () => {
    const document = renderFormDocument(template, { diagnosis: rejectAnswer(suggested('X')) }, {
      patientLabel: 'A', approvedAt: null,
    });
    expect(document).toMatch(/the suggested answer was rejected/);
  });

  it('carries the reason the records could not answer it', () => {
    const needs: FieldAnswer = {
      ...emptyAnswer(diagnosis), limitation: 'No record gives a date.',
    };
    const document = renderFormDocument(template, { diagnosis: needs }, {
      patientLabel: 'A', approvedAt: null,
    });
    expect(document).toMatch(/No record gives a date\./);
  });
});

describe('long and awkward answers', () => {
  it('wraps rather than truncating', () => {
    const long = 'word '.repeat(80).trim();
    const document = renderFormDocument(template, { diagnosis: editAnswer(emptyAnswer(diagnosis), long) }, {
      patientLabel: 'A', approvedAt: null,
    });
    const words = document.split(/\s+/).filter((w) => w === 'word').length;
    expect(words).toBe(80);
    for (const line of document.split('\n')) expect(line.length).toBeLessThanOrEqual(80);
  });

  it('hard-breaks a token longer than the column instead of dropping its tail', () => {
    // A URL or an identifier is a real thing to find in a clinical field.
    const token = 'A'.repeat(200);
    expect(wrap(token, 72).join('')).toBe(token);
  });

  it('keeps paragraph breaks', () => {
    expect(wrap('first\n\nsecond', 72)).toEqual(['first', '', 'second']);
  });

  it('renders clinical characters without mangling them', () => {
    const text = 'Metformin 850 mg — “as tolerated” <8.5 mmol/L; ↑ dose & review';
    const document = renderFormDocument(template, { diagnosis: editAnswer(emptyAnswer(diagnosis), text) }, {
      patientLabel: 'A', approvedAt: null,
    });
    expect(document).toContain('850 mg');
    expect(document).toContain('<8.5 mmol/L');
    expect(document).toContain('↑ dose & review');
  });
});
