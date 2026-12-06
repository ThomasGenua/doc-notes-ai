import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  buildAfterVisitSummaryText,
  buildNoteAttestation,
  buildNoteDocumentSections,
  createClinicalNotePdf,
  createBillerPdf,
  isEmrExportTemplate,
  CLINICAL_PDF_TEMPLATES,
} from './pdfGenerator';
import type { DocumentFont } from './documentFonts';
import type { NoteAddendum } from '@/lib/addenda';
import type { PatientNote } from '@/types/medical';

// jsPDF's drawing methods are compressed into the output, so what a PDF SAYS is
// only observable at the draw call. The real class, with text() recorded.
const drawn = vi.hoisted(() => ({ lines: [] as string[] }));
vi.mock('jspdf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('jspdf')>();
  class RecordingPdf extends actual.jsPDF {
    constructor(...args: ConstructorParameters<typeof actual.jsPDF>) {
      super(...args);
      const text = this.text.bind(this) as (...a: unknown[]) => unknown;
      this.text = ((value: unknown, ...rest: unknown[]) => {
        drawn.lines.push(...[value].flat().map(String));
        return text(value, ...rest);
      }) as never;
    }
  }
  return { ...actual, jsPDF: RecordingPdf };
});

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
 * What an exported document CONTAINS.
 *
 * jsPDF returns a binary blob, so none of this was assertable until the section
 * plan was split out — which is how the exported note went this long carrying
 * none of the note's addenda with a full green pipeline.
 */
const addendum = (over: Partial<NoteAddendum> & { id: string }): NoteAddendum => ({
  body: 'Dose corrected to ramipril 2.5 mg once daily.',
  reason: 'Transcription error',
  createdAt: new Date('2026-03-05T09:00:00Z'),
  ...over,
});

const plan = (
  format: Parameters<typeof buildNoteDocumentSections>[0]['format'],
  addenda: NoteAddendum[] = [],
) =>
  buildNoteDocumentSections({
    note: note({ notes: 'Subjective:\nReviewed symptoms.\n\nPlan:\nRamipril 25 mg once daily.' }),
    format,
    avsText: 'YOUR VISIT\nYou were seen today.',
    addenda,
  });

const text = (sections: ReturnType<typeof buildNoteDocumentSections>) =>
  sections.map((s) => `${s.heading}\n${s.body}`).join('\n\n');

describe('addenda in the exported document', () => {
  it('carries a correction into the document that goes to the EMR', () => {
    // The defect this closes: a clinician could correct a dose, see it on
    // screen, export the note, and file a document that still had the wrong
    // dose in it.
    const body = text(plan('clinical-summary', [addendum({ id: 'a1' })]));
    expect(body).toContain('Ramipril 25 mg once daily.');
    expect(body).toContain('Dose corrected to ramipril 2.5 mg once daily.');
  });

  it('keeps the signed text and the correction visibly apart', () => {
    const sections = plan('soap-note', [addendum({ id: 'a1' })]);
    const headings = sections.map((s) => s.heading);

    expect(headings).toContain('Addenda');
    // Every addendum comes after every part of the note body.
    expect(headings.indexOf('Addenda')).toBeGreaterThan(headings.indexOf('Plan'));
    expect(headings.some((h) => h.startsWith('Addendum 1'))).toBe(true);
  });

  it('says the note was signed and then corrected, rather than leaving it implied', () => {
    const body = text(plan('clinical-summary', [addendum({ id: 'a1' }), addendum({ id: 'a2' })]));
    expect(body).toContain('signed and then corrected 2 times');
    expect(body).toContain('The text above is the note as signed');
  });

  it('carries the reason for each correction', () => {
    const body = text(plan('clinical-summary', [addendum({ id: 'a1' })]));
    expect(body).toContain('Reason for correction: Transcription error');
  });

  it('carries them on a referral letter, which another clinician acts on', () => {
    const body = text(plan('referral-letter', [addendum({ id: 'a1' })]));
    expect(body).toContain('Dose corrected');
  });

  it('keeps them out of a work or school note', () => {
    // That document exists to confirm attendance without clinical detail.
    const body = text(plan('work-school-note', [addendum({ id: 'a1' })]));
    expect(body).not.toContain('Dose corrected');
    expect(body).not.toContain('Addenda');
  });

  it('keeps them out of the patient-facing summaries', () => {
    for (const format of ['patient-summary', 'after-visit-summary', 'medication-plan'] as const) {
      expect(text(plan(format, [addendum({ id: 'a1' })]))).not.toContain('Dose corrected');
    }
  });

  it('adds no addenda section when there are none', () => {
    expect(text(plan('clinical-summary'))).not.toContain('Addenda');
  });

  it('does not name the clinic in a work note, since the header already does', () => {
    // Regression guard for the extraction: the body used to interpolate the
    // clinic name and the header prints it too.
    expect(text(plan('work-school-note'))).toContain('was seen by this practice on');
  });
});

