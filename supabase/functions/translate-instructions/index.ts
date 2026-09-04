// Translates clinician-written patient instructions into the patient's
// preferred language. The physician's session token scopes the initial read
// through RLS; the write-back uses the service role only to set
// translated_text/status on that one row.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { createOpenAICompatible } from "npm:@ai-sdk/openai-compatible";
import { generateText } from "npm:ai";
import { z } from "npm:zod";

const BodySchema = z.object({ instruction_id: z.string().uuid() });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return new Response(JSON.stringify({ error: "Missing bearer token" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: "instruction_id is required" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const lovableKey = Deno.env.get("LOVABLE_API_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey || !lovableKey) {
    return new Response(JSON.stringify({ error: "Server is not configured" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // The user-scoped client decides whether this physician owns the row at all.
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: row, error: fetchError } = await userClient
    .from("patient_instructions")
    .select("id, source_text, language, translated_text, status")
    .eq("id", parsed.data.instruction_id)
    .maybeSingle();

  if (fetchError) {
    return new Response(JSON.stringify({ error: fetchError.message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  if (!row) {
    return new Response(JSON.stringify({ error: "Instruction not found" }), {
      status: 404,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  if (row.translated_text) {
    return new Response(JSON.stringify({ status: "translated", translated_text: row.translated_text }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const languageName = LANGUAGES[row.language]?.label;
  if (!languageName) {
    return new Response(JSON.stringify({ error: `Unsupported language: ${row.language}` }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const provider = createOpenAICompatible({
    name: "lovable",
    baseURL: "https://ai.gateway.lovable.dev/v1",
    headers: { "Lovable-API-Key": lovableKey },
  });

  try {
    const { text } = await generateText({
      model: provider("google/gemini-3.1-flash-lite"),
      prompt:
        `Translate the following patient instructions into ${languageName}. ` +
        "Keep the reading level plain (about 6th grade), preserve medication names, doses and numbers exactly, " +
        "and return only the translation with no preamble.\n\n" +
        row.source_text,
    });
    const translated = text.trim();
    if (!translated) throw new Error("Empty translation");

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
    const { error: updateError } = await admin
      .from("patient_instructions")
      .update({ translated_text: translated, status: "translated", error: null })
      .eq("id", row.id);

    if (updateError) {
      await admin.from("patient_instructions").update({ status: "error", error: updateError.message }).eq("id", row.id);
      return new Response(JSON.stringify({ error: updateError.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ status: "translated", translated_text: translated }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Translation failed";
    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
    await admin.from("patient_instructions").update({ status: "error", error: message }).eq("id", row.id);
    return new Response(JSON.stringify({ error: message }), {
      status: 502,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

const LANGUAGES: Record<string, { label: string }> = {
  es: { label: "Spanish" },
  fr: { label: "French" },
  zh: { label: "Simplified Chinese" },
  vi: { label: "Vietnamese" },
  tl: { label: "Tagalog" },
  ar: { label: "Arabic" },
  pt: { label: "Portuguese" },
  hi: { label: "Hindi" },
};
