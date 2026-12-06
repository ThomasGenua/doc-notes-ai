import { Prescription, Patient, PatientNote, LabResult, Immunization, Vitals } from "@/types/medical";
import { format } from "date-fns";
import { formatDocumentCalendarDate, formatDocumentDate, formatClinicTime } from "@/lib/clinicTime";
import { ageFromCalendarDate } from "@/lib/calendarDate";
import { noteExcerpt } from "@/lib/timelineNotes";
import { jsPDF } from "jspdf";
import { addendaBlocks, carriesAddenda, type NoteAddendum } from "@/lib/addenda";
import { escapeHtml } from "@/lib/htmlEscape";
import { noteBodyTextForRole, splitNoteBody } from "@/lib/noteBody";
import { uiMessage } from '@/lib/uiMessages';
import type { Language } from '@/lib/uiLanguage';
import { assertDocumentGlyphs, documentFontFor, loadDocumentFont, registerDocumentFont, type DocumentFont } from './documentFonts';

interface PrescriptionPdfData {
  prescription: Prescription;
  patient?: Patient;
  physicianName: string;
  physicianEmail?: string;
}

interface PatientSummaryPdfData {
  patient: Patient;
  /** Signed notes only. The caller filters; drafts are counted in `omittedDraftCount`. */
  notes: PatientNote[];
  labResults: LabResult[];
  prescriptions: Prescription[];
  physicianName: string;
  /** Unsigned or rejected drafts left out of `notes`; the summary says so. */
  omittedDraftCount?: number;
}

interface VisitSummaryPdfData {
  patientName: string;
  visitDate: Date;
  chiefComplaint?: string;
  diagnosis?: string;
  treatmentPlan?: string;
  vitals?: Vitals;
  prescriptions: Prescription[];
  followUpDate?: Date;
  instructions?: string;
  physicianName: string;
  clinicName?: string;
}

export type ClinicalNotePdfFormat =
  | "clinical-summary"
  | "soap-note"
  | "patient-summary"
  | "referral-letter"
  | "work-school-note"
  | "medication-plan"
  | "after-visit-summary";

export interface PdfExportRecord {
  id: string;
  patientName: string;
  template: ClinicalNotePdfFormat;
  templateLabel: string;
  fileName: string;
  exportedAt: string;
}

interface ClinicalNotePdfData {
  note: PatientNote;
  physicianName?: string;
  clinicName?: string;
  format?: ClinicalNotePdfFormat;
  avsContent?: string;
  documentLanguage?: Language;
  /**
   * Corrections written after the note was signed.
   *
   * Absent means none were loaded, not that none exist — a caller that has not
   * fetched them gets a document without them, which is the previous
   * behaviour. NoteDetailView loads them with the note.
   */
  addenda?: readonly NoteAddendum[];
}

/** One heading and its body, as the document will render them. */
export interface NoteDocumentSection {
  heading: string;
  body: string;
  patientTone?: boolean;
}

/**
 * The signature block.
 *
 * `signed` is load-bearing rather than cosmetic: a draft used to export with
 * "Electronically signed by ..." under it and today's date, which is a false
 * attestation on a document that may end up in a chart.
 */
export interface NoteAttestation {
  signed: boolean;
  line: string;
  date: string;
}

export const CLINICAL_PDF_TEMPLATES: Array<{
  id: ClinicalNotePdfFormat;
  label: string;
  description: string;
  audience: "Clinical" | "Patient" | "Administrative";
  /**
   * True only for documents that ARE the signed note, sent to the clinic's own
   * EMR. These are the only exports the handoff ledger may record.
   *
   * Deliberately not inferred from `audience`. A referral letter is clinical —
   * it goes to a specialist — and is still not an EMR export: the ledger
   * records whether THIS note reached the certified system of record, and a
   * letter to somebody else does not answer that question. Audience says who
   * reads it; this says whether it closes the handoff.
   */
  isEmrExport: boolean;
}> = [
  { id: "clinical-summary", label: "Clinical Note Summary", description: "Full clinical record with complaint, note body, assessment, plan, and attestation.", audience: "Clinical", isEmrExport: true },
  { id: "soap-note", label: "SOAP Note", description: "Structured Subjective, Objective, Assessment, and Plan format.", audience: "Clinical", isEmrExport: true },
  { id: "patient-summary", label: "Patient-Friendly Summary", description: "Plain-language visit recap for patients and caregivers.", audience: "Patient", isEmrExport: false },
  { id: "after-visit-summary", label: "After-Visit Summary", description: "Patient-facing AVS with care plan, follow-up, and red flags.", audience: "Patient", isEmrExport: false },
  { id: "referral-letter", label: "Referral Letter", description: "Concise handoff letter for another clinician or specialist.", audience: "Clinical", isEmrExport: false },
  { id: "work-school-note", label: "Work/School Note", description: "Administrative excuse note without unnecessary clinical detail.", audience: "Administrative", isEmrExport: false },
  { id: "medication-plan", label: "Medication + Plan Summary", description: "Focused medication and treatment plan summary.", audience: "Patient", isEmrExport: false },
];

const TEMPLATE_LABELS = CLINICAL_PDF_TEMPLATES.reduce<Record<ClinicalNotePdfFormat, string>>((acc, template) => {
  acc[template.id] = template.label;
  return acc;
}, {} as Record<ClinicalNotePdfFormat, string>);

/**
 * Whether exporting this template is a handoff to the clinic's EMR.
 *
 * The ledger answers one question — did the signed note reach the certified
 * system of record — and only a document that IS the note can answer it. A
 * patient handout, a work note or a referral letter leaving the browser says
 * nothing about that, and recording one as an export attempt lets the ledger
 * report a handoff that never happened.
 */
export function isEmrExportTemplate(template: ClinicalNotePdfFormat): boolean {
  return CLINICAL_PDF_TEMPLATES.find((t) => t.id === template)?.isEmrExport ?? false;
}

export function getClinicalPdfTemplateLabel(template: ClinicalNotePdfFormat) {
  return TEMPLATE_LABELS[template] || "Clinical Document";
}

export function isClinicalNotePdfFormat(value: unknown): value is ClinicalNotePdfFormat {
  return typeof value === "string" && CLINICAL_PDF_TEMPLATES.some((t) => t.id === value);
}

