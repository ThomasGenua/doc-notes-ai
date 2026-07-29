import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SYSTEM = `You are a clinical pre-charting assistant. Given a patient's chart context for an upcoming appointment, write ONE concise paragraph (4-6 sentences) summarizing what the clinician needs to know before walking in: active problems, key meds, recent labs/vitals trends, allergies, last visit's plan, and anything outstanding. Be specific, no filler.`;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { appointmentId, force } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY")!;
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

    const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);

    // Cache check
    if (!force) {
      const { data: cached } = await admin
        .from("appointment_briefs")
        .select("brief, generated_at")
        .eq("appointment_id", appointmentId)
        .eq("physician_id", user.id)
        .maybeSingle();
      if (cached) {
        return new Response(JSON.stringify({ brief: cached.brief, cached: true, generated_at: cached.generated_at }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    const { data: appt, error: apptErr } = await admin
      .from("appointments").select("*").eq("id", appointmentId).maybeSingle();
    if (apptErr || !appt) throw new Error("Appointment not found");
    if (appt.physician_id !== user.id) {
      return new Response(JSON.stringify({ error: "Forbidden" }), {
        status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const patientId = appt.patient_id;
    const [patient, problems, meds, labs, vitals, notes] = await Promise.all([
      admin.from("patients").select("first_name, last_name, date_of_birth, gender, allergies, medical_history, current_medications").eq("id", patientId).maybeSingle(),
      admin.from("patient_problems").select("problem_name, icd_code, status, severity").eq("patient_id", patientId).limit(20),
      admin.from("prescriptions").select("medication_name, dosage, frequency, status").eq("patient_id", patientId).limit(20),
      admin.from("lab_results").select("test_name, value, unit, is_abnormal, test_date").eq("patient_id", patientId).order("test_date", { ascending: false }).limit(10),
      admin.from("vitals").select("blood_pressure_systolic, blood_pressure_diastolic, heart_rate, weight, recorded_at").eq("patient_id", patientId).order("recorded_at", { ascending: false }).limit(3),
      admin.from("patient_notes").select("chief_complaint, diagnosis, treatment_plan, created_at").eq("patient_id", patientId).order("created_at", { ascending: false }).limit(2),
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

    // Record the disclosure before making it. This assembles the patient's
    // problems, medications, labs, vitals and recent notes into a single
    // payload for a third-party processor, so it is logged even though the
    // chart reads themselves happen server-side under the service role.
    const { error: auditError } = await userClient.rpc("log_phi_disclosure", {
      p_physician_id: user.id,
      p_patient_id: patientId,
      p_destination: "ai:pre-chart-brief",
      p_detail: {
        provider: "google/gemini-2.5-flash via ai.gateway.lovable.dev",
        appointment_id: appointmentId,
        sections: ["problems", "medications", "labs", "vitals", "notes"],
      },
    });
    if (auditError) {
      console.error("pre-chart-brief: disclosure audit failed, refusing to send", auditError);
      return new Response(JSON.stringify({ error: "Unable to record disclosure; request refused" }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const aiResp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: `Appointment: ${appt.appointment_type || "visit"}${appt.notes ? ` — ${appt.notes}` : ""}\n\nChart:\n${JSON.stringify(ctx, null, 2)}` },
        ],
      }),
    });

    if (aiResp.status === 429 || aiResp.status === 402) {
      return new Response(JSON.stringify({ error: aiResp.status === 429 ? "Rate limited" : "Credits exhausted" }), {
        status: aiResp.status, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!aiResp.ok) throw new Error("AI gateway error");

    const data = await aiResp.json();
    const brief = data.choices?.[0]?.message?.content?.trim() || "No brief generated.";

    await admin.from("appointment_briefs").upsert({
      appointment_id: appointmentId,
      patient_id: patientId,
      physician_id: user.id,
      brief,
      generated_at: new Date().toISOString(),
    }, { onConflict: "appointment_id" });

    return new Response(JSON.stringify({ brief, cached: false }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("pre-chart-brief error", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
