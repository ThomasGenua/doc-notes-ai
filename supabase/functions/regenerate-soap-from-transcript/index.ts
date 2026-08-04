import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { authenticate } from '../_shared/auth.ts';
import { guardDisclosure } from '../_shared/phiDisclosure.ts';

const LOVABLE_API_KEY = Deno.env.get('LOVABLE_API_KEY');
const MODEL = 'google/gemini-2.5-flash';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    if (!LOVABLE_API_KEY) {
      return new Response(JSON.stringify({ error: 'Missing LOVABLE_API_KEY' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const caller = await authenticate(req, corsHeaders);
    if (caller instanceof Response) return caller;

    const { transcript, patientName, chiefComplaint, patientId } = await req.json();
    if (!transcript || typeof transcript !== 'string' || transcript.trim().length < 10) {
      return new Response(JSON.stringify({ error: 'Transcript is required (min 10 chars)' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // A visit transcript is the least redacted artefact in the chart — it
    // carries whatever was said in the room, including the patient's name.
    const refused = await guardDisclosure(caller.client, corsHeaders, {
      physicianId: caller.user.id,
      patientId: patientId ?? null,
      destination: 'regenerate-soap-from-transcript',
      model: MODEL,
      detail: {
        transcript_chars: transcript.length,
        included_patient_name: Boolean(patientName),
        included_chief_complaint: Boolean(chiefComplaint),
      },
    });
    if (refused) return refused;

    const system = `You are a clinical documentation assistant. Convert the provided visit transcript into a structured SOAP note.
Use these sections in order, each on its own line prefixed with the header:
Subjective:
Objective:
Assessment:
Plan:
Keep language clinical, concise, and faithful to the transcript. Do NOT invent findings, vitals, or diagnoses that are not stated or clearly implied.`;

    const userMsg = `Patient: ${patientName || 'Unknown'}
Chief Complaint: ${chiefComplaint || 'Not specified'}

Transcript:
${transcript}`;

    const resp = await fetch('https://ai.gateway.lovable.dev/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: userMsg },
        ],
      }),
    });

    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      return new Response(JSON.stringify({ error: `AI gateway error: ${resp.status} ${text}` }), {
        status: resp.status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const data = await resp.json();
    const soap = data?.choices?.[0]?.message?.content ?? '';

    return new Response(JSON.stringify({ soap }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
