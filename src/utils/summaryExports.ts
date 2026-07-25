import { jsPDF } from "jspdf";
import { format, differenceInWeeks } from "date-fns";

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function toCsvRow(cells: (string | number | null | undefined)[]) {
  return cells
    .map((c) => {
      if (c === null || c === undefined) return "";
      const s = String(c);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    })
    .join(",");
}

// ---------- CoCM Trends ----------
export interface TrendScreening {
  patient_id: string;
  patient_name?: string;
  screening_type: string;
  total_score: number;
  severity: string;
  status: string;
  completed_at: string;
}

const REMISSION: Record<string, number> = { phq9: 5, gad7: 5, audit_c: 3 };

function summarizeSeries(arr: TrendScreening[]) {
  const sorted = [...arr].sort(
    (a, b) => +new Date(a.completed_at) - +new Date(b.completed_at)
  );
  const baseline = sorted[0];
  const current = sorted[sorted.length - 1];
  const weeks = differenceInWeeks(new Date(current.completed_at), new Date(baseline.completed_at));
  const cut = REMISSION[current.screening_type] ?? 5;
  const responseTarget = baseline.total_score * 0.5;
  let status: "remission" | "response" | "not-improving" | "in-treatment" = "in-treatment";
  if (current.total_score < cut) status = "remission";
  else if (current.total_score <= responseTarget) status = "response";
  else if (weeks >= 10) status = "not-improving";
  return { sorted, baseline, current, weeks, status };
}

export function exportTrendsCsv(screenings: TrendScreening[]) {
  const groups = new Map<string, TrendScreening[]>();
  for (const s of screenings) {
    const key = `${s.patient_id}|${s.screening_type}`;
    const arr = groups.get(key) || [];
    arr.push(s);
    groups.set(key, arr);
  }

  const rows: string[] = [];
  rows.push(
    toCsvRow([
      "Patient",
      "Instrument",
      "Baseline Date",
      "Baseline Score",
      "Latest Date",
      "Latest Score",
      "Weeks in Treatment",
      "Change",
      "% Change",
      "Status",
    ])
  );

  for (const [, arr] of groups) {
    if (arr.length < 2) continue;
    const { baseline, current, weeks, status } = summarizeSeries(arr);
    const change = current.total_score - baseline.total_score;
    const pct = baseline.total_score
      ? Math.round(((current.total_score - baseline.total_score) / baseline.total_score) * 100)
      : 0;
    rows.push(
      toCsvRow([
        current.patient_name || "Unknown",
        current.screening_type.toUpperCase(),
        format(new Date(baseline.completed_at), "yyyy-MM-dd"),
        baseline.total_score,
        format(new Date(current.completed_at), "yyyy-MM-dd"),
        current.total_score,
        weeks,
        change,
        `${pct}%`,
        status,
      ])
    );
  }

  // Detail rows section
  rows.push("");
  rows.push(toCsvRow(["Patient", "Instrument", "Date", "Score", "Severity", "Status"]));
  const sortedAll = [...screenings].sort(
    (a, b) => +new Date(a.completed_at) - +new Date(b.completed_at)
  );
  for (const s of sortedAll) {
    rows.push(
      toCsvRow([
        s.patient_name || "Unknown",
        s.screening_type.toUpperCase(),
        format(new Date(s.completed_at), "yyyy-MM-dd"),
        s.total_score,
        s.severity,
        s.status,
      ])
    );
  }

  const blob = new Blob([rows.join("\n")], { type: "text/csv" });
  downloadBlob(blob, `cocm-trends-${format(new Date(), "yyyy-MM-dd")}.csv`);
}

export function exportTrendsPdf(screenings: TrendScreening[]) {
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
    for (const w of doc.splitTextToSize(text, pageW - margin * 2)) {
      ensure(size * 0.5 + 2);
      doc.text(w, margin, y);
      y += size * 0.5 + 2;
    }
  };

  line("CoCM Treatment-to-Target Summary", 16, true);
  line(`Generated ${format(new Date(), "PPP p")}`, 9);
  y += 2;

  const groups = new Map<string, TrendScreening[]>();
  for (const s of screenings) {
    const key = `${s.patient_id}|${s.screening_type}`;
    const arr = groups.get(key) || [];
    arr.push(s);
    groups.set(key, arr);
  }

  let printed = 0;
  for (const [, arr] of groups) {
    if (arr.length < 2) continue;
    printed++;
    const { baseline, current, weeks, status } = summarizeSeries(arr);
    const pct = baseline.total_score
      ? Math.round(((current.total_score - baseline.total_score) / baseline.total_score) * 100)
      : 0;
    y += 3;
    line(`${current.patient_name || "Unknown"} — ${current.screening_type.toUpperCase()}`, 12, true);
    line(
      `Baseline ${baseline.total_score} (${format(new Date(baseline.completed_at), "MMM d, yyyy")}) → Current ${current.total_score} (${format(new Date(current.completed_at), "MMM d, yyyy")})`
    );
    line(`Weeks in treatment: ${weeks} · Change: ${pct}% · Status: ${status}`);
  }

  if (printed === 0) {
    line("No patients have two or more screenings yet.", 10);
  }

  doc.save(`cocm-trends-${format(new Date(), "yyyy-MM-dd")}.pdf`);
}

