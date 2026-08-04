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

    const { mode, claim, denialReason, denialCode, issues, payerName } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY")!;

    const isAppeal = mode === "appeal";

    // The claim object is serialised into the prompt whole, so whatever
    // identifiers and diagnosis codes it carries go with it. Billing data is
    // PHI; being about money rather than care does not exempt it.
    const refused = await guardDisclosure(caller.client, corsHeaders, {
      physicianId: caller.user.id,
      patientId: claim?.patient_id ?? claim?.patientId ?? null,
      destination: "analyze-denial",
      model: MODEL,
      detail: {
        mode: isAppeal ? "appeal" : "scrub",
        claim_id: claim?.id ?? null,
        denial_code: denialCode ?? null,
        issue_count: Array.isArray(issues) ? issues.length : 0,
      },
    });
    if (refused) return refused;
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
        model: MODEL,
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
