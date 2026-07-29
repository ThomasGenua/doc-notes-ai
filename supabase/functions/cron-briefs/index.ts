// Auto-generates pre-chart briefs for appointments starting within the next 60 minutes.
// Invoked by pg_cron. This runs with the service-role key and reads charts across
// every physician, so platform JWT verification alone is not sufficient authorization:
// any signed-in user holds a valid JWT. Callers must also present CRON_SECRET.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

// Constant-time compare so a wrong secret can't be recovered by timing the response.
function secretMatches(provided: string | null, expected: string): boolean {
  if (!provided || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

const SYSTEM = `You are a clinical pre-charting assistant. Given a patient's chart context for an upcoming appointment, write ONE concise paragraph (4-6 sentences) summarizing what the clinician needs to know before walking in: active problems, key meds, recent labs/vitals trends, allergies, last visit's plan, and anything outstanding. Be specific, no filler.`;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    // Fail closed: an unset CRON_SECRET disables the endpoint rather than
    // leaving it open to any authenticated caller.
    const CRON_SECRET = Deno.env.get("CRON_SECRET");
    if (!CRON_SECRET || !secretMatches(req.headers.get("x-cron-secret"), CRON_SECRET)) {
      return new Response(JSON.stringify({ error: "Forbidden" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY")!;
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(SUPABASE_URL, SERVICE_KEY);

    const now = new Date();
    const horizon = new Date(now.getTime() + 60 * 60 * 1000).toISOString();

    const { data: upcoming, error } = await admin
      .from("appointments")
      .select("id, patient_id, physician_id, appointment_type, notes, scheduled_at")
      .gte("scheduled_at", now.toISOString())
      .lte("scheduled_at", horizon)
      .in("status", ["scheduled", "confirmed"])
      .limit(50);
    if (error) throw error;

    const ids = (upcoming ?? []).map((a) => a.id);
    let needs = upcoming ?? [];
    if (ids.length) {
      const { data: existing } = await admin
        .from("appointment_briefs").select("appointment_id").in("appointment_id", ids);
      const have = new Set((existing ?? []).map((b) => b.appointment_id));
      needs = needs.filter((a) => !have.has(a.id));
    }

    let generated = 0;
    const errors: string[] = [];

    for (const appt of needs) {
      try {
        const [patient, problems, meds, labs, vitals, notes] = await Promise.all([
          admin.from("patients").select("first_name, last_name, date_of_birth, gender, allergies, medical_history, current_medications").eq("id", appt.patient_id).maybeSingle(),
          admin.from("patient_problems").select("problem_name, icd_code, status, severity").eq("patient_id", appt.patient_id).limit(20),
          admin.from("prescriptions").select("medication_name, dosage, frequency, status").eq("patient_id", appt.patient_id).limit(20),
          admin.from("lab_results").select("test_name, value, unit, is_abnormal, test_date").eq("patient_id", appt.patient_id).order("test_date", { ascending: false }).limit(10),
          admin.from("vitals").select("blood_pressure_systolic, blood_pressure_diastolic, heart_rate, weight, recorded_at").eq("patient_id", appt.patient_id).order("recorded_at", { ascending: false }).limit(3),
          admin.from("patient_notes").select("chief_complaint, diagnosis, treatment_plan, created_at").eq("patient_id", appt.patient_id).order("created_at", { ascending: false }).limit(2),
        ]);
        const ctx = {
          patient: patient.data,
          appointment_type: appt.appointment_type,
          appointment_notes: appt.notes,
          problems: problems.data ?? [],
          medications: meds.data ?? [],
          recent_labs: labs.data ?? [],
          recent_vitals: vitals.data ?? [],
          recent_notes: notes.data ?? [],
        };
        // Record the disclosure before making it. There is no session here, so
        // the disclosure is attributed to the appointment's physician with a
        // null actor — a system-initiated disclosure, which is exactly what it
        // is, rather than being silently unlogged.
        const { error: auditError } = await admin.rpc("log_phi_disclosure", {
          p_physician_id: appt.physician_id,
          p_patient_id: appt.patient_id,
          p_destination: "ai:cron-briefs",
          p_detail: {
            provider: "google/gemini-2.5-flash via ai.gateway.lovable.dev",
            appointment_id: appt.id,
            sections: ["problems", "medications", "labs", "vitals", "notes"],
          },
        });
        if (auditError) {
          errors.push(`appt ${appt.id}: disclosure audit failed, skipped`);
          continue;
        }

        const aiResp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "google/gemini-2.5-flash",
            messages: [
              { role: "system", content: SYSTEM },
              { role: "user", content: JSON.stringify(ctx) },
            ],
          }),
        });
        if (!aiResp.ok) { errors.push(`appt ${appt.id}: ${aiResp.status}`); continue; }
        const data = await aiResp.json();
        const brief = data?.choices?.[0]?.message?.content?.trim();
        if (!brief) { errors.push(`appt ${appt.id}: empty brief`); continue; }
        await admin.from("appointment_briefs").upsert({
          appointment_id: appt.id,
          patient_id: appt.patient_id,
          physician_id: appt.physician_id,
          brief,
          generated_at: new Date().toISOString(),
        }, { onConflict: "appointment_id" });
        generated++;
      } catch (e) {
        errors.push(`appt ${appt.id}: ${e instanceof Error ? e.message : "err"}`);
      }
    }

    console.log(`cron-briefs: generated ${generated}, errors ${errors.length}`);
    return new Response(JSON.stringify({ generated, errors }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("cron-briefs error", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "unknown" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
