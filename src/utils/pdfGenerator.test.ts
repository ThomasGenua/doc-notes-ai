import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildAfterVisitSummaryText, generateClinicalNotePdf, isEmrExportTemplate, CLINICAL_PDF_TEMPLATES } from './pdfGenerator';
import type { PatientNote } from '@/types/medical';

/**
 * The after-visit summary is the one document from a visit that the patient
 * carries out of the building, so the date on it is the date they will act on.
 * This file had no tests at all; these cover the part that is a correctness
 * question rather than a layout one.
 */
function note(overrides: Partial<PatientNote> = {}): PatientNote {
  return {
    id: 'note-1',
    patientId: 'pat-1',
    patientName: 'Margaret Adeyemi',
    chiefComplaint: 'Cough',
    notes: 'Reviewed symptoms.',
    createdAt: new Date('2026-03-04T14:00:00Z'),
    updatedAt: new Date('2026-03-04T14:00:00Z'),
    ...overrides,
  } as PatientNote;
}

// Inspect the generated document without downloading it.
const pdf = vi.hoisted(() => ({ contents: '' }));
vi.mock('jspdf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('jspdf')>();
  class TestPdf extends actual.jsPDF {
    constructor(options?: import('jspdf').jsPDFOptions) {
      super(options);
      Object.defineProperty(this, 'save', { value: () => { pdf.contents = this.output(); } });
    }
  }
  return { ...actual, jsPDF: TestPdf };
});

describe('exported diagnosis codes', () => {
  it('preserves reviewed OHIP suggestions inside the exported SOAP assessment', () => {
    const notes = 'Subjective:\nSynthetic history\nObjective:\nNot documented\nAssessment:\nSuggested OHIP diagnostic codes (physician to confirm):\n002 - Typhoid and paratyphoid fevers\nPlan:\nReview';
    const n = note({ notes });
    generateClinicalNotePdf({ note: n, format: 'soap-note' });
    expect(pdf.contents).toContain('OHIP diagnostic codes');
    expect(pdf.contents).toContain('002 - Typhoid');
    expect(buildAfterVisitSummaryText(n)).toContain('002 - Typhoid');
  });

  it('includes a separate saved legacy diagnosis alongside the SOAP assessment', () => {
    const n = note({ notes: 'Subjective:\nHistory\nObjective:\nExam\nAssessment:\nSynthetic impression\nPlan:\nReview', diagnosis: 'E11.9' });
    generateClinicalNotePdf({ note: n, format: 'soap-note' });
    expect(pdf.contents).toContain('E11.9');
    expect(pdf.contents).toContain('Synthetic impression');
    expect(buildAfterVisitSummaryText(n)).toContain('Synthetic impression\nE11.9');
  });

  it('labels the saved ICD-10 identifier in a legacy clinical summary', () => {
    const n = note({ diagnosis: 'E11.9' });
    generateClinicalNotePdf({ note: n, format: 'clinical-summary' });
    expect(pdf.contents).toContain('ICD-10');
    expect(pdf.contents).toContain('E11.9');
    expect(buildAfterVisitSummaryText(n)).toContain('DIAGNOSIS / ASSESSMENT (ICD-10)');
  });
});

describe('exported note signatures', () => {
  it('labels a staff draft as unsigned on both permitted note formats', () => {
    for (const format of ['clinical-summary', 'soap-note'] as const) {
      generateClinicalNotePdf({ note: note({ status: 'draft', patientName: 'Synthetic example' }), format });
      expect(pdf.contents).toContain('(Unsigned draft)');
      expect(pdf.contents).not.toContain('Electronically signed');
    }
  });

  it('uses the saved date for a signed note and leaves legacy approvals unattributed', () => {
    const finalized = note({ status: 'approved', patientName: 'Synthetic example' });
    generateClinicalNotePdf({ note: finalized });
    expect(pdf.contents).toContain('(Finalized record)');
    expect(pdf.contents).not.toContain('Electronically signed');
    generateClinicalNotePdf({ note: { ...finalized, signedAt: new Date('2026-01-15T18:00:00Z') }, physicianName: 'Synthetic signer' });
    expect(pdf.contents).toContain('(Electronically signed by Synthetic signer)');
    expect(pdf.contents).toContain('(January 15, 2026)');
  });
});

