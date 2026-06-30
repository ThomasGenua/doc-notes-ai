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
