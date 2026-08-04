import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { recordDisclosure } from "../_shared/phiDisclosure.ts";

const MODEL = "google/gemini-2.5-flash";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SYSTEM = `You are an inbox triage assistant for a clinical practice. For a patient portal message, classify it and draft a brief, professional reply the clinician can edit.

Return strictly via the provided tool. Categories:
- clinical: symptoms, lab questions, medical concerns
- refill: medication refills/renewals
- billing: invoices, insurance, payment
- admin: appointments, paperwork, forms, general

Urgency:
- urgent: red flags, severe symptoms, possible emergency → recommend they call 911 or the office
- high: needs same-day clinician attention
- normal: standard response within 1-2 days
- low: informational/no clinical action`;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { messageIds } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY")!;
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const userClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);

    let query = admin.from("portal_messages").select("id, subject, content, sender_type, patient_id")
      .eq("physician_id", user.id)
      .eq("sender_type", "patient")
      .is("triaged_at", null);
    if (Array.isArray(messageIds) && messageIds.length > 0) {
      query = query.in("id", messageIds);
    } else {
      query = query.limit(20);
    }

    const { data: messages, error: fetchErr } = await query;
    if (fetchErr) throw fetchErr;
    if (!messages || messages.length === 0) {
      return new Response(JSON.stringify({ processed: 0 }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const tool = {
      type: "function",
      function: {
        name: "triage",
        description: "Triage and reply",
        parameters: {
          type: "object",
          properties: {
            category: { type: "string", enum: ["clinical", "refill", "billing", "admin"] },
            urgency: { type: "string", enum: ["urgent", "high", "normal", "low"] },
            suggested_reply: { type: "string", description: "Professional 2-4 sentence reply for clinician to edit and send" },
          },
          required: ["category", "urgency", "suggested_reply"],
          additionalProperties: false,
        },
      },
    };

    let processed = 0;
    const skipped: string[] = [];
    for (const m of messages) {
      // One disclosure per message, because each names a different patient.
      // A batch that cannot be logged skips that message and carries on rather
      // than failing the whole run — the same choice cron-briefs makes, for the
      // same reason: one unloggable item should not strand the rest.
      const logged = await recordDisclosure(userClient, {
        physicianId: user.id,
        patientId: m.patient_id ?? null,
        destination: "triage-message",
        model: MODEL,
        detail: {
          message_id: m.id,
          content_chars: (m.content ?? "").length,
          included_subject: Boolean(m.subject),
        },
      });
      if (!logged) {
        skipped.push(m.id);
        continue;
      }

      const aiResp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: MODEL,
          messages: [
            { role: "system", content: SYSTEM },
            { role: "user", content: `Subject: ${m.subject}\n\nMessage:\n${m.content}` },
          ],
          tools: [tool],
          tool_choice: { type: "function", function: { name: "triage" } },
        }),
      });

      if (aiResp.status === 429 || aiResp.status === 402) {
        return new Response(JSON.stringify({ error: aiResp.status === 429 ? "Rate limited" : "Credits exhausted" }), {
          status: aiResp.status, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (!aiResp.ok) {
        console.error("AI error", await aiResp.text());
        continue;
      }

      const data = await aiResp.json();
      const args = data.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
      if (!args) continue;
      const parsed = JSON.parse(args);

      await admin.from("portal_messages").update({
        category: parsed.category,
        urgency: parsed.urgency,
        suggested_reply: parsed.suggested_reply,
        triaged_at: new Date().toISOString(),
      }).eq("id", m.id);
      processed++;
    }

    // Reported rather than swallowed: a caller that asked for 20 and got 18
    // should be able to tell that two were withheld, not assume they were clean.
    return new Response(JSON.stringify({ processed, skipped: skipped.length }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("triage-message error", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
