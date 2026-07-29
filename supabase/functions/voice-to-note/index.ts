import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SOAP_GENERATION_PROMPT = `You are a medical transcription AI. Given a voice transcript from a physician encounter, generate a structured SOAP note.

Format your response as follows:

SUBJECTIVE:
[Patient's chief complaint, history of present illness, review of systems, and any patient-reported information]

OBJECTIVE:
[Physical examination findings, vital signs, and observable data]

ASSESSMENT:
[Clinical impressions, differential diagnoses, and working diagnoses with ICD-10 codes when possible]

PLAN:
[Treatment plan, medications, orders, referrals, patient education, and follow-up]

Guidelines:
- Extract all clinically relevant information from the transcript
- Use standard medical abbreviations where appropriate
- If information is missing for a section, note "Not documented" or leave reasonable placeholders
- Maintain professional medical documentation standards
- Include pertinent positives and negatives mentioned
- Format lists with numbers or bullets for clarity`;

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing authorization header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) {
      return new Response(JSON.stringify({ error: "Invalid or expired token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { transcript, patientContext } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");

    if (!LOVABLE_API_KEY) {
      throw new Error("LOVABLE_API_KEY is not configured");
    }

    if (!transcript || transcript.trim().length === 0) {
      return new Response(JSON.stringify({ error: "No transcript provided" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log("Processing voice transcript, length:", transcript.length);

    // Build context-aware prompt
    let userMessage = `Please convert the following voice transcript into a structured SOAP note:\n\n${transcript}`;
    
    if (patientContext) {
      userMessage = `Patient Context:\n- Name: ${patientContext.name || 'Unknown'}\n- Age: ${patientContext.age || 'Unknown'}\n- Known Allergies: ${patientContext.allergies?.join(', ') || 'None documented'}\n- Current Medications: ${patientContext.medications?.join(', ') || 'None documented'}\n- Active Problems: ${patientContext.problems?.join(', ') || 'None documented'}\n\n${userMessage}`;
    }

    // Record the disclosure before making it. If it cannot be recorded the
    // transcript does not leave the system — an unlogged disclosure of PHI to
    // a third-party processor is the thing this is meant to prevent.
    const { error: auditError } = await userClient.rpc("log_phi_disclosure", {
      p_physician_id: user.id,
      p_patient_id: patientContext?.id ?? null,
      p_destination: "ai:voice-to-note",
      p_detail: {
        provider: "google/gemini-2.5-flash via ai.gateway.lovable.dev",
        transcript_chars: transcript.length,
        included_patient_context: Boolean(patientContext),
      },
    });
    if (auditError) {
      console.error("voice-to-note: disclosure audit failed, refusing to send", auditError);
      return new Response(JSON.stringify({ error: "Unable to record disclosure; request refused" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        messages: [
          { role: "system", content: SOAP_GENERATION_PROMPT },
          { role: "user", content: userMessage },
        ],
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("AI gateway error:", response.status, errorText);

      if (response.status === 429) {
        return new Response(JSON.stringify({ error: "Rate limit exceeded. Please try again later." }), {
          status: 429,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (response.status === 402) {
        return new Response(JSON.stringify({ error: "Payment required. Please add credits." }), {
          status: 402,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ error: "AI service error" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const data = await response.json();
    const soapNote = data.choices?.[0]?.message?.content || "";

    console.log("Successfully generated SOAP note");

    return new Response(JSON.stringify({ soapNote }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Voice to note error:", error);
    return new Response(JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
