import { jsPDF } from "jspdf";
import { format } from "date-fns";

export interface ScreeningPdfRecord {
  kind: string;
  score: number | null;
  level: string | null;
  date: string;
  notes?: string | null;
  responses?: Record<string, any> | null;
}

export interface ScreeningPdfOptions {
  patientName?: string;
  clinicianName?: string;
  current: ScreeningPdfRecord;
  history?: ScreeningPdfRecord[];
  questions?: string[];
}

export function generateScreeningPdf(opts: ScreeningPdfOptions) {
  const doc = new jsPDF();
  const margin = 14;
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  let y = margin;

  const ensure = (h = 8) => {
    if (y + h > pageH - margin) {
      doc.addPage();
      y = margin;
    }
  };
  const line = (text: string, size = 10, bold = false) => {
    doc.setFontSize(size);
    doc.setFont("helvetica", bold ? "bold" : "normal");
    const wrapped = doc.splitTextToSize(text, pageW - margin * 2);
    for (const w of wrapped) {
      ensure(size * 0.5 + 2);
      doc.text(w, margin, y);
      y += size * 0.5 + 2;
    }
  };

  // Header
  doc.setFontSize(16);
  doc.setFont("helvetica", "bold");
  doc.text("Screening Summary", margin, y);
  y += 8;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Generated: ${format(new Date(), "PPpp")}`, margin, y);
  y += 6;
  if (opts.patientName) {
    doc.text(`Patient: ${opts.patientName}`, margin, y);
    y += 6;
  }
  if (opts.clinicianName) {
    doc.text(`Clinician: ${opts.clinicianName}`, margin, y);
    y += 6;
  }
  y += 2;
  doc.setDrawColor(200);
  doc.line(margin, y, pageW - margin, y);
  y += 6;

  // Current submission
  const c = opts.current;
  line(`${c.kind}`, 14, true);
  line(`Completed: ${format(new Date(c.date), "PPpp")}`);
  if (c.score !== null && c.score !== undefined) line(`Total score: ${c.score}`, 11, true);
  if (c.level) line(`Severity / risk: ${c.level}`, 11, true);
  if (c.notes) {
    y += 2;
    line("Patient notes:", 10, true);
    line(c.notes);
  }

  if (c.responses && opts.questions && opts.questions.length) {
    y += 4;
    line("Responses", 11, true);
    opts.questions.forEach((q, i) => {
      const key = `q${i + 1}`;
      const v = c.responses![key];
      line(`${i + 1}. ${q}`);
      line(`   Answer: ${v === undefined ? "—" : String(v)}`, 10);
    });
  } else if (c.responses) {
    y += 4;
    line("Responses", 11, true);
    Object.entries(c.responses).forEach(([k, v]) => {
      line(`• ${k}: ${String(v)}`);
    });
  }

  // History
  if (opts.history && opts.history.length) {
    y += 6;
    ensure(20);
    doc.setDrawColor(200);
    doc.line(margin, y, pageW - margin, y);
    y += 6;
    line("History", 13, true);
    opts.history.forEach((h) => {
      const parts = [
        format(new Date(h.date), "PP"),
        h.kind,
        h.score !== null && h.score !== undefined ? `score ${h.score}` : null,
        h.level || null,
      ].filter(Boolean);
      line(`• ${parts.join(" — ")}`);
    });
  }

  // Footer
  const pageCount = (doc as any).internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(
      `Contains PHI — handle per HIPAA. Page ${i} of ${pageCount}`,
      margin,
      pageH - 6
    );
    doc.setTextColor(0);
  }

  const safeKind = c.kind.replace(/[^\w-]+/g, "_");
  const safeDate = format(new Date(c.date), "yyyyMMdd");
  doc.save(`screening_${safeKind}_${safeDate}.pdf`);
}

export interface CombinedScreeningPdfOptions {
  patientName?: string;
  clinicianName?: string;
  records: ScreeningPdfRecord[];
  questionsByKind?: Record<string, string[]>;
  title?: string;
}

export function generateCombinedScreeningPdf(opts: CombinedScreeningPdfOptions) {
  const doc = new jsPDF();
  const margin = 14;
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  let y = margin;

  const ensure = (h = 8) => {
    if (y + h > pageH - margin) {
      doc.addPage();
      y = margin;
    }
  };
  const line = (text: string, size = 10, bold = false) => {
    doc.setFontSize(size);
    doc.setFont("helvetica", bold ? "bold" : "normal");
    const wrapped = doc.splitTextToSize(text, pageW - margin * 2);
    for (const w of wrapped) {
      ensure(size * 0.5 + 2);
      doc.text(w, margin, y);
      y += size * 0.5 + 2;
    }
  };
  const hr = () => {
    ensure(4);
    doc.setDrawColor(200);
    doc.line(margin, y, pageW - margin, y);
    y += 4;
  };

  // Header
  doc.setFontSize(16);
  doc.setFont("helvetica", "bold");
  doc.text(opts.title || "Combined Screening Pack", margin, y);
  y += 8;
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Generated: ${format(new Date(), "PPpp")}`, margin, y);
  y += 6;
  if (opts.patientName) { doc.text(`Patient: ${opts.patientName}`, margin, y); y += 6; }
  if (opts.clinicianName) { doc.text(`Clinician: ${opts.clinicianName}`, margin, y); y += 6; }
  y += 2;
  hr();

  // Summary table
  line(`Included screenings (${opts.records.length})`, 12, true);
  opts.records.forEach((r) => {
    const parts = [
      format(new Date(r.date), "PP"),
      r.kind,
      r.score !== null && r.score !== undefined ? `score ${r.score}` : null,
      r.level || null,
    ].filter(Boolean);
    line(`• ${parts.join(" — ")}`);
  });
  y += 4;
  hr();

  // Detail per record
  opts.records.forEach((r, idx) => {
    ensure(20);
    line(`${idx + 1}. ${r.kind}`, 13, true);
    line(`Completed: ${format(new Date(r.date), "PPpp")}`);
    if (r.score !== null && r.score !== undefined) line(`Total score: ${r.score}`, 11, true);
    if (r.level) line(`Severity / risk: ${r.level}`, 11, true);
    if (r.notes) { line("Notes:", 10, true); line(r.notes); }

    const qs = opts.questionsByKind?.[r.kind];
    if (r.responses && qs && qs.length) {
      line("Responses", 11, true);
      qs.forEach((q, i) => {
        const v = r.responses![`q${i + 1}`];
        line(`${i + 1}. ${q}`);
        line(`   Answer: ${v === undefined ? "—" : String(v)}`, 10);
      });
    } else if (r.responses) {
      line("Responses", 11, true);
      Object.entries(r.responses).forEach(([k, v]) => line(`• ${k}: ${String(v)}`));
    }
    y += 4;
    hr();
  });

  // Footer
  const pageCount = (doc as any).internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(`Contains PHI — handle per HIPAA. Page ${i} of ${pageCount}`, margin, pageH - 6);
    doc.setTextColor(0);
  }

  const stamp = format(new Date(), "yyyyMMdd_HHmm");
  doc.save(`screening_pack_${stamp}.pdf`);
}