/**
 * `diagnosis` and `treatmentPlan` are set once, when the scribe attaches the AI
 * draft, and never follow an edit; they are also inside the signed content hash,
 * so the stored values cannot be corrected. An export that prints them prints
 * the AI's first attempt beside the note that superseded it.
 */
describe('the frozen AI-draft columns', () => {
  const edited = note({
    notes: 'Subjective:\nCough for three days.\n\nAssessment:\nViral URTI.\n\nPlan:\nFluids and rest.',
    diagnosis: 'AI draft: community-acquired pneumonia (ICD-10 J18.9)',
    treatmentPlan: 'AI draft: amoxicillin 500 mg (CPT 99213)',
  });
  const sectionsFor = (format: Parameters<typeof buildNoteDocumentSections>[0]['format'], n = edited) =>
    buildNoteDocumentSections({ note: n, format, avsText: buildAfterVisitSummaryText(n), addenda: [] });

  it('are printed by no export', () => {
    for (const template of CLINICAL_PDF_TEMPLATES) {
      const body = text(sectionsFor(template.id));
      expect(body, template.id).not.toContain('AI draft');
      expect(body, template.id).not.toContain('J18.9');
      expect(body, template.id).not.toContain('99213');
    }
  });

  it('give no separate Diagnosis or Treatment Plan section to the clinical summary', () => {
    const headings = sectionsFor('clinical-summary').map((s) => s.heading);
    expect(headings).toEqual(['Chief Complaint', 'Clinical Note']);
    expect(text(sectionsFor('clinical-summary'))).toContain('Viral URTI.');
  });

  it('are replaced, where a document restates the assessment or plan, by the edited note', () => {
    for (const format of ['soap-note', 'patient-summary', 'referral-letter', 'medication-plan', 'after-visit-summary'] as const) {
      const body = text(sectionsFor(format));
      expect(body, format).toContain('Viral URTI.');
      expect(body, format).toContain('Fluids and rest.');
    }
    const soap = sectionsFor('soap-note');
    expect(soap.find((s) => s.heading === 'Assessment')?.body).toBe('Viral URTI.');
    expect(soap.find((s) => s.heading === 'Plan')?.body).toBe('Fluids and rest.');
  });

  it('do not reach a work or school note, which uses generic wording', () => {
    const body = text(sectionsFor('work-school-note'));
    expect(body).not.toContain('Fluids and rest.');
    expect(body).not.toContain('Viral URTI.');
    expect(body).toContain('Please excuse the patient as medically appropriate.');
  });

  it('are not a fallback either: no assessment heading means no assessment is claimed', () => {
    const flat = note({
      notes: 'Impression:\nAnxiety.\n\nSeen for routine review.',
      diagnosis: 'AI draft: panic disorder',
      treatmentPlan: 'AI draft: sertraline',
    });
    const referral = sectionsFor('referral-letter', flat);
    expect(referral.find((s) => s.heading === 'Assessment')?.body).toBe('Assessment not specified.');
    expect(referral.find((s) => s.heading === 'Current Plan')?.body).toBe('Please advise regarding next steps.');
    expect(text(referral)).not.toContain('AI draft');
    // "Impression" sounds like an assessment; only headings the app defines count.
    expect(sectionsFor('medication-plan', flat).find((s) => s.heading === 'Diagnosis / Assessment')?.body).toBe('See provider assessment.');
  });

  it('do not stop a SOAP export keeping text outside the four sections', () => {
    const custom = note({ notes: 'Seen with her daughter.\n\nHistory:\nTwo weeks of pain.\n\nImpression:\nTendinopathy.\n\nPlan:\nLoading.' });
    const body = text(sectionsFor('soap-note', custom));
    for (const phrase of ['Seen with her daughter.', 'Two weeks of pain.', 'Tendinopathy.', 'Loading.']) expect(body).toContain(phrase);
  });

  it('do not turn "Plantar fasciitis" or "Plan to ..." into a Plan', () => {
    const tricky = note({ notes: 'Assessment:\nPlantar fasciitis, right.\nPlan to review in six weeks.\n\nPlan:\nStretching.' });
    const soap = sectionsFor('soap-note', tricky);
    expect(soap.find((s) => s.heading === 'Assessment')?.body).toBe('Plantar fasciitis, right.\nPlan to review in six weeks.');
    expect(soap.find((s) => s.heading === 'Plan')?.body).toBe('Stretching.');
  });
});

