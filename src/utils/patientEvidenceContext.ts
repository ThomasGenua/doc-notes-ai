import { supabase } from "@/integrations/supabase/client";

/**
 * Build a compact clinical context block for the Evidence search from a patient's chart.
 * Fetches active problems, active prescriptions, and recent labs, plus allergies from patients.
 */
export async function buildPatientEvidenceContext(patientId: string): Promise<string> {
  const [patientRes, problemsRes, rxRes, labsRes] = await Promise.all([
    supabase
      .from("patients")
      .select("first_name, last_name, date_of_birth, gender, allergies, medical_history")
      .eq("id", patientId)
      .maybeSingle(),
    supabase
      .from("patient_problems")
      .select("problem_name, status, icd10_code")
      .eq("patient_id", patientId)
      .eq("status", "active")
      .limit(20),
    supabase
      .from("prescriptions")
      .select("medication_name, dosage, frequency, status")
      .eq("patient_id", patientId)
      .eq("status", "active")
      .limit(20),
    supabase
      .from("lab_results")
      .select("test_name, value, unit, is_abnormal, test_date")
      .eq("patient_id", patientId)
      .order("test_date", { ascending: false })
      .limit(8),
  ]);

  const p = patientRes.data;
  const lines: string[] = [];
  if (p) {
    const age = p.date_of_birth
      ? Math.floor((Date.now() - new Date(p.date_of_birth).getTime()) / (365.25 * 24 * 3600 * 1000))
      : null;
    lines.push(
      `Patient: ${p.first_name} ${p.last_name}${age !== null ? `, ${age}y` : ""}${
        p.gender ? `, ${p.gender}` : ""
      }`,
    );
    if (p.allergies?.length) lines.push(`Allergies: ${p.allergies.join(", ")}`);
    if (p.medical_history?.length) lines.push(`History: ${p.medical_history.join("; ")}`);
  }

  const problems = problemsRes.data ?? [];
  if (problems.length) {
    lines.push(
      "Active problems: " +
        problems
          .map((x) => `${x.problem_name}${x.icd10_code ? ` (${x.icd10_code})` : ""}`)
          .join("; "),
    );
  }

  const meds = rxRes.data ?? [];
  if (meds.length) {
    lines.push(
      "Active medications: " +
        meds
          .map((m) => [m.medication_name, m.dosage, m.frequency].filter(Boolean).join(" "))
          .join("; "),
    );
  }

  const labs = labsRes.data ?? [];
  if (labs.length) {
    lines.push(
      "Recent labs: " +
        labs
          .map(
            (l) =>
              `${l.test_name} ${l.value}${l.unit ? " " + l.unit : ""}${
                l.is_abnormal ? " (abnormal)" : ""
              }`,
          )
          .join("; "),
    );
  }

  return lines.join("\n");
}