export function buildAfterVisitSummaryText(note: PatientNote, options: { medications?: string[]; clinicName?: string } = {}): string {
  const medications = options.medications?.filter(Boolean) || [];
  const followUp = note.followUpDate ? formatDocumentCalendarDate(note.followUpDate) : "As directed by your care team";
  // The assessment and plan the clinician left in the note, not the diagnosis /
  // treatment_plan columns, which keep the AI's first draft whatever was edited.
  const body = splitNoteBody(note.notes, note.sections);
  return [
    "VISIT SUMMARY",
    `You were seen for: ${note.chiefComplaint || "your visit"}.`,
    "",
    "WHAT WE DISCUSSED",
    note.notes || "Your clinician reviewed your symptoms, exam findings, and care plan.",
    "",
    "DIAGNOSIS / ASSESSMENT",
    noteBodyTextForRole(body, "assessment") || "Please refer to your clinician's assessment.",
    "",
    "YOUR CARE PLAN",
    noteBodyTextForRole(body, "plan") || "Follow the care plan discussed with your clinician.",
    "",
    "MEDICATIONS",
    medications.length ? medications.map((med) => `• ${med}`).join("\n") : "Continue medications as directed. Contact the office before stopping prescribed medication.",
    "",
    "FOLLOW-UP",
    followUp,
    "",
    "WHEN TO SEEK CARE",
    "Seek urgent care for worsening symptoms, chest pain, trouble breathing, fainting, severe pain, or any symptom that feels like an emergency.",
    "",
    "QUESTIONS",
    `Contact ${options.clinicName || "your clinic"} if you have questions about this summary or your treatment plan.`,
  ].join("\n");
}

/**
 * What the document says, before anything is drawn.
 *
 * Split out of generateClinicalNotePdf so it can be asserted. jsPDF hands back
 * a binary blob, so every claim about what an exported note CONTAINS was
 * previously untestable — which is how the document went this long carrying
 * none of the note's addenda without a single test noticing.
 */
export function buildNoteDocumentSections(input: {
  note: PatientNote;
  format: ClinicalNotePdfFormat;
  avsText: string;
  addenda: readonly NoteAddendum[];
  documentLanguage?: Language;
}): NoteDocumentSection[] {
  const { note, format: pdfFormat, avsText, addenda } = input;
  const ui = (source: string) => uiMessage(input.documentLanguage ?? 'en', source);
  const sections: NoteDocumentSection[] = [];
  const add = (heading: string, body?: string, patientTone?: boolean) => {
    if (body === undefined) return;
    sections.push({ heading, body, ...(patientTone ? { patientTone: true } : {}) });
  };

  // Where a document restates the assessment or the plan it comes from the note
  // body as the clinician left it. `note.diagnosis` and `note.treatmentPlan` are
  // the AI draft as attached: never updated by an edit, so printing them put
  // text the clinician had corrected — or removed — back into the record. Only
  // headings the app itself gave a role to count (see noteBody.ts).
  const body = splitNoteBody(note.notes, note.sections);
  const assessment = noteBodyTextForRole(body, "assessment");
  const plan = noteBodyTextForRole(body, "plan");

  if (pdfFormat === "soap-note") {
    if (body.sections.some((section) => section.role)) {
      if (body.preamble) add("Clinical Note", body.preamble);
      add("Subjective", noteBodyTextForRole(body, "subjective"));
      add("Objective", noteBodyTextForRole(body, "objective"));
      add("Assessment", assessment);
      add("Plan", plan);
      // A heading with no SOAP role ("History", "Impression") is still the
      // clinician's text: kept, after the four, under its own heading.
      for (const section of body.sections) if (!section.role) add(section.heading, section.text);
    } else {
      // No SOAP structure to reproduce; inventing one would file the text under
      // headings the clinician never wrote. (The chief complaint is already in
      // the header block.)
      if (body.preamble) add("Clinical Note", body.preamble);
      for (const section of body.sections) add(section.heading, section.text);
    }
  } else if (pdfFormat === "patient-summary") {
    add("Your Visit", `You were seen for ${note.chiefComplaint || "a clinical visit"}.`, true);
    add("What Your Clinician Noted", note.notes, true);
    add("Assessment", assessment || "Your clinician reviewed your symptoms and findings.", true);
    add("Next Steps", plan || "Follow the instructions provided by your care team.", true);
  } else if (pdfFormat === "after-visit-summary") {
    avsText.split(/\n\n+/).forEach((block) => {
      const [firstLine, ...rest] = block.split("\n");
      add(firstLine, rest.join("\n") || firstLine, true);
    });
  } else if (pdfFormat === "referral-letter") {
    add("Referral Request", `Please evaluate ${note.patientName} for ${note.chiefComplaint || "the concern described below"}.`);
    add("Clinical Background", note.notes);
    add("Assessment", assessment || "Assessment not specified.");
    add("Current Plan", plan || "Please advise regarding next steps.");
    add("Requested Follow-Up", "Please send consultation findings and recommendations back to the referring provider.");
  } else if (pdfFormat === "work-school-note") {
    // Generic on purpose: this goes to an employer or a school. The plan in the
    // note is clinical detail (and, in the frozen column, the AI's guess at it).
    add("Administrative Note", `${note.patientName} was seen by this practice on ${formatDocumentDate(note.createdAt || new Date())}.`);
    add("Recommendation", "Please excuse the patient as medically appropriate. Restrictions or return date should be determined by provider instructions.");
    add("Verification", "This note verifies attendance for a medical visit and does not disclose unnecessary protected clinical details.");
  } else if (pdfFormat === "medication-plan") {
    add("Reason for Plan", note.chiefComplaint);
    add("Medication / Treatment Plan", plan || note.notes);
    add("Diagnosis / Assessment", assessment || "See provider assessment.");
    add("Follow-Up", note.followUpDate ? formatDocumentCalendarDate(note.followUpDate) : "As directed by the provider.");
  } else {
    // The note as written. The assessment and plan are IN it; printing the
    // diagnosis and treatment_plan columns beside it repeated the AI's first
    // attempt as though it were separate, reviewed sections.
    add("Chief Complaint", note.chiefComplaint);
    add("Clinical Note", note.notes);
  }

  // After the body, never inside it. The signed text has to stay readable as
  // what was actually signed, with each correction after it and visibly its
  // own — a document that folded a later correction into the original
  // paragraph would misrepresent the record it exists to reproduce.
  if (addenda.length > 0 && carriesAddenda(pdfFormat)) {
    sections.push({
      heading: "Addenda",
      body:
        `This note was signed and then corrected ${addenda.length} time` +
        `${addenda.length === 1 ? "" : "s"}. The text above is the note as signed; ` +
        "each correction below was written afterwards and is part of the record.",
    });
    for (const block of addendaBlocks(addenda, (d) => formatDocumentDate(d))) {
      sections.push({ heading: block.heading, body: block.body });
    }
  }

  return sections;
}

