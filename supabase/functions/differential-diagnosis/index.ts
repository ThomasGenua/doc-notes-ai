import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { guardDisclosure } from "../_shared/phiDisclosure.ts";

const MODEL = 'google/gemini-2.5-flash';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

serve(async (req) => {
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

    const { symptoms, patientContext } = await req.json();

    if (!symptoms) {
      return new Response(
        JSON.stringify({ error: 'Symptoms are required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const refused = await guardDisclosure(userClient, corsHeaders, {
      physicianId: user.id,
      patientId: patientContext?.id ?? null,
      destination: 'differential-diagnosis',
      model: MODEL,
      detail: {
        symptom_chars: String(symptoms).length,
        included_patient_context: Boolean(patientContext),
      },
    });
    if (refused) return refused;

    const LOVABLE_API_KEY = Deno.env.get('LOVABLE_API_KEY');
    if (!LOVABLE_API_KEY) {
      throw new Error('LOVABLE_API_KEY is not configured');
    }

    const systemPrompt = `You are an expert clinical decision support system for physicians. Generate differential diagnoses based on the presented symptoms and patient context.

IMPORTANT: You are assisting licensed physicians, not providing direct patient care. Your suggestions support clinical decision-making.

For each differential diagnosis, provide: name, probability (high/moderate/low), clinical reasoning, red flags, suggested workup.

Also produce a "citations" array grounding the differential in real primary literature or major guidelines (NEJM, JAMA, Lancet, Cochrane, USPSTF, ACC/AHA, ADA, IDSA, etc.). Only cite sources you are confident exist — prefer PubMed/PMID or DOI URLs; do NOT fabricate PMIDs, DOIs, or URLs. If uncertain, cite the guideline body rather than inventing a paper.

Return ONLY a JSON object matching this schema (no markdown fence):
{
  "differentials": [
    {
      "name": "Diagnosis Name",
      "probability": "high|moderate|low",
      "reasoning": "Explanation of why this fits the presentation",
      "redFlags": ["Red flag 1", "Red flag 2"],
      "suggestedWorkup": ["Test 1", "Test 2", "Referral"]
    }
  ],
  "citations": [
    { "n": 1, "title": "...", "source": "Journal or Guideline body, Year", "url": "https://pubmed.ncbi.nlm.nih.gov/... or https://doi.org/..." }
  ]
}

Provide 3-5 diagnoses ranked by probability. Include at least one "can't miss" diagnosis even if lower probability.`;

    const userPrompt = `Please generate a differential diagnosis for the following presentation:

SYMPTOMS AND FINDINGS:
${symptoms}

${patientContext || ''}

Generate a ranked differential diagnosis with reasoning, red flags, and suggested workup for each.`;

    console.log('Calling Lovable AI for differential diagnosis...');

    const response = await fetch('https://ai.gateway.lovable.dev/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${LOVABLE_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.3,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Lovable AI error:', response.status, errorText);
      
      if (response.status === 429) {
        return new Response(
          JSON.stringify({ error: 'Rate limit exceeded. Please try again in a moment.' }),
          { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      if (response.status === 402) {
        return new Response(
          JSON.stringify({ error: 'AI credits exhausted. Please contact support.' }),
          { status: 402, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      
      throw new Error(`AI gateway error: ${response.status}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content;

    if (!content) {
      throw new Error('No content in AI response');
    }

    // Parse the JSON from the response
    let differentials;
    let citations: Array<{ n?: number; title: string; source?: string; url?: string }> = [];
    try {
      // Try to extract JSON from markdown code blocks if present
      const jsonMatch = content.match(/```(?:json)?\s*([\s\S]*?)```/);
      const jsonStr = jsonMatch ? jsonMatch[1] : content;
      const parsed = JSON.parse(jsonStr.trim());
      differentials = parsed.differentials || parsed;
      if (Array.isArray(parsed.citations)) citations = parsed.citations;
    } catch (parseError) {
      console.error('JSON parse error:', parseError);
      console.log('Raw content:', content);
      
      // Fallback: generate structured response from text
      differentials = [
        {
          name: 'Unable to parse AI response',
          probability: 'moderate',
          reasoning: content.substring(0, 500),
          redFlags: ['Please review the raw AI response'],
          suggestedWorkup: ['Consider re-running the analysis'],
        }
      ];
    }

    console.log('Successfully generated differential diagnosis');

    return new Response(
      JSON.stringify({ differentials, citations }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error: unknown) {
    console.error('Differential diagnosis error:', error);
    const errorMessage = error instanceof Error ? error.message : 'Failed to generate differential diagnosis';
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
