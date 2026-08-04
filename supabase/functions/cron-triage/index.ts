// Polls untriaged patient portal messages and classifies them.
// Invoked by pg_cron. This runs with the service-role key and reads portal messages
// across every practice, so platform JWT verification alone is not sufficient
// authorization: any signed-in user holds a valid JWT. Callers must also present
// CRON_SECRET.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { recordDisclosure } from "../_shared/phiDisclosure.ts";

const MODEL = "google/gemini-2.5-flash";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

// Constant-time compare so a wrong secret can't be recovered by timing the response.
function secretMatches(provided: string | null, expected: string): boolean {
  if (!provided || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

const SYSTEM = `You are an inbox triage assistant for a clinical practice. Classify the patient portal message and draft a brief professional reply.

Categories: clinical | refill | billing | admin
Urgency: urgent (red flags, possible emergency) | high (same-day) | normal (1-2 days) | low (informational)`;

const TOOL = {
  type: "function",
  function: {
    name: "triage",
    description: "Triage a patient message",
    parameters: {
      type: "object",
      properties: {
        category: { type: "string", enum: ["clinical", "refill", "billing", "admin"] },
        urgency: { type: "string", enum: ["urgent", "high", "normal", "low"] },
        suggested_reply: { type: "string" },
      },
      required: ["category", "urgency", "suggested_reply"],
      additionalProperties: false,
    },
  },
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    // Fail closed: an unset CRON_SECRET disables the endpoint rather than
    // leaving it open to any authenticated caller.
    const CRON_SECRET = Deno.env.get("CRON_SECRET");
    if (!CRON_SECRET || !secretMatches(req.headers.get("x-cron-secret"), CRON_SECRET)) {
      return new Response(JSON.stringify({ error: "Forbidden" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY")!;
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(SUPABASE_URL, SERVICE_KEY);

    // physician_id and patient_id are selected for the disclosure audit rather
    // than the triage itself — a row has to name whose chart left the system.
    const { data: msgs, error } = await admin
      .from("portal_messages")
      .select("id, subject, content, physician_id, patient_id")
      .eq("sender_type", "patient")
      .is("triaged_at", null)
      .order("created_at", { ascending: true })
      .limit(25);
    if (error) throw error;

    let processed = 0;
    const errors: string[] = [];

    for (const m of msgs ?? []) {
      try {
        // No session here, so the disclosure is attributed to the message's
        // own physician with a null actor — a system-initiated disclosure,
        // which is what it is. Same shape as cron-briefs.
        const logged = await recordDisclosure(admin, {
          physicianId: m.physician_id,
          patientId: m.patient_id ?? null,
          destination: "cron-triage",
          model: MODEL,
          detail: {
            message_id: m.id,
            content_chars: (m.content ?? "").length,
            included_subject: Boolean(m.subject),
          },
        });
        if (!logged) {
          errors.push(`msg ${m.id}: disclosure audit failed, skipped`);
          continue;
        }

        const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: MODEL,
            messages: [
              { role: "system", content: SYSTEM },
              { role: "user", content: `Subject: ${m.subject}\n\n${m.content}` },
            ],
            tools: [TOOL],
            tool_choice: { type: "function", function: { name: "triage" } },
          }),
        });
        if (!resp.ok) {
          errors.push(`msg ${m.id}: ${resp.status}`);
          continue;
        }
        const data = await resp.json();
        const args = data?.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
        if (!args) { errors.push(`msg ${m.id}: no tool_call`); continue; }
        const parsed = JSON.parse(args);
        await admin.from("portal_messages")
          .update({
            category: parsed.category,
            urgency: parsed.urgency,
            suggested_reply: parsed.suggested_reply,
            triaged_at: new Date().toISOString(),
          })
          .eq("id", m.id);
        processed++;
      } catch (e) {
        errors.push(`msg ${m.id}: ${e instanceof Error ? e.message : "err"}`);
      }
    }

    console.log(`cron-triage: processed ${processed}, errors ${errors.length}`);
    return new Response(JSON.stringify({ processed, errors }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("cron-triage error", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "unknown" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