/**
 * The signature block.
 *
 * An unsigned note gets no signature. It used to get one — "Electronically
 * signed by ..." with today's date — on any draft anybody exported, which is a
 * false attestation on a document that can end up in a chart. And a signed note
 * gets the date it was SIGNED rather than the date the PDF was produced, so a
 * copy printed three weeks later stops claiming to have been signed today.
 */
export function buildNoteAttestation(note: PatientNote, physicianName: string): NoteAttestation {
  if (!note.signedAt) {
    return {
      signed: false,
      line: `Unsigned draft — prepared by ${physicianName}`,
      date: `Printed ${format(new Date(), "MMM d, yyyy")}`,
    };
  }
  return {
    signed: true,
    line: `Electronically signed by ${physicianName}`,
    date: format(note.signedAt, "MMM d, yyyy"),
  };
}

async function createLetterPdf(language: Language, content: string, fontLoader = loadDocumentFont) {
  const doc = new jsPDF({ unit: "pt", format: "letter", compress: true, putOnlyUsedFonts: true });
  registerDocumentFont(doc, await fontLoader(documentFontFor(language, content)));
  return doc;
}

export async function createBillerPdf(rows: string[][], fontLoader = loadDocumentFont) {
  const doc = await createLetterPdf('en', JSON.stringify(rows), fontLoader);
  let y = 48;
  for (const [label,value] of [['Superbill',''], ...rows]) {
    const text = value ? label + ': ' + value : label;
    assertDocumentGlyphs(doc,text);
    doc.setFontSize(label === 'Superbill' ? 16 : 11);
    for (const line of doc.splitTextToSize(text,510)) {
      if (y > 738) { doc.addPage(); y = 48; }
      doc.text(line,48,y); y += 17;
    }
    y += 4;
  }
  return doc;
}

export async function downloadBillerPdf(rows: string[][]) {
  const doc = await createBillerPdf(rows);
  doc.save('superbill.pdf');
}

export async function createClinicalNotePdf(data: ClinicalNotePdfData, fontLoader: (kind: DocumentFont) => Promise<string> = loadDocumentFont) {
  const { note, physicianName = "Clinician", clinicName = "GPTDoc Clinic", format: pdfFormat = "clinical-summary", avsContent } = data;
  const language = data.documentLanguage ?? 'en';
  const ui = (source: string, params?: Record<string, string | number>) => uiMessage(language, source, params);
  const doc = await createLetterPdf(language, JSON.stringify(data), fontLoader);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 48;
  const contentWidth = pageWidth - margin * 2;
  const title = ui(getClinicalPdfTemplateLabel(pdfFormat));
  let y = 52;

  const ensureSpace = (height = 80) => {
    if (y + height > pageHeight - 70) {
      doc.addPage();
      y = margin;
    }
  };

  const addWrappedText = (text: string, x: number, startY: number, options: { fontSize?: number; lineGap?: number; bold?: boolean; width?: number } = {}) => {
    const fontSize = options.fontSize ?? 10;
    const lineGap = options.lineGap ?? 15;
    doc.setFont('ClinicalDocument', 'normal');
    doc.setFontSize(fontSize);
    assertDocumentGlyphs(doc, text);
    const lines = doc.splitTextToSize(text || "—", options.width ?? contentWidth - (x - margin));
    let currentY = startY;

    lines.forEach((line: string) => {
      if (currentY > pageHeight - 72) {
        doc.addPage();
        currentY = margin;
      }
      doc.text(line, x, currentY);
      currentY += lineGap;
    });

    return currentY;
  };

  const addSection = (heading: string, body?: string, options: { patientTone?: boolean } = {}) => {
    if (!body && body !== "") return;
    ensureSpace(84);
    doc.setTextColor(45, 156, 145);
    y = addWrappedText(ui(heading), margin, y, { fontSize: 11, lineGap: 16 });
    doc.setDrawColor(224, 231, 236);
    doc.line(margin, y, pageWidth - margin, y);
    y += 18;
    doc.setTextColor(26, 26, 26);
    y = addWrappedText(body || "—", margin, y, { fontSize: options.patientTone ? 11 : 10, lineGap: options.patientTone ? 17 : 15 }) + 18;
  };

  const addMetaRow = (label: string, value: string) => {
    ensureSpace(42);
    doc.setTextColor(95, 103, 112);
    y = addWrappedText(ui(label), margin, y, { fontSize: 8, lineGap: 12 });
    doc.setTextColor(26, 26, 26);
    y = addWrappedText(value || '—', margin, y) + 10;
  };

  doc.setFillColor(45, 156, 145);
  doc.rect(margin, 28, contentWidth, 3, 'F');
  doc.setTextColor(45, 120, 115);
  y = addWrappedText(title, margin, y, { fontSize: 18, lineGap: 24 });
  doc.setTextColor(95, 103, 112);
  y = addWrappedText(clinicName, margin, y, { fontSize: 10, lineGap: 15 });
  y = addWrappedText(ui('Generated {date}', { date: formatClinicTime(new Date(), 'yyyy-MM-dd HH:mm') }), margin, y, { fontSize: 8, lineGap: 13 }) + 20;

  doc.setTextColor(26, 26, 26);
  y = addWrappedText(note.patientName || ui('Unnamed Patient'), margin, y, { fontSize: 16, lineGap: 21 }) + 12;

  addMetaRow("Chief Complaint", note.chiefComplaint || ui("Not specified"));
  // The visit, not the export: updatedAt is when the note was last touched
  // (and, built from the screen, was the moment of export).
  addMetaRow("Visit date", formatClinicTime(note.createdAt || new Date(), 'yyyy-MM-dd'));
  addMetaRow("Provider", physicianName);

  doc.setDrawColor(220, 225, 230);
  doc.line(margin, y, pageWidth - margin, y);
  y += 26;

  const avsText = avsContent || buildAfterVisitSummaryText(note, { clinicName });

  const sections = buildNoteDocumentSections({
    note,
    format: pdfFormat,
    avsText,
    addenda: data.addenda ?? [],
    documentLanguage: language,
  });
  for (const [index, section] of sections.entries()) {
    // Keep a short final section with the attestation instead of producing a
    // signature-only page detached from the clinical content.
    if (index === sections.length - 1) {
      doc.setFontSize(section.patientTone ? 11 : 10);
      const height = doc.splitTextToSize(section.body || '-', contentWidth).length * (section.patientTone ? 17 : 15);
      if (height < 180) ensureSpace(height + 160);
    }
    addSection(section.heading, section.body, { patientTone: section.patientTone });
  }

  ensureSpace(90);
  doc.setDrawColor(180, 190, 198);
  doc.line(margin, y + 28, margin + 220, y + 28);
  doc.setTextColor(95, 103, 112);
  y += 44;
  y = addWrappedText(ui(note.signedAt ? 'Electronically signed by {name}' : 'Unsigned draft - prepared by {name}', { name: physicianName }), margin, y, { fontSize: 9, lineGap: 14 });
  y = addWrappedText(note.signedAt ? formatClinicTime(note.signedAt, 'yyyy-MM-dd') : ui('Printed {date}', { date: formatClinicTime(new Date(), 'yyyy-MM-dd') }), margin, y, { fontSize: 9 });

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(220, 225, 230);
    doc.line(margin, pageHeight - 42, pageWidth - margin, pageHeight - 42);
    doc.setTextColor(120, 120, 120);
    doc.setFont('ClinicalDocument', 'normal');
    doc.setFontSize(8);
    const footer = ui('CONFIDENTIAL - Protected Health Information');
    const pageNumber = ui('Page {page} of {total}', { page, total: pageCount });
    assertDocumentGlyphs(doc, footer + pageNumber);
    doc.text(footer, margin, pageHeight - 24);
    doc.text(pageNumber, pageWidth - margin, pageHeight - 24, { align: "right" });
  }

  const safePatientName = (note.patientName || "patient").replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 80) || 'patient';
  const fileLabel = pdfFormat.replace(/-/g, "_");
  const fileName = `${safePatientName}_${fileLabel}_${format(new Date(), "yyyy-MM-dd")}.pdf`;
  const record: PdfExportRecord = {
    id: crypto.randomUUID(),
    patientName: note.patientName || "Unnamed Patient",
    template: pdfFormat,
    templateLabel: title,
    fileName,
    exportedAt: new Date().toISOString(),
  };
  return { doc, record };
}

