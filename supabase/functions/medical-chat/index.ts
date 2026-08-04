import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { guardDisclosure } from "../_shared/phiDisclosure.ts";

const MODEL = "google/gemini-2.5-flash";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MEDICAL_SYSTEM_PROMPT = `You are an AI clinical assistant for physicians. Your role is to provide evidence-based medical information to support clinical decision-making.

Your capabilities include:
- Differential diagnosis generation based on symptoms and findings
- Treatment guideline recommendations (cite guidelines like ACC/AHA, JNC, IDSA when relevant)
- Drug interaction checking and safety information
- Lab result interpretation with clinical context
- Clinical calculations (GFR, MELD, CHADS-VASC, etc.)
- Dosing recommendations based on patient factors

Important guidelines:
1. Always recommend verification with current clinical guidelines
2. Note when specialist consultation may be appropriate
3. Consider patient-specific factors (age, comorbidities, allergies)
4. Cite evidence levels when discussing recommendations
5. Be concise but thorough
6. Format responses with clear headers and bullet points for readability
7. If information is outside your training data, acknowledge limitations

Remember: Your responses are for clinical decision support only. The treating physician is responsible for all patient care decisions.`;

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

    const { messages, patientContext } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");

    if (!LOVABLE_API_KEY) {
      throw new Error("LOVABLE_API_KEY is not configured");
    }

    // Clinicians paste chart content into this box freely, so the whole
    // conversation is treated as a disclosure rather than trying to judge
    // which turns carry PHI. patientContext is logged when the caller sends
    // it; today's chat client does not, so most rows name no patient.
    const refused = await guardDisclosure(userClient, corsHeaders, {
      physicianId: user.id,
      patientId: patientContext?.id ?? null,
      destination: "medical-chat",
      model: MODEL,
      detail: {
        message_count: Array.isArray(messages) ? messages.length : 0,
        prompt_chars: Array.isArray(messages)
          ? messages.reduce((n: number, m: { content?: string }) => n + (m?.content?.length ?? 0), 0)
          : 0,
        included_patient_context: Boolean(patientContext),
      },
    });
    if (refused) return refused;

    console.log("Sending request to Lovable AI with", messages.length, "messages");

    const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: MEDICAL_SYSTEM_PROMPT },
          ...messages,
        ],
        stream: true,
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
        return new Response(JSON.stringify({ error: "Payment required. Please add credits to your workspace." }), {
          status: 402,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      
      return new Response(JSON.stringify({ error: "AI service error" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log("Streaming response from AI gateway");

    return new Response(response.body, {
      headers: { ...corsHeaders, "Content-Type": "text/event-stream" },
    });
  } catch (error) {
    console.error("Medical chat error:", error);
    return new Response(JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
