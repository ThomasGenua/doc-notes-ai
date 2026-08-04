import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { guardDisclosure } from "../_shared/phiDisclosure.ts";

const MODEL = 'google/gemini-2.5-flash';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface CDISuggestion {
  type: 'specificity' | 'missing_diagnosis' | 'hcc' | 'coding';
  severity: 'info' | 'warning' | 'critical';
  current: string;
  suggested: string;
  rationale: string;
  icd10?: string;
}

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const userClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) {
      return new Response(JSON.stringify({ error: 'Invalid or expired token' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { noteContent, patientId } = await req.json();
    console.log('CDI analysis request received, note length:', noteContent?.length);

    if (!noteContent) {
      return new Response(
        JSON.stringify({ error: 'Note content is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Note the host: this function posts to api.lovable.dev, not the
    // ai.gateway.lovable.dev every other function uses, so the destination is
    // recorded explicitly rather than taking the default.
    const refused = await guardDisclosure(userClient, corsHeaders, {
      physicianId: user.id,
      patientId: patientId ?? null,
      destination: 'clinical-documentation',
      model: MODEL,
      host: 'api.lovable.dev',
      detail: { note_chars: noteContent.length },
    });
    if (refused) return refused;

    const lovableApiKey = Deno.env.get('LOVABLE_API_KEY');
    if (!lovableApiKey) {
      console.error('LOVABLE_API_KEY not configured');
      return new Response(
        JSON.stringify({ error: 'AI service not configured' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const systemPrompt = `You are a Clinical Documentation Improvement (CDI) specialist. Analyze the clinical note and provide suggestions to improve documentation quality, coding accuracy, and capture appropriate diagnoses.

Focus on:
1. SPECIFICITY: Identify vague diagnoses that need more specific coding (e.g., "diabetes" should specify type, complications)
2. MISSING DIAGNOSES: Identify conditions mentioned but not formally diagnosed
3. HCC/RAF: Identify Hierarchical Condition Categories that affect risk adjustment
4. CODING: Suggest ICD-10 codes for documented conditions

Return a JSON array of suggestions with this format:
{
  "suggestions": [
    {
      "type": "specificity|missing_diagnosis|hcc|coding",
      "severity": "info|warning|critical",
      "current": "what's currently documented",
      "suggested": "what should be documented",
      "rationale": "brief explanation",
      "icd10": "optional ICD-10 code"
    }
  ]
}

If the documentation is complete and well-coded, return an empty suggestions array.`;

    console.log('Calling AI for CDI analysis...');
    
    const response = await fetch('https://api.lovable.dev/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${lovableApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Analyze this clinical note:\n\n${noteContent}` }
        ],
        temperature: 0.3,
        max_tokens: 2000
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('AI API error:', response.status, errorText);
      throw new Error(`AI API error: ${response.status}`);
    }

    const aiResponse = await response.json();
    const content = aiResponse.choices?.[0]?.message?.content || '';
    console.log('AI response received, length:', content.length);

    // Parse the JSON from the response
    let suggestions: CDISuggestion[] = [];
    try {
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        suggestions = parsed.suggestions || [];
      }
    } catch (parseError) {
      console.error('Failed to parse AI response:', parseError);
      suggestions = [];
    }

    console.log(`Found ${suggestions.length} CDI suggestions`);

    return new Response(
      JSON.stringify({ suggestions, patientId }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error: unknown) {
    console.error('CDI analysis error:', error);
    const message = error instanceof Error ? error.message : 'Unknown error';
    return new Response(
      JSON.stringify({ error: message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