export async function generateClinicalNotePdf(data: ClinicalNotePdfData): Promise<PdfExportRecord> {
  const { doc, record } = await createClinicalNotePdf(data);
  await doc.save(record.fileName, { returnPromise: true });
  return record;
}

export function generatePrescriptionPdf(data: PrescriptionPdfData): void {
  const { prescription, patient, physicianName, physicianEmail } = data;

  // Create a new window for printing
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert('Please allow popups to print prescriptions');
    return;
  }

  const html = `
<!DOCTYPE html>
<html>
<head>
  <title>Prescription - ${escapeHtml(prescription.patientName)}</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      font-family: 'Georgia', serif;
      padding: 40px;
      max-width: 800px;
      margin: 0 auto;
      color: #1a1a1a;
    }
    .header {
      border-bottom: 3px double #2d9c91;
      padding-bottom: 20px;
      margin-bottom: 30px;
    }
    .header h1 {
      font-size: 28px;
      color: #2d9c91;
      margin-bottom: 5px;
    }
    .header p {
      font-size: 14px;
      color: #666;
    }
    .rx-symbol {
      font-size: 48px;
      color: #2d9c91;
      font-weight: bold;
      margin: 20px 0;
    }
    .patient-info {
      background: #f8f9fa;
      padding: 15px;
      border-radius: 8px;
      margin-bottom: 25px;
    }
    .patient-info h2 {
      font-size: 16px;
      margin-bottom: 10px;
      color: #333;
    }
    .patient-info p {
      font-size: 14px;
      margin: 5px 0;
    }
    .medication {
      border: 2px solid #2d9c91;
      border-radius: 8px;
      padding: 25px;
      margin-bottom: 25px;
    }
    .medication h3 {
      font-size: 24px;
      color: #1a1a1a;
      margin-bottom: 15px;
      border-bottom: 1px solid #e0e0e0;
      padding-bottom: 10px;
    }
    .medication-detail {
      display: flex;
      margin: 10px 0;
    }
    .medication-detail label {
      font-weight: bold;
      width: 120px;
      color: #555;
    }
    .medication-detail span {
      flex: 1;
    }
    .instructions {
      background: #fff8e1;
      padding: 15px;
      border-radius: 8px;
      margin-top: 15px;
      border-left: 4px solid #ffc107;
    }
    .instructions h4 {
      font-size: 14px;
      margin-bottom: 8px;
      color: #856404;
    }
    .warnings {
      background: #ffebee;
      padding: 15px;
      border-radius: 8px;
      margin-top: 15px;
      border-left: 4px solid #f44336;
    }
    .warnings h4 {
      font-size: 14px;
      margin-bottom: 8px;
      color: #c62828;
    }
    .warnings ul {
      margin-left: 20px;
      font-size: 13px;
    }
    .signature {
      margin-top: 50px;
      padding-top: 20px;
      border-top: 1px solid #e0e0e0;
    }
    .signature-line {
      margin-top: 50px;
      border-bottom: 1px solid #333;
      width: 250px;
    }
    .signature p {
      font-size: 12px;
      color: #666;
      margin-top: 5px;
    }
    .footer {
      margin-top: 40px;
      padding-top: 20px;
      border-top: 1px solid #e0e0e0;
      font-size: 11px;
      color: #999;
      text-align: center;
    }
    @media print {
      body {
        padding: 20px;
      }
      .no-print {
        display: none;
      }
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>Medical Prescription</h1>
    <p>${escapeHtml(physicianName)}${physicianEmail ? ` • ${escapeHtml(physicianEmail)}` : ''}</p>
    <p>Date: ${format(prescription.createdAt, 'MMMM d, yyyy')}</p>
  </div>

  <div class="rx-symbol">℞</div>

  <div class="patient-info">
    <h2>Patient Information</h2>
    <p><strong>Name:</strong> ${escapeHtml(prescription.patientName)}</p>
    ${patient ? `
      ${patient.dateOfBirth ? `<p><strong>DOB:</strong> ${formatDocumentCalendarDate(patient.dateOfBirth)}</p>` : ''}
      ${patient.phone ? `<p><strong>Phone:</strong> ${escapeHtml(patient.phone)}</p>` : ''}
      ${patient.allergies?.length ? `<p><strong>Allergies:</strong> ${escapeHtml(patient.allergies.join(', '))}</p>` : ''}
    ` : ''}
  </div>

  <div class="medication">
    <h3>${escapeHtml(prescription.medicationName)}</h3>

    <div class="medication-detail">
      <label>Dosage:</label>
      <span>${escapeHtml(prescription.dosage)}</span>
    </div>

    <div class="medication-detail">
      <label>Frequency:</label>
      <span>${escapeHtml(prescription.frequency)}</span>
    </div>

    ${prescription.duration ? `
    <div class="medication-detail">
      <label>Duration:</label>
      <span>${escapeHtml(prescription.duration)}</span>
    </div>
    ` : ''}

    ${prescription.quantity ? `
    <div class="medication-detail">
      <label>Quantity:</label>
      <span>${prescription.quantity}</span>
    </div>
    ` : ''}

    <div class="medication-detail">
      <label>Refills:</label>
      <span>${prescription.refills}</span>
    </div>

    ${prescription.instructions ? `
    <div class="instructions">
      <h4>Instructions:</h4>
      <p>${escapeHtml(prescription.instructions)}</p>
    </div>
    ` : ''}

    ${prescription.warnings?.length ? `
    <div class="warnings">
      <h4>Warnings:</h4>
      <ul>
        ${prescription.warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}
      </ul>
    </div>
    ` : ''}
  </div>

  <div class="signature">
    <div class="signature-line"></div>
    <p>Prescriber Signature</p>
    <p style="margin-top: 15px;">${escapeHtml(physicianName)}</p>
  </div>

  <div class="footer">
    <p>This prescription is valid for 30 days from the date of issue unless otherwise specified.</p>
    <p>Generated by GPTDoc</p>
  </div>

  <div class="no-print" style="margin-top: 30px; text-align: center;">
    <button onclick="window.print()" style="
      background: #2d9c91;
      color: white;
      border: none;
      padding: 12px 24px;
      font-size: 16px;
      border-radius: 8px;
      cursor: pointer;
    ">Print Prescription</button>
    <button onclick="window.close()" style="
      background: #e0e0e0;
      color: #333;
      border: none;
      padding: 12px 24px;
      font-size: 16px;
      border-radius: 8px;
      cursor: pointer;
      margin-left: 10px;
    ">Close</button>
  </div>
</body>
</html>
  `;

  printWindow.document.write(html);
  printWindow.document.close();
}

