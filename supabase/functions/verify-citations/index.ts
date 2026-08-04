// Checks that AI-produced citations refer to papers that actually exist.
//
// The evidence-search, differential-diagnosis, clinical-decision-support and
// treatment-suggestions prompts all instruct the model not to fabricate PMIDs,
// DOIs or URLs. Nothing ever checked whether it complied. A clinician reading
// a cited answer has no way to tell a real reference from a confident-sounding
// invention, and the citation list is precisely the part of the answer that
// makes the rest of it feel trustworthy.
//
// Each citation is resolved against a public registry — PubMed by PMID,
// Crossref by DOI, or a PubMed title search when the model supplied neither —
// and the registry's title is graded against the claimed one.
//
// The result is advisory and the UI says so. 'not_found' means this check
// could not find it, which for a guideline document, a book chapter, or a
// paper newer than the registry index is not the same as proof it is invented.
//
// No PHI leaves the platform here. The outbound requests carry paper titles
// and identifiers, never the clinical question or the patient context that
// produced them, so this records no disclosure — unlike every function that
// talks to the model gateway.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { authenticate } from "../_shared/auth.ts";
import type { Citation } from "../_shared/citations.ts";
import { NCBI_GAP_MS, sleep, verifyCitation } from "../_shared/citationLookup.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** An answer carries a handful of citations; a request asking for hundreds is not one. */
const MAX_CITATIONS = 25;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    // Authenticated because this spends the practice's NCBI rate-limit budget,
    // not because the content is sensitive.
    const caller = await authenticate(req, corsHeaders);
    if (caller instanceof Response) return caller;

    const { citations } = await req.json();
    if (!Array.isArray(citations)) return json({ error: "citations array required" }, 400);
    if (citations.length === 0) return json({ citations: [] });
    if (citations.length > MAX_CITATIONS) {
      return json({ error: `Too many citations (max ${MAX_CITATIONS})` }, 400);
    }

    // Sequential, to stay inside NCBI's 3/second limit. A handful of citations
    // at ~350ms each sits well within an edge function's budget, and being
    // throttled would turn checkable citations into 'unchecked'.
    const verified: Citation[] = [];
    for (let i = 0; i < citations.length; i++) {
      if (i > 0) await sleep(NCBI_GAP_MS);
      const citation = citations[i] as Citation;
      verified.push({ ...citation, verification: await verifyCitation(citation) });
    }

    return json({ citations: verified });
  } catch (e) {
    console.error("verify-citations error", e);
    return json({ error: e instanceof Error ? e.message : "Unknown error" }, 500);
  }
});