// ---------- SDOH Factors / Care Gaps ----------
export interface SdohFactorExport {
  patient_name?: string;
  factor_type: string;
  severity: string;
  status: string;
  description: string | null;
  z_code: string | null;
  first_identified_at: string;
}

export function exportSdohGapsCsv(factors: SdohFactorExport[]) {
  const rows: string[] = [];
  rows.push(
    toCsvRow(["Patient", "Factor", "Z-Code", "Severity", "Status", "Description", "Since"])
  );
  for (const f of factors) {
    rows.push(
      toCsvRow([
        f.patient_name || "Unknown",
        f.factor_type.replace(/_/g, " "),
        f.z_code || "",
        f.severity,
        f.status,
        f.description || "",
        format(new Date(f.first_identified_at), "yyyy-MM-dd"),
      ])
    );
  }
  const blob = new Blob([rows.join("\n")], { type: "text/csv" });
  downloadBlob(blob, `sdoh-care-gaps-${format(new Date(), "yyyy-MM-dd")}.csv`);
}

export function exportSdohGapsPdf(factors: SdohFactorExport[]) {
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
    for (const w of doc.splitTextToSize(text, pageW - margin * 2)) {
      ensure(size * 0.5 + 2);
      doc.text(w, margin, y);
      y += size * 0.5 + 2;
    }
  };

  line("SDOH Care Gaps Summary", 16, true);
  line(`Generated ${format(new Date(), "PPP p")} · ${factors.length} active factor(s)`, 9);
  y += 2;

  // Group by Z-code
  const byZ = new Map<string, SdohFactorExport[]>();
  for (const f of factors) {
    const k = f.z_code || "—";
    const arr = byZ.get(k) || [];
    arr.push(f);
    byZ.set(k, arr);
  }

  for (const [z, arr] of byZ) {
    y += 3;
    line(`${z} — ${arr[0].factor_type.replace(/_/g, " ")} (${arr.length})`, 12, true);
    for (const f of arr) {
      line(
        `• ${f.patient_name || "Unknown"} — ${f.severity} · since ${format(new Date(f.first_identified_at), "MMM d, yyyy")}`
      );
      if (f.description) line(`   ${f.description}`, 9);
    }
  }

  if (factors.length === 0) {
    line("No active SDOH factors.", 10);
  }

  doc.save(`sdoh-care-gaps-${format(new Date(), "yyyy-MM-dd")}.pdf`);
}

// ---------- Analytics Snapshot ----------
export interface AnalyticsSnapshotRow {
  label: string;
  value: string | number;
  group?: string;
}

export function exportAnalyticsSnapshotCsv(rows: AnalyticsSnapshotRow[], rangeLabel: string) {
  const lines = [toCsvRow(["Group", "Metric", "Value"])];
  for (const r of rows) lines.push(toCsvRow([r.group || "", r.label, r.value]));
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  downloadBlob(blob, `analytics-${rangeLabel}-${format(new Date(), "yyyy-MM-dd")}.csv`);
}

export function exportAnalyticsSnapshotPdf(rows: AnalyticsSnapshotRow[], rangeLabel: string) {
  const doc = new jsPDF();
  let y = 20;
  const line = (text: string, size = 10, bold = false) => {
    doc.setFontSize(size);
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.text(text, 15, y);
    y += size * 0.55 + 2;
    if (y > 275) { doc.addPage(); y = 20; }
  };
  line("Practice Analytics Snapshot", 16, true);
  line(`Range: ${rangeLabel} · Generated ${format(new Date(), "PPP p")}`, 9);
  y += 3;
  let currentGroup = "";
  for (const r of rows) {
    if (r.group && r.group !== currentGroup) {
      y += 2;
      line(r.group, 12, true);
      currentGroup = r.group;
    }
    line(`• ${r.label}: ${r.value}`);
  }
  doc.save(`analytics-${rangeLabel}-${format(new Date(), "yyyy-MM-dd")}.pdf`);
}
