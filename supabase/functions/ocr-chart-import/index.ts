import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const SYSTEM_PROMPT = `You are a medical records OCR + extraction engine.
Given an image of a scanned medical chart, extract the structured clinical content.
Return ONLY valid JSON matching this schema:
{
  "raw_text": string,                  // full OCR'd text
  "demographics": { "name"?: string, "dob"?: string, "mrn"?: string },
  "problems":   [ { "description": string, "icd10"?: string } ],
  "medications":[ { "name": string, "dosage"?: string, "frequency"?: string } ],
  "allergies":  [ { "allergen": string, "reaction"?: string } ],
  "vitals":     [ { "label": string, "value": string } ],
  "notes":      string                 // brief clinician-readable summary
}
If a field is unknown, omit it. Do not invent data.`;

serve(async (req) => {
  if (req.method === "OPTIONS")
    return new Response(null, { headers: corsHeaders });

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

    const { imageBase64, mimeType } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY not configured");
    if (!imageBase64) throw new Error("imageBase64 required");

    // Record the disclosure before making it. The scanned page routinely
    // carries identifiers (name, DOB, MRN); the patient is not yet known to
    // the system at import time, so this is attributed to the importing
    // clinician with a null patient.
    const { error: auditError } = await userClient.rpc("log_phi_disclosure", {
      p_physician_id: user.id,
      p_patient_id: null,
      p_destination: "ai:ocr-chart-import",
      p_detail: {
        provider: "google/gemini-2.5-flash via ai.gateway.lovable.dev",
        mime_type: mimeType || "image/png",
        image_bytes: Math.floor((imageBase64.length * 3) / 4),
      },
    });
    if (auditError) {
      console.error("ocr-chart-import: disclosure audit failed, refusing to send", auditError);
      return new Response(JSON.stringify({ error: "Unable to record disclosure; request refused" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const dataUrl = `data:${mimeType || "image/png"};base64,${imageBase64}`;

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
            { role: "system", content: SYSTEM_PROMPT },
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: "Extract structured chart data from this scanned page.",
                },
                { type: "image_url", image_url: { url: dataUrl } },
              ],
            },
          ],
        }),
      }
    );

    if (!response.ok) {
      const txt = await response.text();
      throw new Error(`AI gateway: ${response.status} ${txt}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content ?? "{}";
    const match = content.match(/\{[\s\S]*\}/);
    const parsed = match ? JSON.parse(match[0]) : { raw_text: content };

    return new Response(JSON.stringify(parsed), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("ocr-chart-import error:", e);
    const message = e instanceof Error ? e.message : String(e);
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
