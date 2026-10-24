// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { instructionVersion, canReviewInstructions, instructionNumbersDiffer, extractInstructionTranslation, isInstructionRow,
  populateHandout, printBilingualInstructions, type InstructionRow } from './bilingualInstructions';

const row: InstructionRow = { id: 'one', title: 'Instructions', source_text: 'Keep dose at 5 mg.', language: 'es',
  translated_text: 'Mantenga la dosis en 5 mg.', status: 'translated', error: null, released_to_patient: false, updated_at: '2026-09-09T00:00:00Z' };
const labels = { title: 'Instructions', original: 'Original', translated: 'Spanish', review: 'Reviewed', teachBack: 'Explain the plan in your words.' };

it('binds review to exact source, translation, locale, status and version', () => {
  for (const patch of [{ source_text: 'Changed' }, { translated_text: 'Changed' }, { language: 'ja' }, { status: 'translation_failed' }, { updated_at: 'later' }, { content_hash: 'changed-server-content-identity' }]) {
    expect(instructionVersion({ ...row, ...patch })).not.toBe(instructionVersion(row));
  }
  expect(canReviewInstructions(row)).toBe(true);
  expect(canReviewInstructions({ ...row, status: 'released' })).toBe(true);
  expect(canReviewInstructions({ ...row, translated_text: null })).toBe(false);
  expect(canReviewInstructions({ ...row, status: 'pending_translation' })).toBe(false);
  expect(() => printBilingualInstructions(row, 'Fictional', labels, undefined)).toThrow('Review this version');
});

it('flags numerical differences without claiming to validate translation', () => {
  expect(instructionNumbersDiffer('5 mg for 3 days', '5 mg durante 3 días')).toBe(false);
  expect(instructionNumbersDiffer('5 mg', '50 mg')).toBe(true);
  expect(instructionNumbersDiffer('2 doses, 2 days', '2 días')).toBe(true);
  expect(instructionNumbersDiffer('No fever', 'Tiene fiebre')).toBe(false); // must still be reviewed by a person
});

it('accepts only usable backend translation responses and row shapes', () => {
  expect(extractInstructionTranslation({ content: '  Bonjour  ' })).toBe('Bonjour');
  expect(extractInstructionTranslation({ content: '' })).toBeNull();
  expect(extractInstructionTranslation({ raw: 'unparsed' })).toBeNull();
  expect(extractInstructionTranslation({ content: 'x'.repeat(60_001) })).toBeNull();
  expect(isInstructionRow(row)).toBe(true);
  expect(isInstructionRow({ id: 'incomplete' })).toBe(false);
});

it('prints original and translation as text without interpreting HTML or sending PHI anywhere', () => {
  const doc = document.implementation.createHTMLDocument();
  populateHandout(doc, { ...row, source_text: '<img src=x onerror=alert(1)>', translated_text: '<script>secret</script>' }, '<b>Fictional name</b>', labels);
  expect(doc.querySelectorAll('script,img,b,link')).toHaveLength(0);
  expect(doc.body.textContent).toContain('<script>secret</script>');
  expect(doc.body.textContent).toContain('<b>Fictional name</b>');
  expect(doc.querySelector('[lang="es"]')?.textContent).toBe('<script>secret</script>');
});