/** What createClinicalNotePdf draws, without decoding a compressed PDF. */
async function drawnText(n: PatientNote, physicianName = 'Dr Okafor'): Promise<string[]> {
  drawn.lines.length = 0;
  const load = async (kind: DocumentFont) => readFileSync(`public/fonts/ClinicalDocument${kind}-Regular.ttf`).toString('base64');
  await createClinicalNotePdf({ note: n, physicianName }, load);
  return [...drawn.lines];
}

describe('the header and signature of an exported note', () => {
  it('dates the visit from when it happened, not from when the note was last touched', async () => {
    // updatedAt is export time when the screen rebuilds the note to export it.
    const draws = await drawnText(note({ createdAt: new Date('2026-03-04T14:00:00Z'), updatedAt: new Date('2026-06-01T09:00:00Z') }));
    expect(draws).toContain('2026-03-04');
    expect(draws).not.toContain('2026-06-01');
  });

  it('signs a signed note and marks an unsigned one as a draft', async () => {
    const signed = await drawnText(note({ signedAt: new Date('2026-03-04T15:00:00Z') }));
    expect(signed).toContain('Electronically signed by Dr Okafor');
    expect(signed.some((line) => line.startsWith('Unsigned draft'))).toBe(false);

    const draft = await drawnText(note());
    expect(draft.some((line) => line.startsWith('Unsigned draft'))).toBe(true);
  });
});

describe('the signature block', () => {
  it('does not claim a signature on an unsigned draft', () => {
    // It used to print "Electronically signed by ..." with today's date on any
    // draft anybody exported — a false attestation on a document that can end
    // up in a chart.
    const attestation = buildNoteAttestation(note(), 'Dr Okafor');
    expect(attestation.signed).toBe(false);
    expect(attestation.line).not.toContain('Electronically signed');
    expect(attestation.line).toContain('Unsigned draft');
  });

  it('dates a signed note from when it was signed, not when it was printed', () => {
    // A copy printed three weeks later used to claim it had been signed today.
    const attestation = buildNoteAttestation(
      note({ signedAt: new Date('2026-03-04T14:00:00Z') }),
      'Dr Okafor',
    );
    expect(attestation.signed).toBe(true);
    expect(attestation.line).toBe('Electronically signed by Dr Okafor');
    expect(attestation.date).toBe('Mar 4, 2026');
  });
});

/**
 * Source-level check, same reasoning as BatchPrintView.test.ts. This file
 * separately has four functions that write to a same-origin document.write
 * popup — generatePrescriptionPdf, generatePatientSummaryPdf,
 * generateImmunizationRecordPdf, and generateVisitSummaryPdf (the last with
 * no live caller today, but exported and operating on real clinical types).
 * generateClinicalNotePdf (covered above) is excluded: it draws with jsPDF's
 * doc.text() API and never touches document.write.
 */
describe('pdfGenerator — printed HTML (4 document.write call sites)', () => {
  // Source assertions must work in Windows checkouts too; line endings do not change escaping.
  const src = () => readFileSync(new URL('./pdfGenerator.ts', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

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

it('renders confirmed biller rows across pages with the biller footer', async () => {
  const load = async (kind: DocumentFont) => readFileSync('public/fonts/ClinicalDocument' + kind + '-Regular.ttf').toString('base64');
  const footer = 'Prepared for your biller. GPTDoc does not submit claims.';
  drawn.lines.length = 0;
  const pdf = await createBillerPdf([...Array.from({ length: 48 }, () => ['CPT', '99213']), [footer, '']], load);
  expect(pdf.output().slice(0,5)).toBe('%PDF-');
  expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
  expect(drawn.lines).toContain('CPT: 99213');
  expect(drawn.lines.at(-1)).toBe(footer);
});
