import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { authenticate } from "../_shared/auth.ts";
import { guardDisclosure } from "../_shared/phiDisclosure.ts";

const MODEL = "google/gemini-2.5-pro";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SYSTEM_PROMPT = `You are an evidence-based clinical literature assistant for licensed physicians. Answer clinical questions with concise, guideline-anchored synthesis.

REQUIREMENTS:
- Cite primary literature and major guidelines: NEJM, JAMA, Lancet, BMJ, Annals, Cochrane, USPSTF, ACC/AHA, ADA, KDIGO, IDSA, GOLD, GINA, etc.
- Use numbered inline citations like [1], [2] in the answer text.
- Only cite sources you are confident exist (real trials, real guidelines, real landmark papers). Prefer PubMed/PMID or DOI URLs. Do NOT fabricate PMIDs, DOIs, or URLs.
- If uncertain about a specific citation, say so and cite the guideline body instead of inventing a paper.
- Keep the answer under 400 words. Use markdown headings and bullet points.

Return ONLY a JSON object matching this schema (no markdown fence, no prose outside JSON):
{
  "answer": "markdown answer with inline [1][2] citations",
  "citations": [
    { "n": 1, "title": "...", "source": "Journal or Guideline body, Year", "url": "https://pubmed.ncbi.nlm.nih.gov/... or https://doi.org/..." }
  ]
}`;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const caller = await authenticate(req, corsHeaders);
    if (caller instanceof Response) return caller;

    const { question, patientContext, filters, patientId } = await req.json();
    if (!question || typeof question !== "string") {
      return new Response(JSON.stringify({ error: "question required" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // A literature question is not PHI on its own, but this endpoint accepts
    // patient context to ground the answer, and clinicians write questions
    // about the patient in front of them. Logged either way.
    const refused = await guardDisclosure(caller.client, corsHeaders, {
      physicianId: caller.user.id,
      patientId: patientId ?? null,
      destination: "evidence-search",
      model: MODEL,
      detail: {
        question_chars: question.length,
        included_patient_context: Boolean(patientContext),
        filters: filters ?? null,
      },
    });
    if (refused) return refused;

    const SOURCE_INSTR: Record<string, string> = {
      guideline: "Restrict citations to major clinical practice guidelines (USPSTF, ACC/AHA, ADA, KDIGO, IDSA, GOLD, GINA, NICE, ESC, etc.). Do NOT cite individual trials unless directly referenced by the guideline.",
      trial: "Restrict citations to primary clinical trials (RCTs, landmark trials). Do NOT cite guidelines or narrative reviews.",
      "meta-analysis": "Restrict citations to systematic reviews and meta-analyses (Cochrane, JAMA/NEJM meta-analyses).",
      review: "Restrict citations to peer-reviewed narrative or scoping reviews.",
    };
    const STUDY_INSTR: Record<string, string> = {
      rct: "Prioritize randomized controlled trials.",
      cohort: "Prioritize prospective/retrospective cohort studies.",
      "case-control": "Prioritize case-control studies.",
      "cross-sectional": "Prioritize cross-sectional studies.",
      "systematic-review": "Prioritize systematic reviews.",
      "meta-analysis": "Prioritize meta-analyses.",
    };

    const filterLines: string[] = [];
    if (filters?.sourceType && filters.sourceType !== "any" && SOURCE_INSTR[filters.sourceType]) {
      filterLines.push(`SOURCE FILTER: ${SOURCE_INSTR[filters.sourceType]}`);
    }
    if (filters?.studyType && filters.studyType !== "any" && STUDY_INSTR[filters.studyType]) {
      filterLines.push(`STUDY DESIGN FILTER: ${STUDY_INSTR[filters.studyType]}`);
    }
    if (filters?.yearFrom || filters?.yearTo) {
      const from = filters.yearFrom ?? 1950;
      const to = filters.yearTo ?? new Date().getFullYear();
      filterLines.push(`YEAR RANGE FILTER: Only cite sources published between ${from} and ${to}. Exclude anything outside this range even if landmark; if the best evidence is outside this window, say so explicitly in the answer.`);
    }
    const filterBlock = filterLines.length ? `\n\nUSER FILTERS (MUST honor):\n${filterLines.join("\n")}` : "";

    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY not configured");

    const userMsg = (patientContext
      ? `Patient context:\n${patientContext}\n\nClinical question: ${question}`
      : `Clinical question: ${question}`) + filterBlock;

    const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userMsg },
        ],
        response_format: { type: "json_object" },
      }),
    });

    if (!resp.ok) {
      const t = await resp.text();
      console.error("gateway error", resp.status, t);
      if (resp.status === 429) return new Response(JSON.stringify({ error: "Rate limit exceeded" }), { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      if (resp.status === 402) return new Response(JSON.stringify({ error: "AI credits exhausted" }), { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      throw new Error("AI gateway error");
    }

    const data = await resp.json();
    const raw = data.choices?.[0]?.message?.content ?? "{}";
    let parsed: { answer: string; citations: Array<{ n: number; title: string; source: string; url?: string }> };
    try {
      const cleaned = raw.replace(/^```json\s*|\s*```$/g, "").trim();
      parsed = JSON.parse(cleaned);
    } catch {
      parsed = { answer: raw, citations: [] };
    }

    return new Response(JSON.stringify(parsed), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("evidence-search error", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
