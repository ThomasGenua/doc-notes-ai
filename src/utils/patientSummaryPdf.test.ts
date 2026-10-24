import { describe, expect, it } from 'vitest';
import type { Patient, PatientNote } from '@/types/medical';
import { generatePatientSummaryPdf } from './pdfGenerator';

/** A stand-in for the window the caller opened: it records what was written. */
function fakeWindow() {
  const written: string[] = [];
  let closed = 0;
  const win = { document: { write: (html: string) => written.push(html), close: () => { closed++; } } } as unknown as Window;
  return { win, html: () => written.join(''), closed: () => closed };
}

const patient: Patient = {
  id: 'p1', firstName: 'Ada', lastName: 'Okoye', dateOfBirth: new Date(1962, 3, 11), allergies: [], medicalHistory: [],
  currentMedications: [], createdAt: new Date(), updatedAt: new Date(),
};

const note = (over: Partial<PatientNote> = {}): PatientNote => ({
  id: 'n1', patientName: 'Ada Okoye', chiefComplaint: 'Cough', notes: 'Cough for a week. Lungs clear. Plan: fluids and review.',
  diagnosis: 'AI DRAFT DIAGNOSIS: pneumonia', treatmentPlan: 'AI DRAFT PLAN: antibiotics',
  createdAt: new Date(2026, 4, 1), updatedAt: new Date(2026, 4, 1), ...over,
});

const render = (notes: PatientNote[], omittedDraftCount = 0) => {
  const w = fakeWindow();
  generatePatientSummaryPdf({ patient, notes, labResults: [], prescriptions: [], physicianName: 'Dr. Who', omittedDraftCount }, w.win);
  return w;
};

describe('the patient summary', () => {
  it('writes into the window the caller opened, not a new one', () => {
    const w = render([note()]);
    expect(w.html()).toContain('Patient Summary Report');
    expect(w.closed()).toBe(1);
  });

  it('prints the signed note’s own text, not the frozen AI draft fields', () => {
    const html = render([note()]).html();
    expect(html).toContain('Cough for a week. Lungs clear. Plan: fluids and review.');
    expect(html).not.toContain('AI DRAFT DIAGNOSIS');
    expect(html).not.toContain('AI DRAFT PLAN');
  });

  it('says how many drafts were left out', () => {
    expect(render([note()], 3).html()).toContain('3 unsigned or rejected draft notes were not included.');
    expect(render([note()], 1).html()).toContain('1 unsigned or rejected draft note was not included.');
    expect(render([note()], 0).html()).not.toContain('not included');
  });

  it('still says so when every note was a draft', () => {
    const html = render([], 2).html();
    expect(html).toContain('Recent Clinical Notes (signed)');
    expect(html).toContain('2 unsigned or rejected draft notes were not included.');
  });

  it('gives the age from the calendar date of birth', () => {
    const html = render([]).html();
    expect(html).toMatch(/April 11, 1962 \(\d+ years\)/);
  });
});