describe('after-visit summary text', () => {
  it('gives the follow-up date the patient was actually booked for', () => {
    // follow_up_date is a `date` column and arrives as 'YYYY-MM-DD', which
    // parses to UTC midnight — the previous evening in every Canadian
    // timezone. Rendering it in local or clinic time prints March 9 for a
    // March 10 appointment, which is a missed appointment.
    const text = buildAfterVisitSummaryText(note({ followUpDate: new Date('2026-03-10') }));
    expect(text).toContain('March 10, 2026');
    expect(text).not.toContain('March 9, 2026');
  });

  it('spells the month rather than leaving the reader to guess a convention', () => {
    const text = buildAfterVisitSummaryText(note({ followUpDate: new Date('2026-03-04') }));
    // 03/04/2026 reads as two different days a month apart depending on which
    // convention the reader assumes, and Canada uses more than one.
    expect(text).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
  });

  it('says so plainly when no follow-up was booked', () => {
    expect(buildAfterVisitSummaryText(note())).toContain('As directed by your care team');
  });
});

/**
 * Which documents may move the EMR handoff ledger.
 *
 * The ledger answers one question — did the signed note reach the clinic's
 * certified system of record — and only a document that IS the note can answer
 * it. Before this flag existed, exporting ANY template once the note was locked
 * recorded an export attempt, so printing a patient's take-home summary moved
 * the handoff to "export attempted" and offered Confirm.
 */
describe('EMR export templates', () => {
  it('counts the two documents that are the signed note', () => {
    expect(isEmrExportTemplate('clinical-summary')).toBe(true);
    expect(isEmrExportTemplate('soap-note')).toBe(true);
  });

  it('does not count a patient-facing document', () => {
    // The defect this fixes: an after-visit summary is what the patient takes
    // home, and it says nothing about whether the EMR received the note.
    expect(isEmrExportTemplate('after-visit-summary')).toBe(false);
    expect(isEmrExportTemplate('patient-summary')).toBe(false);
    expect(isEmrExportTemplate('medication-plan')).toBe(false);
  });

  it('does not count a referral letter, even though it is clinical', () => {
    // The subtle one. A referral letter has audience "Clinical" — it goes to a
    // specialist — and is still not an EMR handoff, so audience alone would
    // have been the wrong discriminator.
    const referral = CLINICAL_PDF_TEMPLATES.find((t) => t.id === 'referral-letter');
    expect(referral?.audience).toBe('Clinical');
    expect(isEmrExportTemplate('referral-letter')).toBe(false);
  });

  it('does not count an administrative document', () => {
    expect(isEmrExportTemplate('work-school-note')).toBe(false);
  });

  it('every template declares the flag, so a new one cannot default to true', () => {
    // A template added without the field would be `undefined`, and the helper
    // treats that as false — this asserts the registry itself is complete
    // rather than relying on that fallback.
    for (const template of CLINICAL_PDF_TEMPLATES) {
      expect(typeof template.isEmrExport).toBe('boolean');
    }
  });

  it('treats an unknown template as not an EMR export', () => {
    expect(isEmrExportTemplate('not-a-template' as never)).toBe(false);
  });
});

/**
 * Source-level check, same reasoning as BatchPrintView.test.ts. This file
 * separately has four functions that write to a same-origin document.write
 * popup — generatePrescriptionPdf, generatePatientSummaryPdf,
 * generateImmunizationRecordPdf, and generateVisitSummaryPdf (the last with
 * no live caller today, but exported and operating on real clinical types).
 * generateClinicalNotePdf is excluded: it draws with jsPDF's
 * doc.text() API and never touches document.write.
 */
