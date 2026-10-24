import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkProposal, isSubstantialExcerpt, normalizeForMatch } from './evidence.js';
import type { ResolvedSource } from './sources.js';

const note: ResolvedSource = {
  id: 'note-1',
  kind: 'note',
  label: 'Clinical note',
  sourceDate: '2026-03-12T09:00:00.000Z',
  version: 3,
  signed: true,
  content:
    'Assessment:\nType 2 diabetes mellitus, diet controlled. Metformin 500 mg twice daily was stopped in January.\nThe patient reports her ankle has been sore since the weekend.',
  unreadableReason: null,
};

const chart: ResolvedSource = {
  id: 'pat-1',
  kind: 'chart',
  label: 'Structured chart',
  sourceDate: '2026-04-01T09:00:00.000Z',
  version: null,
  signed: false,
  content: 'Recorded allergies: penicillin\nMedication list as last recorded: ramipril 5 mg',
  unreadableReason: null,
};

const SOURCES = [note, chart];
const FIELDS = new Set(['diagnosis', 'medications']);

const proposal = (over: Record<string, unknown> = {}) => ({
  fieldId: 'diagnosis',
  value: 'Type 2 diabetes mellitus',
  evidence: [
    { sourceId: 'note-1', excerpt: 'Type 2 diabetes mellitus, diet controlled', origin: 'clinician-note' },
  ],
  ...over,
});

describe('a proposal must name a field the prompt was given', () => {
  it('keeps one for a factual field', () => {
    assert.equal(checkProposal(proposal(), SOURCES, FIELDS)?.fieldId, 'diagnosis');
  });

  it('discards one for a field id the model invented', () => {
    assert.equal(checkProposal(proposal({ fieldId: 'made-up' }), SOURCES, FIELDS), null);
  });

  it('discards one for a judgment field, which is never in the allowed set', () => {
    // Judgment fields are not sent for drafting at all. If a proposal for one
    // comes back anyway, it is discarded rather than shown.
    assert.equal(checkProposal(proposal({ fieldId: 'fitness' }), SOURCES, FIELDS), null);
  });
});

describe('evidence must be findable in the record it names', () => {
  it('accepts a verbatim quotation', () => {
    const checked = checkProposal(proposal(), SOURCES, FIELDS)!;
    assert.equal(checked.value, 'Type 2 diabetes mellitus');
    assert.equal(checked.evidence.length, 1);
    assert.equal(checked.evidence[0]!.sourceVersion, 3);
    assert.equal(checked.evidence[0]!.sourceDate, '2026-03-12T09:00:00.000Z');
  });

  it('accepts a quotation that differs only in whitespace and punctuation', () => {
    const checked = checkProposal(
      proposal({
        evidence: [{ sourceId: 'note-1', excerpt: 'type 2 diabetes mellitus,\n  diet controlled.' }],
      }),
      SOURCES,
      FIELDS,
    )!;
    assert.equal(checked.evidence.length, 1);
  });

  it('refuses a record that was not selected', () => {
    // The model cannot cite a note it was never given, and nothing downstream
    // should resolve that id into a real record.
    const checked = checkProposal(
      proposal({ evidence: [{ sourceId: 'note-99', excerpt: 'Type 2 diabetes mellitus, diet controlled' }] }),
      SOURCES,
      FIELDS,
    )!;
    assert.equal(checked.value, '');
    assert.match(checked.rejected.join(' '), /was not selected/);
  });

  it('refuses words that are not in the record it names', () => {
    // The convincing failure: right source, wrong words. A clinician reading
    // "Source: note of 12 March" moves on.
    const checked = checkProposal(
      proposal({ evidence: [{ sourceId: 'note-1', excerpt: 'severe diabetic retinopathy noted' }] }),
      SOURCES,
      FIELDS,
    )!;
    assert.equal(checked.value, '');
    assert.match(checked.rejected.join(' '), /not found in/);
  });

  it('refuses a quotation short enough to match by accident', () => {
    const checked = checkProposal(
      proposal({ evidence: [{ sourceId: 'note-1', excerpt: 'the' }] }),
      SOURCES,
      FIELDS,
    )!;
    assert.equal(checked.value, '');
    assert.match(checked.rejected.join(' '), /too short/);
  });

  it('leaves the field unanswered rather than warning about it', () => {
    // Text on a screen is what gets accepted. A fabricated answer shown with a
    // caveat is still a fabricated answer in front of the clinician.
    const checked = checkProposal(
      proposal({ evidence: [{ sourceId: 'note-1', excerpt: 'invented finding entirely' }] }),
      SOURCES,
      FIELDS,
    )!;
    assert.equal(checked.value, '');
    assert.equal(checked.evidence.length, 0);
    assert.match(checked.limitation ?? '', /could not be traced/);
  });

  it('says the record is silent when nothing was cited at all', () => {
    const checked = checkProposal(proposal({ evidence: [] }), SOURCES, FIELDS)!;
    assert.equal(checked.value, '');
    assert.match(checked.limitation ?? '', /do not answer this/);
  });
});