/**
 * `target` is a window the caller opened inside the user's click. Opening one
 * here, after the caller has awaited its queries, gets it blocked as a popup.
 */
export function generatePatientSummaryPdf(data: PatientSummaryPdfData, target?: Window | null): void {
  const { patient, notes, labResults, prescriptions, physicianName, omittedDraftCount = 0 } = data;

  const printWindow = target ?? window.open('', '_blank');
  if (!printWindow) {
    alert('Please allow popups to print patient summary');
    return;
  }

  const patientAge = ageFromCalendarDate(patient.dateOfBirth);

  const html = `
<!DOCTYPE html>
<html>
<head>
  <title>Patient Summary - ${escapeHtml(patient.firstName)} ${escapeHtml(patient.lastName)}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Georgia', serif; padding: 40px; max-width: 900px; margin: 0 auto; color: #1a1a1a; font-size: 14px; }
    .header { border-bottom: 3px double #2d9c91; padding-bottom: 20px; margin-bottom: 30px; }
    .header h1 { font-size: 28px; color: #2d9c91; margin-bottom: 5px; }
    .header p { font-size: 12px; color: #666; }
    .section { margin-bottom: 25px; page-break-inside: avoid; }
    .section-title { font-size: 16px; color: #2d9c91; border-bottom: 2px solid #2d9c91; padding-bottom: 8px; margin-bottom: 15px; font-weight: bold; }
    .demographics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 15px; background: #f8f9fa; padding: 20px; border-radius: 8px; }
    .demo-item { }
    .demo-item label { font-size: 11px; color: #666; text-transform: uppercase; display: block; margin-bottom: 3px; }
    .demo-item span { font-size: 14px; font-weight: 500; }
    .list-item { padding: 10px 15px; border-left: 3px solid #2d9c91; background: #f8f9fa; margin-bottom: 10px; }
    .allergy-list { display: flex; flex-wrap: wrap; gap: 8px; }
    .allergy-tag { background: #ffebee; color: #c62828; padding: 5px 12px; border-radius: 15px; font-size: 12px; }
    .med-tag { background: #e3f2fd; color: #1565c0; padding: 5px 12px; border-radius: 15px; font-size: 12px; }
    .note-card { background: #fff; border: 1px solid #e0e0e0; border-radius: 8px; padding: 15px; margin-bottom: 15px; }
    .note-header { display: flex; justify-content: space-between; margin-bottom: 10px; font-size: 12px; color: #666; }
    .note-content p { margin: 5px 0; }
    .note-content strong { color: #333; }
    .lab-table { width: 100%; border-collapse: collapse; }
    .lab-table th { background: #2d9c91; color: white; padding: 10px; text-align: left; font-size: 12px; }
    .lab-table td { padding: 10px; border-bottom: 1px solid #e0e0e0; font-size: 13px; }
    .lab-table tr:nth-child(even) { background: #f8f9fa; }
    .abnormal { color: #c62828; font-weight: bold; }
    .rx-card { background: #fff8e1; border-left: 4px solid #ffc107; padding: 12px; margin-bottom: 10px; }
    .rx-name { font-weight: bold; font-size: 15px; }
    .rx-details { font-size: 13px; color: #666; margin-top: 5px; }
    .footer { margin-top: 40px; padding-top: 20px; border-top: 1px solid #e0e0e0; font-size: 11px; color: #999; text-align: center; }
    .no-print { margin-top: 30px; text-align: center; }
    @media print { .no-print { display: none; } body { padding: 20px; } }
  </style>
</head>
<body>
  <div class="header">
    <h1>Patient Summary Report</h1>
    <p>Generated on ${format(new Date(), 'MMMM d, yyyy')} by ${escapeHtml(physicianName)}</p>
  </div>

  <div class="section">
    <h2 class="section-title">Demographics</h2>
    <div class="demographics">
      <div class="demo-item">
        <label>Full Name</label>
        <span>${escapeHtml(patient.firstName)} ${escapeHtml(patient.lastName)}</span>
      </div>
      <div class="demo-item">
        <label>Date of Birth</label>
        <span>${patient.dateOfBirth ? formatDocumentCalendarDate(patient.dateOfBirth) : 'N/A'}${patientAge !== null ? ` (${patientAge} years)` : ''}</span>
      </div>
      <div class="demo-item">
        <label>Gender</label>
        <span>${escapeHtml(patient.gender || 'N/A')}</span>
      </div>
      <div class="demo-item">
        <label>Phone</label>
        <span>${escapeHtml(patient.phone || 'N/A')}</span>
      </div>
      <div class="demo-item">
        <label>Email</label>
        <span>${escapeHtml(patient.email || 'N/A')}</span>
      </div>
      <div class="demo-item">
        <label>Address</label>
        <span>${escapeHtml(patient.address || 'N/A')}</span>
      </div>
    </div>
  </div>

  ${patient.allergies.length > 0 ? `
  <div class="section">
    <h2 class="section-title">Allergies</h2>
    <div class="allergy-list">
      ${patient.allergies.map(a => `<span class="allergy-tag">${escapeHtml(a)}</span>`).join('')}
    </div>
  </div>
  ` : ''}

  ${patient.medicalHistory.length > 0 ? `
  <div class="section">
    <h2 class="section-title">Medical History</h2>
    ${patient.medicalHistory.map(h => `<div class="list-item">${escapeHtml(h)}</div>`).join('')}
  </div>
  ` : ''}

  ${patient.currentMedications.length > 0 ? `
  <div class="section">
    <h2 class="section-title">Current Medications</h2>
    <div class="allergy-list">
      ${patient.currentMedications.map(m => `<span class="med-tag">${escapeHtml(m)}</span>`).join('')}
    </div>
  </div>
  ` : ''}

  ${prescriptions.length > 0 ? `
  <div class="section">
    <h2 class="section-title">Recent Prescriptions</h2>
    ${prescriptions.slice(0, 10).map(rx => `
      <div class="rx-card">
        <div class="rx-name">${escapeHtml(rx.medicationName)}</div>
        <div class="rx-details">${escapeHtml(rx.dosage)} - ${escapeHtml(rx.frequency)}${rx.duration ? ` for ${escapeHtml(rx.duration)}` : ''}</div>
        <div class="rx-details">Prescribed: ${format(rx.createdAt, 'MMM d, yyyy')}</div>
      </div>
    `).join('')}
  </div>
  ` : ''}

  ${labResults.length > 0 ? `
  <div class="section">
    <h2 class="section-title">Recent Lab Results</h2>
    <table class="lab-table">
      <thead>
        <tr>
          <th>Test</th>
          <th>Result</th>
          <th>Reference</th>
          <th>Date</th>
        </tr>
      </thead>
      <tbody>
        ${labResults.slice(0, 15).map(lab => `
          <tr>
            <td>${escapeHtml(lab.testName)}</td>
            <td class="${lab.isAbnormal ? 'abnormal' : ''}">${lab.value ?? 'N/A'}${lab.unit ? ` ${escapeHtml(lab.unit)}` : ''}</td>
            <td>${escapeHtml(lab.referenceRange || 'N/A')}</td>
            <td>${format(lab.testDate, 'MMM d, yyyy')}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  </div>
  ` : ''}

  ${notes.length > 0 || omittedDraftCount > 0 ? `
  <div class="section">
    <h2 class="section-title">Recent Clinical Notes (signed)</h2>
    ${omittedDraftCount > 0 ? `<p style="color: #666; font-size: 12px; margin-bottom: 10px;">${omittedDraftCount} unsigned or rejected draft note${omittedDraftCount === 1 ? ' was' : 's were'} not included.</p>` : ''}
    ${notes.slice(0, 5).map(note => `
      <div class="note-card">
        <div class="note-header">
          <span>${format(note.createdAt, 'MMMM d, yyyy')}</span>
        </div>
        <div class="note-content">
          ${note.chiefComplaint ? `<p><strong>Chief Complaint:</strong> ${escapeHtml(note.chiefComplaint)}</p>` : ''}
          ${noteExcerpt(note.notes, 700) ? `<p><strong>Note:</strong> ${escapeHtml(noteExcerpt(note.notes, 700)!)}</p>` : ''}
        </div>
      </div>
    `).join('')}
  </div>
  ` : ''}

  ${patient.emergencyContactName ? `
  <div class="section">
    <h2 class="section-title">Emergency Contact</h2>
    <div class="demographics" style="grid-template-columns: repeat(2, 1fr);">
      <div class="demo-item">
        <label>Name</label>
        <span>${escapeHtml(patient.emergencyContactName)}</span>
      </div>
      <div class="demo-item">
        <label>Phone</label>
        <span>${escapeHtml(patient.emergencyContactPhone || 'N/A')}</span>
      </div>
    </div>
  </div>
  ` : ''}

  <div class="footer">
    <p>This document is confidential and intended for medical use only.</p>
    <p>Generated by GPTDoc</p>
  </div>

  <div class="no-print">
    <button onclick="window.print()" style="background: #2d9c91; color: white; border: none; padding: 12px 24px; font-size: 16px; border-radius: 8px; cursor: pointer;">Print Summary</button>
    <button onclick="window.close()" style="background: #e0e0e0; color: #333; border: none; padding: 12px 24px; font-size: 16px; border-radius: 8px; cursor: pointer; margin-left: 10px;">Close</button>
  </div>
</body>
</html>
  `;

  printWindow.document.write(html);
  printWindow.document.close();
}

interface ImmunizationRecordPdfData {
  patientName: string;
  immunizations: Immunization[];
  physicianName: string;
}

export function generateImmunizationRecordPdf(data: ImmunizationRecordPdfData): void {
  const { patientName, immunizations, physicianName } = data;

  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert('Please allow popups to print immunization records');
    return;
  }

  const formatDate = (date: Date) => {
    return format(date, 'MMM d, yyyy');
  };

  const getSiteLabel = (site?: Immunization['site']) => {
    const labels: Record<string, string> = {
      'left-arm': 'Left Arm',
      'right-arm': 'Right Arm',
      'left-thigh': 'Left Thigh',
      'right-thigh': 'Right Thigh',
      'other': 'Other',
    };
    return site ? labels[site] || site : 'N/A';
  };

  const getRouteLabel = (route?: Immunization['route']) => {
    const labels: Record<string, string> = {
      'intramuscular': 'IM',
      'subcutaneous': 'SC',
      'intradermal': 'ID',
      'oral': 'Oral',
      'intranasal': 'Intranasal',
    };
    return route ? labels[route] || route : 'N/A';
  };

  const immunizationRows = immunizations.map(imm => `
    <tr>
      <td>${escapeHtml(imm.vaccineName)}</td>
      <td>${formatDate(imm.administeredDate)}</td>
      <td>${imm.doseNumber}</td>
      <td>${escapeHtml(imm.manufacturer || 'N/A')}</td>
      <td>${escapeHtml(imm.lotNumber || 'N/A')}</td>
      <td>${escapeHtml(getSiteLabel(imm.site))}</td>
      <td>${escapeHtml(getRouteLabel(imm.route))}</td>
      <td>${imm.nextDoseDue ? formatDate(imm.nextDoseDue) : 'N/A'}</td>
    </tr>
  `).join('');

  const html = `
<!DOCTYPE html>
<html>
<head>
  <title>Immunization Record - ${escapeHtml(patientName)}</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      font-family: 'Arial', sans-serif;
      padding: 40px;
      max-width: 1000px;
      margin: 0 auto;
      color: #1a1a1a;
    }
    .header {
      border-bottom: 3px solid #2d9c91;
      padding-bottom: 20px;
      margin-bottom: 30px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
    }
    .title {
      font-size: 28px;
      font-weight: bold;
      color: #2d9c91;
      margin-bottom: 5px;
    }
    .subtitle {
      font-size: 14px;
      color: #666;
    }
    .patient-info {
      background: #f8f9fa;
      padding: 20px;
      border-radius: 8px;
      margin-bottom: 30px;
    }
    .patient-name {
      font-size: 20px;
      font-weight: bold;
      margin-bottom: 5px;
    }
    .print-date {
      font-size: 12px;
      color: #666;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 30px;
    }
    th {
      background: #2d9c91;
      color: white;
      padding: 12px 8px;
      text-align: left;
      font-size: 12px;
      text-transform: uppercase;
    }
    td {
      padding: 10px 8px;
      border-bottom: 1px solid #e0e0e0;
      font-size: 13px;
    }
    tr:hover {
      background: #f8f9fa;
    }
    .footer {
      margin-top: 40px;
      padding-top: 20px;
      border-top: 1px solid #e0e0e0;
      display: flex;
      justify-content: space-between;
    }
    .signature {
      border-top: 1px solid #333;
      padding-top: 5px;
      width: 250px;
      margin-top: 50px;
    }
    .no-print {
      margin-bottom: 20px;
    }
    @media print {
      .no-print { display: none; }
      body { padding: 20px; }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <button onclick="window.print()" style="padding: 10px 20px; background: #2d9c91; color: white; border: none; border-radius: 4px; cursor: pointer; margin-right: 10px;">Print Record</button>
    <button onclick="window.close()" style="padding: 10px 20px; background: #666; color: white; border: none; border-radius: 4px; cursor: pointer;">Close</button>
  </div>

  <div class="header">
    <div>
      <div class="title">Immunization Record</div>
      <div class="subtitle">Official Vaccination History</div>
    </div>
    <div style="text-align: right;">
      <div style="font-weight: bold;">GPTDoc</div>
    </div>
  </div>

  <div class="patient-info">
    <div class="patient-name">${escapeHtml(patientName)}</div>
    <div class="print-date">Generated on ${format(new Date(), 'MMMM d, yyyy')}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th>Vaccine</th>
        <th>Date</th>
        <th>Dose #</th>
        <th>Manufacturer</th>
        <th>Lot #</th>
        <th>Site</th>
        <th>Route</th>
        <th>Next Dose</th>
      </tr>
    </thead>
    <tbody>
      ${immunizationRows}
    </tbody>
  </table>

  <div class="footer">
    <div>
      <p style="font-size: 12px; color: #666;">This record contains ${immunizations.length} immunization(s).</p>
    </div>
    <div>
      <div class="signature">${escapeHtml(physicianName)}</div>
      <div style="font-size: 12px; color: #666;">Healthcare Provider</div>
    </div>
  </div>
</body>
</html>
  `;

  printWindow.document.write(html);
  printWindow.document.close();
}

export function generateVisitSummaryPdf(data: VisitSummaryPdfData): void {
  const { 
    patientName, 
    visitDate, 
    chiefComplaint, 
    diagnosis, 
    treatmentPlan, 
    vitals, 
    prescriptions, 
    followUpDate, 
    instructions,
    physicianName,
    clinicName = 'GPTDoc Clinic'
  } = data;

  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert('Please allow popups to print visit summary');
    return;
  }

  const vitalsSection = vitals ? `
    <div class="vitals-section">
      <h3>Vitals</h3>
      <div class="vitals-grid">
        ${vitals.bloodPressureSystolic && vitals.bloodPressureDiastolic ? `
          <div class="vital-item">
            <span class="vital-label">Blood Pressure</span>
            <span class="vital-value">${vitals.bloodPressureSystolic}/${vitals.bloodPressureDiastolic} mmHg</span>
          </div>
        ` : ''}
        ${vitals.heartRate ? `
          <div class="vital-item">
            <span class="vital-label">Heart Rate</span>
            <span class="vital-value">${vitals.heartRate} bpm</span>
          </div>
        ` : ''}
        ${vitals.temperature ? `
          <div class="vital-item">
            <span class="vital-label">Temperature</span>
            <span class="vital-value">${vitals.temperature}°F</span>
          </div>
        ` : ''}
        ${vitals.weight ? `
          <div class="vital-item">
            <span class="vital-label">Weight</span>
            <span class="vital-value">${vitals.weight} lbs</span>
          </div>
        ` : ''}
        ${vitals.oxygenSaturation ? `
          <div class="vital-item">
            <span class="vital-label">O2 Saturation</span>
            <span class="vital-value">${vitals.oxygenSaturation}%</span>
          </div>
        ` : ''}
        ${vitals.respiratoryRate ? `
          <div class="vital-item">
            <span class="vital-label">Respiratory Rate</span>
            <span class="vital-value">${vitals.respiratoryRate}/min</span>
          </div>
        ` : ''}
      </div>
    </div>
  ` : '';

  const prescriptionsSection = prescriptions.length > 0 ? `
    <div class="section">
      <h3>Prescriptions</h3>
      <ul class="prescription-list">
        ${prescriptions.map(rx => `
          <li>
            <strong>${escapeHtml(rx.medicationName)}</strong> - ${escapeHtml(rx.dosage)}<br/>
            <span class="rx-details">${escapeHtml(rx.frequency)}${rx.duration ? ` for ${escapeHtml(rx.duration)}` : ''}</span>
            ${rx.instructions ? `<br/><span class="rx-instructions">${escapeHtml(rx.instructions)}</span>` : ''}
          </li>
        `).join('')}
      </ul>
    </div>
  ` : '';

  const html = `
<!DOCTYPE html>
<html>
<head>
  <title>Visit Summary - ${escapeHtml(patientName)}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { 
      font-family: 'Georgia', serif; 
      padding: 40px; 
      max-width: 800px; 
      margin: 0 auto; 
      color: #1a1a1a;
      line-height: 1.6;
    }
    .header {
      background: linear-gradient(135deg, #2d9c91 0%, #3ab5a9 100%);
      color: white;
      padding: 30px;
      margin: -40px -40px 30px -40px;
    }
    .header h1 { font-size: 24px; margin-bottom: 5px; }
    .header p { font-size: 14px; opacity: 0.9; }
    .patient-box {
      background: #f8f9fa;
      border-radius: 8px;
      padding: 20px;
      margin-bottom: 25px;
      border-left: 4px solid #2d9c91;
    }
    .patient-name { font-size: 22px; font-weight: bold; color: #333; }
    .visit-date { font-size: 14px; color: #666; margin-top: 5px; }
    .section {
      margin-bottom: 25px;
      padding-bottom: 20px;
      border-bottom: 1px solid #e0e0e0;
    }
    .section:last-child { border-bottom: none; }
    .section h3 {
      font-size: 16px;
      color: #2d9c91;
      margin-bottom: 12px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .section p { font-size: 14px; color: #333; }
    .vitals-section {
      background: #e8f5f3;
      padding: 20px;
      border-radius: 8px;
      margin-bottom: 25px;
    }
    .vitals-section h3 { color: #2d9c91; margin-bottom: 15px; }
    .vitals-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 15px;
    }
    .vital-item {
      text-align: center;
      padding: 10px;
      background: white;
      border-radius: 6px;
    }
    .vital-label { display: block; font-size: 11px; color: #666; text-transform: uppercase; }
    .vital-value { display: block; font-size: 18px; font-weight: bold; color: #333; margin-top: 5px; }
    .prescription-list {
      list-style: none;
      padding: 0;
    }
    .prescription-list li {
      background: #fff8e1;
      padding: 15px;
      margin-bottom: 10px;
      border-radius: 6px;
      border-left: 3px solid #ffc107;
    }
    .rx-details { font-size: 13px; color: #666; }
    .rx-instructions { font-size: 12px; color: #856404; font-style: italic; }
    .follow-up {
      background: #e3f2fd;
      padding: 20px;
      border-radius: 8px;
      text-align: center;
    }
    .follow-up h3 { color: #1565c0; margin-bottom: 10px; }
    .follow-up .date { font-size: 20px; font-weight: bold; color: #1565c0; }
    .instructions-box {
      background: #fff3e0;
      padding: 20px;
      border-radius: 8px;
      margin-bottom: 25px;
    }
    .instructions-box h3 { color: #e65100; margin-bottom: 10px; }
    .footer {
      margin-top: 40px;
      padding-top: 20px;
      border-top: 2px solid #2d9c91;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
    }
    .signature-line {
      border-bottom: 1px solid #333;
      width: 200px;
      margin-bottom: 5px;
    }
    .signature-name { font-size: 12px; color: #666; }
    .no-print { margin-top: 30px; text-align: center; }
    @media print { 
      .no-print { display: none; } 
      body { padding: 20px; }
      .header { margin: -20px -20px 20px -20px; }
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>${escapeHtml(clinicName)}</h1>
    <p>Visit Summary</p>
  </div>

  <div class="patient-box">
    <div class="patient-name">${escapeHtml(patientName)}</div>
    <div class="visit-date">Visit Date: ${formatDocumentDate(visitDate)}</div>
  </div>

  ${chiefComplaint ? `
    <div class="section">
      <h3>Reason for Visit</h3>
      <p>${escapeHtml(chiefComplaint)}</p>
    </div>
  ` : ''}

  ${vitalsSection}

  ${diagnosis ? `
    <div class="section">
      <h3>Diagnosis</h3>
      <p>${escapeHtml(diagnosis)}</p>
    </div>
  ` : ''}

  ${treatmentPlan ? `
    <div class="section">
      <h3>Treatment Plan</h3>
      <p>${escapeHtml(treatmentPlan)}</p>
    </div>
  ` : ''}

  ${prescriptionsSection}

  ${instructions ? `
    <div class="instructions-box">
      <h3>Patient Instructions</h3>
      <p>${escapeHtml(instructions)}</p>
    </div>
  ` : ''}

  ${followUpDate ? `
    <div class="follow-up">
      <h3>Follow-up Appointment</h3>
      <div class="date">${formatDocumentCalendarDate(followUpDate)}</div>
    </div>
  ` : ''}

  <div class="footer">
    <div>
      <p style="font-size: 11px; color: #999;">
        This summary is for patient reference only.<br/>
        Contact your provider with any questions.
      </p>
    </div>
    <div>
      <div class="signature-line"></div>
      <div class="signature-name">${escapeHtml(physicianName)}</div>
    </div>
  </div>

  <div class="no-print">
    <button onclick="window.print()" style="background: #2d9c91; color: white; border: none; padding: 12px 24px; font-size: 16px; border-radius: 8px; cursor: pointer;">Print Summary</button>
    <button onclick="window.close()" style="background: #e0e0e0; color: #333; border: none; padding: 12px 24px; font-size: 16px; border-radius: 8px; cursor: pointer; margin-left: 10px;">Close</button>
  </div>
</body>
</html>
  `;

  printWindow.document.write(html);
  printWindow.document.close();
}
