import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { authenticate } from "../_shared/auth.ts";
import { guardDisclosure } from "../_shared/phiDisclosure.ts";

const MODEL = "google/gemini-2.5-flash";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const caller = await authenticate(req, corsHeaders);
    if (caller instanceof Response) return caller;

    const { subject, content, tone, patientId } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY")!;

    // The whole point of this function is to send a patient's own words to the
    // model, so there is no version of it that is not a disclosure.
    const refused = await guardDisclosure(caller.client, corsHeaders, {
      physicianId: caller.user.id,
      patientId: patientId ?? null,
      destination: "draft-message-reply",
      model: MODEL,
      detail: {
        message_chars: (content ?? "").length,
        included_subject: Boolean(subject),
      },
    });
    if (refused) return refused;

    const sys = `You draft brief, professional patient portal replies for a clinician. ${tone ? `Tone: ${tone}.` : ""} 2-4 sentences. Empathetic, clear, no medical advice beyond what's safe in writing. End with a clear next step.`;

    const aiResp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: sys },
          { role: "user", content: `Subject: ${subject}\n\nPatient message:\n${content}` },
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
    const draft = data.choices?.[0]?.message?.content?.trim() || "";
    return new Response(JSON.stringify({ draft }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
