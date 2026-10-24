import { apiPost } from "@/lib/api/client";

/**
 * Physician-scoped snapshot of the tables named in the manifest. This is not
 * a certification of legal completeness, and does not embed attachment files.
 */

export interface PatientAccessBundle {
  generated_at: string;
  schema_version: "2.0";
  patient: Record<string, unknown> | null;
  problems: unknown[];
  medications: unknown[];
  vitals: unknown[];
  lab_orders: unknown[];
  lab_results: unknown[];
  immunizations: unknown[];
  allergies: unknown[];
  notes: unknown[];
  appointments: unknown[];
  documents_manifest: unknown[];
  document_text_reviews?: unknown[];
  audio_review_indexes?: unknown[];
  task_handoffs?: unknown[];
  task_handoff_events?: unknown[];
  insurance: unknown[];
  care_plans: unknown[];
  instructions: unknown[];
  instruction_versions: unknown[];
  instruction_reviews: unknown[];
  instruction_drafts: unknown[];
  note_revisions: unknown[];
  note_addenda: unknown[];
  note_cosignatures: unknown[];
  saved_letters?: unknown[];
  manifest: { snapshot: string; counts: Record<string, number>; included_tables: string[]; exclusions: string[] };
}

export async function buildPatientAccessBundle(
  patientId: string
): Promise<PatientAccessBundle> {
  const { data, error } = await apiPost<PatientAccessBundle>(`/patients/${encodeURIComponent(patientId)}/access-export`, {});
  if (error || !data) throw new Error(error?.message ?? 'Record export could not be completed');
  return data;
}

function fmt(v: unknown): string {
  if (v == null || v === "") return "—";
  if (v instanceof Date) return v.toISOString();
  const value = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return value.replace(/[\\`*_{}[\]()#+.!|<>]/g, '\\$&').replace(/\r?\n/g, ' / ');
}

export function bundleToMarkdown(b: PatientAccessBundle): string {
  const p = (b.patient ?? {}) as Record<string, unknown>;
  const lines: string[] = [];
  lines.push(`# Patient Record — Right-of-Access Export`);
  lines.push(`Generated: ${b.generated_at}`);
  lines.push(`Schema version: ${b.schema_version}`);
  lines.push('This is a summary. The accompanying JSON contains the complete rows for the tables listed below.');
  lines.push(`Included tables: ${b.manifest.included_tables.join(', ')}`);
  for (const exclusion of b.manifest.exclusions) lines.push(`Not included: ${exclusion}`);
  lines.push("");
  lines.push(`## Demographics`);
  lines.push(`- Name: ${fmt(p.full_name ?? `${p.first_name ?? ""} ${p.last_name ?? ""}`)}`);
  lines.push(`- DOB: ${fmt(p.date_of_birth)}`);
  lines.push(`- Sex: ${fmt(p.gender ?? p.sex)}`);
  lines.push(`- MRN: ${fmt(p.mrn)}`);
  lines.push(`- Phone: ${fmt(p.phone)}`);
  lines.push(`- Email: ${fmt(p.email)}`);
  lines.push("");

  const section = (title: string, rows: unknown[], cols: string[]) => {
    lines.push(`## ${title} (${rows.length})`);
    if (!rows.length) {
      lines.push("_None on record._");
      lines.push("");
      return;
    }
    rows.slice(0, 200).forEach((r) => {
      if (!r || typeof r !== 'object') { lines.push(`- ${fmt(r)}`); return; }
      const o = r as Record<string, unknown>;
      lines.push(`- ${cols.map((c) => `**${c}:** ${fmt(o[c])}`).join(" · ")}`);
    });
    if (rows.length > 200) lines.push(`_…${rows.length - 200} more truncated in summary; full data in JSON._`);
    lines.push("");
  };

  section("Allergies", b.allergies, ["allergen", "reaction", "severity"]);
  section('Saved letters', b.saved_letters ?? [], ['kind', 'title', 'text', 'created_at', 'content_hash']);
  section('Document text reviews', b.document_text_reviews ?? [], ['document_id', 'state', 'language', 'reviewed_at', 'pages']);
  section('Audio review indexes', b.audio_review_indexes ?? [], ['note_id', 'status', 'model', 'timing', 'segments', 'speaker_roles', 'speaker_links']);
  section('Task handoffs', b.task_handoffs ?? [], ['task_id', 'title', 'instructions', 'assignee_id', 'state', 'due_date']);
  section('Task handoff events', b.task_handoff_events ?? [], ['handoff_id', 'actor_id', 'action', 'version', 'created_at']);
  section("Problems", b.problems, ["icd_code", "description", "status", "onset_date"]);
  section("Medications", b.medications, ["medication_name", "dosage", "frequency", "status"]);
  section("Vitals", b.vitals, ["recorded_at", "blood_pressure_systolic", "blood_pressure_diastolic", "heart_rate", "temperature"]);
  section("Lab Results", b.lab_results, ["test_name", "value", "unit", "reference_range", "collected_at"]);
  section("Lab Orders", b.lab_orders, ["created_at", "status", "tests"]);
  section("Immunizations", b.immunizations, ["vaccine_name", "administered_date", "lot_number"]);
  section("Notes", b.notes, ["created_at", "note_type", "chief_complaint"]);
  section("Appointments", b.appointments, ["scheduled_at", "status", "reason"]);
  section("Documents", b.documents_manifest, ["file_name", "document_type", "created_at"]);
  section("Care Plans", b.care_plans, ["title", "status", "start_date"]);
  section("Insurance", b.insurance, ["payer_name", "member_id", "group_number", "is_primary"]);
  section("Note revisions", b.note_revisions, ["note_id", "created_at"]);
  section("Note addenda", b.note_addenda, ["note_id", "created_at", "body", "reason"]);
  section("Note co-signatures", b.note_cosignatures, ["note_id", "signed_at"]);
  section("Patient instructions", b.instructions, ["created_at", "language", "source_text", "translated_text"]);
  section("Instruction history", b.instruction_versions, ["occurred_at", "content_version", "change_reason"]);
  section("Instruction reviews", b.instruction_reviews, ["occurred_at", "action", "content_hash"]);
  section("Unsent instruction drafts", b.instruction_drafts, ["updated_at", "state", "language", "source_text"]);

  lines.push("---");
  lines.push("Contact your provider for missing attachments, other records, or corrections. Review the scope before sharing this sensitive download.");
  return lines.join("\n");
}

export function downloadAccessBundle(b: PatientAccessBundle) {
  const p = (b.patient ?? {}) as Record<string, unknown>;
  const name =
    (p.full_name as string) ||
    `${p.first_name ?? "patient"}_${p.last_name ?? ""}`.trim() ||
    "patient";
  const safe = name.replace(/[^a-z0-9_-]+/gi, "_");
  const stamp = b.generated_at.replace(/[:.]/g, "-");

  const writeBlob = (filename: string, mime: string, body: string) => {
    const blob = new Blob([body], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  writeBlob(`${safe}_record_${stamp}.json`, "application/json", JSON.stringify(b, null, 2));
  writeBlob(`${safe}_record_${stamp}.md`, "text/markdown", bundleToMarkdown(b));
}
