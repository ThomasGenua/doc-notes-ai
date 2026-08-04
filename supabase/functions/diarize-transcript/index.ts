// Speaker attribution for encounter transcripts.
//
// Neither dictation path produces speaker labels: the browser's
// SpeechRecognition API emits one undifferentiated stream, and the gateway's
// transcription endpoint returns plain text. Acoustic diarization would need a
// model that returns per-speaker segments, which is not available here — so
// this infers turns from the language instead ("what brings you in today"
// is the clinician; "it's been hurting since Tuesday" is the patient).
//
// That distinction matters clinically and is surfaced in the UI: the labels are
// a reading of the text, not a measurement of the audio, and a transcript where
// both parties speak similarly will be split imperfectly. The turns are an aid
// to review and a better prompt for SOAP generation; they are not evidence of
// who said what.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const DIARIZATION_PROMPT = `You are a medical transcription editor. You are given the raw, unpunctuated-by-speaker transcript of a clinical encounter, captured from a single microphone with no speaker separation.

Split it into consecutive speaker turns.

Return ONLY valid JSON of the form:
{ "turns": [ { "speaker": "clinician" | "patient" | "other", "text": "..." } ] }

Rules:
- Use "clinician" for the physician, nurse, or other care team member: history-taking questions, exam narration, counselling, plan statements.
- Use "patient" for the person being seen: symptom reports, history, questions about their own care.
- Use "other" for a family member, caregiver, or interpreter when the transcript makes that clear. Do not guess "other" — prefer "patient" or "clinician" when uncertain.
- Preserve the original wording exactly. Do not paraphrase, correct grammar, summarise, or add content. You are only inserting turn boundaries and labels.
- Every word of the input must appear in exactly one turn, in the original order.
- Merge consecutive turns by the same speaker into one turn.
- If the transcript is clearly a single-speaker dictation rather than a conversation (a clinician narrating a note), return one turn with speaker "clinician".`;

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing authorization header" }, 401);

    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "Invalid or expired token" }, 401);

    const { transcript, patientId } = await req.json();
    if (!transcript || typeof transcript !== "string" || transcript.trim().length < 20) {
      return json({ error: "Transcript is required (min 20 chars)" }, 400);
    }

    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) return json({ error: "Diarization is not configured" }, 500);

    // Same rule as every other function that sends PHI off-platform: the
    // disclosure is recorded first, and a failure to record it stops the send.
    const { error: auditError } = await userClient.rpc("log_phi_disclosure", {
      p_physician_id: user.id,
      p_patient_id: patientId ?? null,
      p_destination: "ai:diarize-transcript",
      p_detail: {
        provider: "google/gemini-2.5-flash via ai.gateway.lovable.dev",
        transcript_chars: transcript.length,
      },
    });
    if (auditError) {
      console.error("diarize-transcript: disclosure audit failed, refusing to send", auditError);
      return json({ error: "Unable to record disclosure; request refused" }, 500);
    }

    const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: DIARIZATION_PROMPT },
          { role: "user", content: `Transcript:\n\n${transcript}` },
        ],
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("AI gateway error:", response.status, detail);
      if (response.status === 429) return json({ error: "Rate limit exceeded. Please try again later." }, 429);
      if (response.status === 402) return json({ error: "Payment required. Please add credits." }, 402);
      return json({ error: "AI service error" }, 500);
    }

    const data = await response.json();
    const raw = data.choices?.[0]?.message?.content ?? "";

    let turns: Array<{ speaker: string; text: string }> = [];
    try {
      turns = JSON.parse(raw)?.turns ?? [];
    } catch {
      console.error("diarize-transcript: model returned non-JSON");
      return json({ error: "Could not parse speaker turns" }, 502);
    }

    // A malformed speaker label is downgraded rather than rejected — a turn
    // with the right text and a vague label is still useful for review.
    const cleaned = turns
      .filter((t) => t && typeof t.text === "string" && t.text.trim().length > 0)
      .map((t) => ({
        speaker: t.speaker === "clinician" || t.speaker === "patient" ? t.speaker : "other",
        text: t.text.trim(),
      }));

    if (cleaned.length === 0) {
      return json({ error: "No speaker turns returned" }, 502);
    }

    return json({ turns: cleaned });
  } catch (error) {
    console.error("Diarize transcript error:", error);
    return json({ error: error instanceof Error ? error.message : "Unknown error" }, 500);
  }
});
