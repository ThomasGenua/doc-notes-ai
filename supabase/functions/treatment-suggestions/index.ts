import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { guardDisclosure } from "../_shared/phiDisclosure.ts";

const MODEL = "google/gemini-2.5-flash";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const TREATMENT_SUGGESTION_PROMPT = `You are a clinical decision support AI. Based on the patient information provided, generate evidence-based treatment suggestions.

For each suggestion, provide:
1. Recommendation (specific and actionable)
2. Evidence Level (A, B, or C)
3. Source/Guideline (e.g., ACC/AHA 2023, JNC 8, IDSA 2022)
4. Considerations (contraindications, monitoring, alternatives)

Categories to consider:
- Medication adjustments
- Recommended labs/imaging
- Preventive care due
- Specialist referrals
- Lifestyle modifications
- Monitoring parameters

Important:
- Consider drug-drug interactions with current medications
- Note any allergies that may affect recommendations
- Adjust for patient demographics (age, comorbidities)
- Flag urgent/critical recommendations
- Provide alternatives when applicable

Return ONLY a JSON object (no markdown fence):
{
  "suggestions": "markdown-formatted treatment recommendations with inline [1][2] citations",
  "citations": [
    { "n": 1, "title": "...", "source": "Guideline body or Journal, Year", "url": "https://..." }
  ]
}

Only cite sources you are confident exist (real guidelines or landmark trials). Do NOT fabricate PMIDs, DOIs, or URLs.`;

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

    const { patient, extraContext } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");

    if (!LOVABLE_API_KEY) {
      throw new Error("LOVABLE_API_KEY is not configured");
    }

    if (!patient) {
      return new Response(JSON.stringify({ error: "No patient data provided" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const refused = await guardDisclosure(userClient, corsHeaders, {
      physicianId: user.id,
      patientId: patient?.id ?? null,
      destination: "treatment-suggestions",
      model: MODEL,
      detail: {
        sections: ["allergies", "medications", "problems", "recentLabs", "vitals"].filter(
          (k) => Array.isArray(patient?.[k]) && patient[k].length > 0,
        ),
        included_extra_context: Boolean(extraContext),
      },
    });
    if (refused) return refused;

    console.log("Generating treatment suggestions for patient:", patient.name);

    // Build comprehensive patient context
    const patientContext = `
Patient Information:
- Name: ${patient.name}
- Age: ${patient.age || 'Unknown'}
- Gender: ${patient.gender || 'Unknown'}

Allergies:
${patient.allergies?.length > 0 ? patient.allergies.map((a: string) => `- ${a}`).join('\n') : '- No known allergies'}

Active Problems/Diagnoses:
${patient.problems?.length > 0 ? patient.problems.map((p: string) => `- ${p}`).join('\n') : '- No documented problems'}

Current Medications:
${patient.medications?.length > 0 ? patient.medications.map((m: string) => `- ${m}`).join('\n') : '- No current medications'}

Recent Lab Results:
${patient.recentLabs?.length > 0 ? patient.recentLabs.map((l: any) => `- ${l.name}: ${l.value} ${l.unit || ''} ${l.isAbnormal ? '(ABNORMAL)' : ''}`).join('\n') : '- No recent labs'}

Recent Vitals:
${patient.vitals ? `- BP: ${patient.vitals.bp || 'N/A'}
- HR: ${patient.vitals.hr || 'N/A'}
- Weight: ${patient.vitals.weight || 'N/A'}` : '- No recent vitals'}

Last Visit: ${patient.lastVisit || 'Unknown'}
`;

    const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: TREATMENT_SUGGESTION_PROMPT },
          { role: "user", content: `Based on this patient's clinical information, provide treatment recommendations:\n\n${patientContext}${extraContext ? `\n\n---\nAdditional context from clinician:\n${extraContext}` : ''}` },
        ],
        response_format: { type: "json_object" },
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("AI gateway error:", response.status, errorText);

      if (response.status === 429) {
        return new Response(JSON.stringify({ error: "Rate limit exceeded." }), {
          status: 429,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (response.status === 402) {
        return new Response(JSON.stringify({ error: "Payment required." }), {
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
    const raw = data.choices?.[0]?.message?.content || "";
    let suggestions = raw;
    let citations: Array<{ n?: number; title: string; source?: string; url?: string }> = [];
    try {
      const cleaned = raw.replace(/^```json\s*|\s*```$/g, "").trim();
      const parsed = JSON.parse(cleaned);
      if (typeof parsed.suggestions === "string") suggestions = parsed.suggestions;
      if (Array.isArray(parsed.citations)) citations = parsed.citations;
    } catch {
      // keep raw text
    }

    console.log("Successfully generated treatment suggestions");

    return new Response(JSON.stringify({ suggestions, citations }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Treatment suggestions error:", error);
    return new Response(JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
