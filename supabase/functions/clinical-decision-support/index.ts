import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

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
    const { patientContext } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY is not configured");

    const systemPrompt = `You are a clinical decision support assistant for physicians. Given a patient's context (medications, allergies, conditions), provide evidence-based guideline recommendations.

Be concise, practical, and cite relevant clinical guidelines (e.g., ADA, AHA, USPSTF) when applicable.

Format your response as a clear list of actionable recommendations grouped by category:
- Screening & Prevention
- Medication Management  
- Monitoring & Follow-up
- Patient Education

Keep recommendations specific and actionable.`;

    const userMessage = `Patient Context:
Name: ${patientContext.name || 'Unknown'}
Allergies: ${(patientContext.allergies || []).join(', ') || 'None documented'}
Current Medications: ${(patientContext.medications || []).join(', ') || 'None documented'}
Active Problems: ${(patientContext.problems || []).join(', ') || 'None documented'}
Recent Labs: ${(patientContext.recentLabs || []).map((l: any) => `${l.name}: ${l.value} ${l.unit || ''}`).join(', ') || 'None available'}

Please provide clinical guideline-based recommendations for this patient.`;

    const response = await fetch(
      "https://ai.gateway.lovable.dev/v1/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${LOVABLE_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "google/gemini-2.5-flash",
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userMessage },
          ],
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
    const recommendations =
      data.choices?.[0]?.message?.content || "No recommendations generated.";

    return new Response(
      JSON.stringify({ recommendations }),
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
