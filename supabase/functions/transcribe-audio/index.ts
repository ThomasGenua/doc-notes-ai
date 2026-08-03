// Server-side speech-to-text fallback.
//
// The app's dictation used to rely solely on the browser's SpeechRecognition
// API, which exists in Chrome/Edge but not Firefox and is unreliable on iOS
// Safari — clinicians on those browsers had no dictation at all. The client
// records WAV audio and posts it here; this function forwards it to Lovable AI
// and returns plain text, so both paths feed the same SOAP pipeline.
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const MAX_BYTES = 24 * 1024 * 1024;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Missing authorization header' }, 401);

    const userClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: 'Invalid or expired token' }, 401);

    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) {
      return json({ error: 'No audio file provided' }, 400);
    }
    if (file.size > MAX_BYTES) {
      return json({ error: 'Recording too large. Please record shorter segments.' }, 413);
    }

    const apiKey = Deno.env.get('LOVABLE_API_KEY');
    if (!apiKey) return json({ error: 'Transcription is not configured' }, 500);

    const upstream = new FormData();
    upstream.append('model', 'openai/gpt-4o-mini-transcribe');
    upstream.append('file', file, file.name || 'recording.wav');

    const res = await fetch('https://ai.gateway.lovable.dev/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: upstream,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      if (res.status === 429) return json({ error: 'Rate limited. Please try again shortly.' }, 429);
      if (res.status === 402) return json({ error: 'AI credits exhausted. Add credits to continue.' }, 402);
      return json({ error: `Transcription failed: ${detail || res.status}` }, res.status);
    }

    const data = await res.json();
    return json({ text: data.text ?? '' });
  } catch (err) {
    console.error('[transcribe-audio]', err);
    return json({ error: err instanceof Error ? err.message : 'Transcription failed' }, 500);
  }
});
