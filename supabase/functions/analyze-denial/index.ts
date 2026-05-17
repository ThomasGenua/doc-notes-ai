import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const { mode, claim, denialReason, denialCode, issues, payerName } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY")!;

    const isAppeal = mode === "appeal";
    const sys = isAppeal
      ? `You are a US medical billing specialist. Given a denied claim, write a concise, professional appeal letter body (3-5 short paragraphs) that:
1) Identifies the claim and the denial reason
2) Argues why the claim should be reconsidered (medical necessity, correct coding, timely filing, authorization on file, etc.)
3) References any supporting documentation the practice should attach
4) Requests reprocessing with a clear next step
Return JSON: { "rootCause": string, "correctiveAction": string, "appealLetter": string, "suggestedAttachments": string[] }. No prose outside the JSON.`
      : `You are a US medical billing specialist. Given a claim with pre-submission scrubber issues, return JSON with:
{ "rootCause": string, "correctiveAction": string (1-2 sentences), "suggestedFields": { [field: string]: string }, "riskLevel": "low"|"medium"|"high" }. No prose outside the JSON.`;

    const userPayload = isAppeal
      ? `Payer: ${payerName ?? "Unknown"}\nDenial code: ${denialCode ?? "N/A"}\nDenial reason: ${denialReason}\nClaim: ${JSON.stringify(claim ?? {}, null, 2)}`
      : `Scrubber issues:\n- ${(issues ?? []).join("\n- ")}\n\nClaim: ${JSON.stringify(claim ?? {}, null, 2)}`;

    const aiResp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        messages: [
          { role: "system", content: sys },
          { role: "user", content: userPayload },
        ],
        response_format: { type: "json_object" },
      }),
    });

    if (aiResp.status === 429 || aiResp.status === 402) {
      return new Response(
        JSON.stringify({ error: aiResp.status === 429 ? "Rate limited" : "Credits exhausted" }),
        { status: aiResp.status, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    if (!aiResp.ok) throw new Error("AI gateway error");

    const data = await aiResp.json();
    const raw = data.choices?.[0]?.message?.content ?? "{}";
    let parsed: any = {};
    try { parsed = JSON.parse(raw); } catch { parsed = { raw }; }

    return new Response(JSON.stringify(parsed), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
