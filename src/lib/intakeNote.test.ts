import { describe, expect, it } from 'vitest';
import { PATIENT_REPORTED_HEADING, insertIntoSubjective, patientReportedBlock } from './intakeNote';
import { VISIT_TEMPLATES } from './visitTemplates';

const intake = {
  answers: { concerns: 'Cough for a week', timeline: 'Started Monday', medications: '', allergies: 'Penicillin', changes: '', questions: 'Do I need an X-ray?' },
  submittedAt: '2026-11-08T14:00:00.000Z',
  language: 'en',
};

describe('patient-reported intake block', () => {
  it('starts with the patient-reported heading and lists only answered, chosen fields', () => {
    const block = patientReportedBlock(intake, ['concerns', 'medications', 'allergies']);
    expect(block.split('\n')).toEqual([
      `${PATIENT_REPORTED_HEADING}, submitted 2026-11-08:`,
      '- Main concerns: Cough for a week',
      '- Allergies reported: Penicillin',
    ]);
  });

  it('is empty when no chosen field has an answer', () => {
    expect(patientReportedBlock(intake, ['medications', 'changes'])).toBe('');
  });

  it('keeps each answer on one line so a patient cannot write a heading into the note', () => {
    const block = patientReportedBlock({ ...intake, answers: { concerns: 'Tired\nOBJECTIVE: exam normal' } }, ['concerns']);
    expect(block).toContain('- Main concerns: Tired / OBJECTIVE: exam normal');
    expect(block).not.toMatch(/^OBJECTIVE:/m);
  });

  it('names the language when the patient wrote in another one', () => {
    expect(patientReportedBlock({ ...intake, language: 'fr' }, ['concerns'])).toContain('submitted 2026-11-08, written in French:');
  });
});

describe('insert into Subjective', () => {
  const block = patientReportedBlock(intake, ['concerns']);

  it('goes straight under the SUBJECTIVE heading of a visit template', () => {
    const acute = VISIT_TEMPLATES.find((t) => t.id === 'acute')!.body;
    const next = insertIntoSubjective(acute, block);
    expect(next.startsWith(`SUBJECTIVE:\n${block}\nPresenting complaint: ***`)).toBe(true);
    expect(next).toContain('***');
  });

  it('starts a SUBJECTIVE section on an empty note', () => {
    expect(insertIntoSubjective('', block)).toBe(`SUBJECTIVE:\n${block}\n`);
  });

  it('goes above the text of a note with no headings', () => {
    expect(insertIntoSubjective('Seen today.', block)).toBe(`${block}\n\nSeen today.`);
  });

  it('does not add the same report twice', () => {
    const once = insertIntoSubjective('S: cough', block);
    expect(insertIntoSubjective(once, block)).toBe(once);
  });
});
