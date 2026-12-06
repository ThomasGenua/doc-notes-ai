import { refuseLegacyEgress } from '../ai/legacy-egress.js';
import { Router, type Express } from 'express';
import { authenticate } from '../middleware.js';
import type { Citation } from './citations.js';
import { NCBI_GAP_MS, sleep, verifyCitation } from './lookup.js';

/**
 * Checks that AI-produced citations refer to papers that actually exist.
 *
 * Ported from the verify-citations edge function. The evidence-search,
 * differential-diagnosis, clinical-decision-support and treatment-suggestions
 * prompts all instruct the model not to fabricate PMIDs, DOIs or URLs, and
 * nothing ever checked whether it complied. A clinician reading a cited answer
 * has no way to tell a real reference from a confident-sounding invention, and
 * the citation list is precisely the part of the answer that makes the rest of
 * it feel trustworthy.
 *
 * Each citation is resolved against a public registry — PubMed by PMID,
 * Crossref by DOI, or a PubMed title search when the model supplied neither —
 * and the registry's title is graded against the claimed one.
 *
 * The result is advisory and the UI says so. 'not_found' means this check could
 * not find it, which for a guideline document, a book chapter, or a paper newer
 * than the registry index is not the same as proof it is invented.
 *
 * No PHI leaves the platform here, which is why — alone among the outbound
 * calls this server makes — it records no disclosure. The requests carry paper
 * titles and identifiers, never the clinical question or the patient context
 * that produced them.
 */

/** An answer carries a handful of citations; a request asking for hundreds is not one. */
const MAX_CITATIONS = 25;

export function citationRoutes(app: Express): void {
  const router = Router();

  // Authenticated because this spends the practice's NCBI rate-limit budget,
  // not because the content is sensitive.
  router.post('/clinical/verify-citations', authenticate, async (request, response) => {
    const { citations } = (request.body ?? {}) as { citations?: unknown };

    if (!Array.isArray(citations)) {
      return void response.status(400).json({ error: 'citations array required' });
    }
    if (citations.length === 0) {
      return void response.json({ citations: [] });
    }
    if (citations.length > MAX_CITATIONS) {
      return void response.status(400).json({ error: `Too many citations (max ${MAX_CITATIONS})` });
    }

    // Sequential, to stay inside NCBI's 3/second limit. A handful of citations
    // at ~350ms each is well within a request budget, and being throttled would
    // turn checkable citations into 'unchecked'.
    await refuseLegacyEgress(request.actor, 'citation registry');
    const verified: Citation[] = [];
    for (let i = 0; i < citations.length; i++) {
      if (i > 0) await sleep(NCBI_GAP_MS);
      const citation = citations[i] as Citation;
      verified.push({ ...citation, verification: await verifyCitation(citation) });
    }

    return void response.json({ citations: verified });
  });

  app.use(router);
}