describe('attribution', () => {
  it('keeps the origin the model gave when it is one this app knows', () => {
    const checked = checkProposal(
      proposal({
        evidence: [
          {
            sourceId: 'note-1',
            excerpt: 'The patient reports her ankle has been sore since the weekend',
            origin: 'patient-reported',
          },
        ],
      }),
      SOURCES,
      FIELDS,
    )!;
    // "The patient reports" and "I found" are different claims on a form.
    assert.equal(checked.evidence[0]!.origin, 'patient-reported');
  });

  it('falls back to what the source is, rather than guessing, for an unknown label', () => {
    const checked = checkProposal(
      proposal({
        fieldId: 'medications',
        evidence: [{ sourceId: 'pat-1', excerpt: 'Medication list as last recorded: ramipril 5 mg', origin: 'hearsay' }],
      }),
      SOURCES,
      FIELDS,
    )!;
    assert.equal(checked.evidence[0]!.origin, 'structured-chart');
  });
});

describe('conflicts', () => {
  const conflicting: ResolvedSource = {
    ...note,
    id: 'note-2',
    label: 'Later note',
    sourceDate: '2026-05-01T09:00:00.000Z',
    content: 'Metformin 850 mg twice daily, continuing.',
  };

  it('keeps a disagreement whose both sides are quoted accurately', () => {
    const checked = checkProposal(
      {
        fieldId: 'medications',
        value: '',
        evidence: [],
        conflict: {
          summary: 'The two notes give different metformin doses.',
          statements: [
            { text: 'Metformin 500 mg twice daily was stopped in January', sourceId: 'note-1' },
            { text: 'Metformin 850 mg twice daily, continuing', sourceId: 'note-2' },
          ],
        },
      },
      [note, conflicting],
      FIELDS,
    )!;
    assert.equal(checked.conflict?.statements.length, 2);
    assert.equal(checked.conflict?.statements[0]!.sourceDate, '2026-03-12T09:00:00.000Z');
    assert.equal(checked.conflict?.statements[1]!.sourceDate, '2026-05-01T09:00:00.000Z');
  });

  it('drops a conflict whose second side cannot be verified', () => {
    // One surviving statement is not a disagreement, and presenting it as one
    // would ask the clinician to resolve nothing.
    const checked = checkProposal(
      {
        fieldId: 'medications',
        value: '',
        evidence: [],
        conflict: {
          summary: 'Doses differ.',
          statements: [
            { text: 'Metformin 500 mg twice daily was stopped in January', sourceId: 'note-1' },
            { text: 'Metformin 1000 mg daily', sourceId: 'note-2' },
          ],
        },
      },
      [note, conflicting],
      FIELDS,
    )!;
    assert.equal(checked.conflict, null);
    assert.match(checked.rejected.join(' '), /conflicting statement was not found/);
  });
});

describe('normalizeForMatch', () => {
  it('collapses case, quotes and punctuation', () => {
    assert.equal(normalizeForMatch('  Metformin, 500 MG —  twice daily. '), 'metformin 500 mg twice daily');
  });

  it('counts words for substantiality', () => {
    assert.equal(isSubstantialExcerpt('one two three'), false);
    assert.equal(isSubstantialExcerpt('one two three four'), true);
  });
});
