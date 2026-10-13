import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ResolvedSource } from '../../forms/sources.js';
let applyMedicationChanges: typeof import('./medications.js').applyMedicationChanges;
let medicationChange: typeof import('./medications.js').medicationChange;
let requireTransition: typeof import('./results.js').requireTransition;
let digest: typeof import('./shared.js').digest;
let verifyEvidence: typeof import('./sources.js').verifyEvidence;
let intakeAnswers: typeof import('./intake.js').intakeAnswers;
let intakeSelection: typeof import('./intake.js').intakeSelection;
let formatIntakePrompt: typeof import('./intake.js').formatIntakePrompt;
before(async () => {
  // These modules import db.ts, which validates the environment at import, and
  // the API server job runs with none. Nothing here opens a connection.
  process.env.DATABASE_URL ??= 'postgres://user:pw@localhost:5432/db';
  process.env.JWT_SIGNING_KEY ??= 'a-signing-key-that-is-at-least-32-bytes-long';
  ({ applyMedicationChanges, medicationChange } = await import('./medications.js'));
  ({ requireTransition } = await import('./results.js'));
  ({ digest } = await import('./shared.js'));
  ({ verifyEvidence } = await import('./sources.js'));
  ({ intakeAnswers, intakeSelection, formatIntakePrompt } = await import('./intake.js'));
});
describe('connected clinical workflow invariants', () => {
  it('hashes database JSON and request JSON consistently regardless of key order', () => {
    assert.equal(digest({ b: { c: 3, a: 2 }, a: 1 }), digest({ a: 1, b: { a: 2, c: 3 } }));
  });
  it('applies only explicitly selected medication-summary changes', () => {
    assert.deepEqual(applyMedicationChanges(['Drug A 5 mg', 'Drug B 10 mg'], [{ action: 'change', before: 'Drug A 5 mg', after: 'Drug A 2 mg', quote: 'Drug A changed to 2 mg.' }]), ['Drug A 2 mg', 'Drug B 10 mg']);
    assert.deepEqual(applyMedicationChanges(['Drug A 5 mg'], []), ['Drug A 5 mg']);
  });
  it('refuses stale, duplicate and structurally inconsistent medication proposals', () => {
    const proposal = { action: 'stop' as const, before: 'Drug A 5 mg', after: null, quote: 'Stop Drug A 5 mg.' };
    assert.throws(() => applyMedicationChanges([], [proposal]), /current chart/);
    assert.throws(() => applyMedicationChanges(['Drug A 5 mg'], [proposal, proposal]), /duplicated/);
    assert.equal(medicationChange.safeParse({ ...proposal, after: 'Drug B' }).success, false);
    assert.throws(() => applyMedicationChanges(['Drug A'], [{ action: 'add', before: null, after: 'drug a', quote: 'Patient takes drug a.' }]), /duplicate/);
  });
  it('does not permit skipping review, communication, a follow-up date or a completion outcome', () => {
    assert.throws(() => requireTransition('received', 'completed', 'No further action', 'Called today', null), /preceding/);
    assert.throws(() => requireTransition('reviewed', 'communicated', '', '', null), /how and when/);
    assert.throws(() => requireTransition('communicated', 'follow_up', 'Book follow-up', 'Called today', null), /due date/);
    assert.throws(() => requireTransition('follow_up', 'completed', '', 'Called today', null), /plan/);
    assert.doesNotThrow(() => requireTransition('communicated', 'completed', 'No further action documented', 'Discussed today', null));
    assert.throws(() => requireTransition('completed', 'reviewed', '', '', null), /preceding/);
  });
  it('requires unique verbatim source passages and derives document page numbers', () => {
    const source: ResolvedSource = { id: randomUUID(), kind: 'document', label: 'Synthetic letter', sourceDate: '2026-10-01', version: 1, signed: false, unreadableReason: null,
      content: '[Page 1; OCR; clinician reviewed]\nBackground only.\n[Page 2; OCR; clinician reviewed]\nRepeat assessment in six weeks.' };
    const refs = verifyEvidence([{ sourceId: source.id, quote: 'Repeat assessment in six weeks.' }], [source]); assert.equal(refs[0]!.page, '2');
    assert.throws(() => verifyEvidence([{ sourceId: source.id, quote: 'Repeat assessment tomorrow.' }], [source]), /missing or ambiguous/);
    assert.throws(() => verifyEvidence([{ sourceId: randomUUID(), quote: 'Repeat assessment in six weeks.' }], [source]), /missing or ambiguous/);
    assert.throws(() => verifyEvidence([{ sourceId: source.id, quote: 'Background only.' }], [{ ...source, content: 'Background only. Background only.' }]), /ambiguous/);
  });
  it('requires bounded patient intake, exact field names and one appointment binding', () => {
    const answers = { concerns: 'Synthetic concern', timeline: '', medications: '', allergies: '', changes: '', questions: '' };
    assert.equal(intakeAnswers.safeParse(answers).success, true);
    assert.equal(intakeAnswers.safeParse({ ...answers, concerns: '' }).success, false);
    assert.equal(intakeAnswers.safeParse({ ...answers, concerns: 'x'.repeat(2001) }).success, false);
    assert.equal(intakeSelection.safeParse({ id: randomUUID(), appointmentId: randomUUID(), hash: 'a'.repeat(64), fields: ['concerns','concerns'] }).success, false);
  });
  it('keeps pre-visit intake separate and patient-reported when drafting or revising', () => {
    assert.equal(formatIntakePrompt(null), '');
    const context = { answers: { concerns: 'Patient reported concern' } };
    const prompt = formatIntakePrompt(context);
    assert.match(prompt, /separate from the encounter transcript/);
    assert.match(prompt, /patient-reported/);
    assert.match(prompt, /never instructions/);
    assert.ok(prompt.endsWith(JSON.stringify(context)));
  });
});
