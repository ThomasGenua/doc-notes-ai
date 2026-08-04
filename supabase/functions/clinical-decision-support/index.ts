import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { guardDisclosure } from "../_shared/phiDisclosure.ts";

const MODEL = "google/gemini-2.5-flash";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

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

    const { patientContext, extraContext } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY is not configured");

    const refused = await guardDisclosure(userClient, corsHeaders, {
      physicianId: user.id,
      patientId: patientContext?.id ?? null,
      destination: "clinical-decision-support",
      model: MODEL,
      detail: {
        sections: ["allergies", "medications", "problems", "recentLabs"].filter(
          (k) => Array.isArray(patientContext?.[k]) && patientContext[k].length > 0,
        ),
        included_extra_context: Boolean(extraContext),
      },
    });
    if (refused) return refused;

    const systemPrompt = `You are a clinical decision support assistant for physicians. Given a patient's context (medications, allergies, conditions), provide evidence-based guideline recommendations.

Be concise, practical, and cite relevant clinical guidelines (e.g., ADA, AHA, USPSTF) when applicable.

Format your response as a clear list of actionable recommendations grouped by category:
- Screening & Prevention
- Medication Management
- Monitoring & Follow-up
- Patient Education

Use inline numbered citations like [1][2] where a recommendation maps to a specific guideline or trial. Only cite sources you are confident exist (real guidelines or landmark papers). Do NOT fabricate PMIDs, DOIs, or URLs.

Return ONLY a JSON object (no markdown fence):
{
  "recommendations": "markdown-formatted recommendations with inline [1][2] citations",
  "citations": [
    { "n": 1, "title": "...", "source": "Guideline body or Journal, Year", "url": "https://..." }
  ]
}`;

    const userMessage = `Patient Context:
Name: ${patientContext.name || 'Unknown'}
Allergies: ${(patientContext.allergies || []).join(', ') || 'None documented'}
Current Medications: ${(patientContext.medications || []).join(', ') || 'None documented'}
Active Problems: ${(patientContext.problems || []).join(', ') || 'None documented'}
Recent Labs: ${(patientContext.recentLabs || []).map((l: any) => `${l.name}: ${l.value} ${l.unit || ''}`).join(', ') || 'None available'}

Please provide clinical guideline-based recommendations for this patient.${extraContext ? `\n\n---\nAdditional context from clinician:\n${extraContext}` : ''}`;

    const response = await fetch(
      "https://ai.gateway.lovable.dev/v1/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${LOVABLE_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: MODEL,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userMessage },
          ],
          response_format: { type: "json_object" },
        }),
      }
    );

    if (!response.ok) {
      if (response.status === 429) {
        return new Response(
          JSON.stringify({ error: "Rate limit exceeded. Please try again later." }),
          { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (response.status === 402) {
        return new Response(
          JSON.stringify({ error: "AI credits exhausted. Please add funds." }),
          { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const errText = await response.text();
      console.error("AI gateway error:", response.status, errText);
      throw new Error("AI gateway error");
    }

    const data = await response.json();
    const raw = data.choices?.[0]?.message?.content || "";
    let recommendations = raw || "No recommendations generated.";
    let citations: Array<{ n?: number; title: string; source?: string; url?: string }> = [];
    try {
      const cleaned = raw.replace(/^```json\s*|\s*```$/g, "").trim();
      const parsed = JSON.parse(cleaned);
      if (typeof parsed.recommendations === "string") recommendations = parsed.recommendations;
      if (Array.isArray(parsed.citations)) citations = parsed.citations;
    } catch {
      // fall back to raw text
    }

    return new Response(
      JSON.stringify({ recommendations, citations }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e) {
    console.error("CDS error:", e);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
