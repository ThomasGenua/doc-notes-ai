import { supabase } from "@/integrations/supabase/client";

/**
 * HIPAA §164.524 / GDPR Art. 15 — Patient Right-of-Access export.
 * Collects a patient's full clinical record from every table the physician
 * has access to and returns a structured bundle, plus a human-readable
 * markdown summary suitable for handing to the patient.
 */

export interface PatientAccessBundle {
  generated_at: string;
  schema_version: "1.0";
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
  insurance: unknown[];
  care_plans: unknown[];
}

const TABLE_QUERIES: Array<{ key: keyof PatientAccessBundle; table: string }> = [
  { key: "problems", table: "patient_problems" },
  { key: "medications", table: "prescriptions" },
  { key: "vitals", table: "vitals" },
  { key: "lab_orders", table: "lab_orders" },
  { key: "lab_results", table: "lab_results" },
  { key: "immunizations", table: "immunizations" },
  { key: "notes", table: "patient_notes" },
  { key: "appointments", table: "appointments" },
  { key: "documents_manifest", table: "patient_documents" },
  { key: "insurance", table: "patient_insurance" },
  { key: "care_plans", table: "care_plans" },
];

export async function buildPatientAccessBundle(
  patientId: string
): Promise<PatientAccessBundle> {
  const bundle: PatientAccessBundle = {
    generated_at: new Date().toISOString(),
    schema_version: "1.0",
    patient: null,
    problems: [],
    medications: [],
    vitals: [],
    lab_orders: [],
    lab_results: [],
    immunizations: [],
    allergies: [],
    notes: [],
    appointments: [],
    documents_manifest: [],
    insurance: [],
    care_plans: [],
  };

  const { data: patient } = await supabase
    .from("patients")
    .select("*")
    .eq("id", patientId)
    .maybeSingle();
  bundle.patient = patient ?? null;
  // Allergies are stored as JSONB column on patients in this schema
  bundle.allergies = (patient as { allergies?: unknown[] } | null)?.allergies ?? [];

  await Promise.all(
    TABLE_QUERIES.map(async ({ key, table }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data } = await (supabase as any)
        .from(table)
        .select("*")
        .eq("patient_id", patientId);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (bundle as any)[key] = data ?? [];
    })
  );

  return bundle;
}

function fmt(v: unknown): string {
  if (v == null || v === "") return "—";
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

export function bundleToMarkdown(b: PatientAccessBundle): string {
  const p = (b.patient ?? {}) as Record<string, unknown>;
  const lines: string[] = [];
  lines.push(`# Patient Record — Right-of-Access Export`);
  lines.push(`Generated: ${b.generated_at}`);
  lines.push(`Schema version: ${b.schema_version}`);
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
      const o = r as Record<string, unknown>;
      lines.push(`- ${cols.map((c) => `**${c}:** ${fmt(o[c])}`).join(" · ")}`);
    });
    if (rows.length > 200) lines.push(`_…${rows.length - 200} more truncated in summary; full data in JSON._`);
    lines.push("");
  };

  section("Allergies", b.allergies, ["allergen", "reaction", "severity"]);
  section("Problems", b.problems, ["icd_code", "description", "status", "onset_date"]);
  section("Medications", b.medications, ["medication_name", "dosage", "frequency", "status"]);
  section("Vitals", b.vitals, ["recorded_at", "blood_pressure_systolic", "blood_pressure_diastolic", "heart_rate", "temperature"]);
  section("Lab Results", b.lab_results, ["test_name", "value", "unit", "reference_range", "collected_at"]);
  section("Immunizations", b.immunizations, ["vaccine_name", "administered_date", "lot_number"]);
  section("Notes", b.notes, ["created_at", "note_type", "chief_complaint"]);
  section("Appointments", b.appointments, ["scheduled_at", "status", "reason"]);
  section("Documents", b.documents_manifest, ["file_name", "document_type", "created_at"]);
  section("Care Plans", b.care_plans, ["title", "status", "start_date"]);
  section("Insurance", b.insurance, ["payer_name", "member_id", "group_number", "is_primary"]);

  lines.push("---");
  lines.push("This export was provided under HIPAA §164.524 / GDPR Art. 15.");
  lines.push("Contact your provider with corrections under §164.526 / Art. 16.");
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
    a.click();
    URL.revokeObjectURL(url);
  };

  writeBlob(`${safe}_record_${stamp}.json`, "application/json", JSON.stringify(b, null, 2));
  writeBlob(`${safe}_record_${stamp}.md`, "text/markdown", bundleToMarkdown(b));
}