describe('pdfGenerator — printed HTML (4 document.write call sites)', () => {
  // Normalised so the function-boundary regexes below hold on a CRLF checkout.
  const src = () => readFileSync(new URL('./pdfGenerator.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

  it('imports escapeHtml', () => {
    expect(src()).toMatch(/import\s*\{\s*escapeHtml\s*\}\s*from\s*["']@\/lib\/htmlEscape["']/);
  });

  it('generatePrescriptionPdf escapes prescription and physician free text', () => {
    const fn = src().match(/export function generatePrescriptionPdf[\s\S]*?\n {2}printWindow\.document\.close\(\);\n\}/);
    expect(fn, 'generatePrescriptionPdf has moved or been reworded').toBeTruthy();
    const body = fn![0];
    expect(body).toMatch(/escapeHtml\(prescription\.patientName\)/);
    expect(body).toMatch(/escapeHtml\(prescription\.medicationName\)/);
    expect(body).toMatch(/escapeHtml\(prescription\.dosage\)/);
    expect(body).toMatch(/escapeHtml\(prescription\.frequency\)/);
    expect(body).toMatch(/escapeHtml\(prescription\.instructions\)/);
    expect(body).toMatch(/escapeHtml\(w\)/);
    expect(body).toMatch(/escapeHtml\(physicianName\)/);
  });

  it('generatePatientSummaryPdf escapes patient, prescription and lab fields', () => {
    const fn = src().match(/export function generatePatientSummaryPdf[\s\S]*?\n {2}printWindow\.document\.close\(\);\n\}/);
    expect(fn, 'generatePatientSummaryPdf has moved or been reworded').toBeTruthy();
    const body = fn![0];
    expect(body).toMatch(/escapeHtml\(patient\.firstName\)/);
    expect(body).toMatch(/escapeHtml\(patient\.gender \|\| 'N\/A'\)/);
    expect(body).toMatch(/escapeHtml\(patient\.phone \|\| 'N\/A'\)/);
    expect(body).toMatch(/escapeHtml\(patient\.address \|\| 'N\/A'\)/);
    expect(body).toMatch(/escapeHtml\(a\)/);
    expect(body).toMatch(/escapeHtml\(rx\.medicationName\)/);
    expect(body).toMatch(/escapeHtml\(lab\.testName\)/);
    expect(body).toMatch(/escapeHtml\(note\.chiefComplaint\)/);
    expect(body).toMatch(/escapeHtml\(patient\.emergencyContactName\)/);
  });

  it('generateImmunizationRecordPdf escapes vaccine and label fields', () => {
    const fn = src().match(/export function generateImmunizationRecordPdf[\s\S]*?\n {2}printWindow\.document\.close\(\);\n\}/);
    expect(fn, 'generateImmunizationRecordPdf has moved or been reworded').toBeTruthy();
    const body = fn![0];
    expect(body).toMatch(/escapeHtml\(imm\.vaccineName\)/);
    expect(body).toMatch(/escapeHtml\(imm\.manufacturer \|\| 'N\/A'\)/);
    expect(body).toMatch(/escapeHtml\(imm\.lotNumber \|\| 'N\/A'\)/);
    expect(body).toMatch(/escapeHtml\(getSiteLabel\(imm\.site\)\)/);
    expect(body).toMatch(/escapeHtml\(getRouteLabel\(imm\.route\)\)/);
    expect(body).toMatch(/escapeHtml\(patientName\)/);
    expect(body).toMatch(/escapeHtml\(physicianName\)/);
  });

  it('generateVisitSummaryPdf escapes visit free text', () => {
    const fn = src().match(/export function generateVisitSummaryPdf[\s\S]*?\n {2}printWindow\.document\.close\(\);\n\}/);
    expect(fn, 'generateVisitSummaryPdf has moved or been reworded').toBeTruthy();
    const body = fn![0];
    expect(body).toMatch(/escapeHtml\(patientName\)/);
    expect(body).toMatch(/escapeHtml\(clinicName\)/);
    expect(body).toMatch(/escapeHtml\(chiefComplaint\)/);
    expect(body).toMatch(/escapeHtml\(diagnosis\)/);
    expect(body).toMatch(/escapeHtml\(treatmentPlan\)/);
    expect(body).toMatch(/escapeHtml\(instructions\)/);
    expect(body).toMatch(/escapeHtml\(physicianName\)/);
    expect(body).toMatch(/escapeHtml\(rx\.medicationName\)/);
  });
});
