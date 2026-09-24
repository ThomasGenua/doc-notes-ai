import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import { httpHref } from '@/lib/htmlEscape';
import { inEnglish, type Translate } from '@/lib/uiMessages';

/**
 * Client-side view of citation verification.
 *
 * The statuses mirror server/src/citations/citations.ts. They are
 * duplicated rather than imported because the edge functions are a separate
 * Deno program with its own module graph; keeping the two in step matters, so
 * the meanings are spelled out here rather than left implicit.
 */
export type VerificationStatus = 'verified' | 'mismatch' | 'not_found' | 'unchecked';

export interface CitationVerification {
  status: VerificationStatus;
  source?: 'pubmed' | 'crossref';
  pmid?: string;
  doi?: string;
  resolvedTitle?: string;
  similarity?: number;
}

export interface Citation {
  n?: number;
  title: string;
  source?: string;
  url?: string;
  verification?: CitationVerification;
}

/**
 * How each status is worded.
 *
 * The wording is deliberate. 'not_found' is "not found", never "fabricated":
 * guideline documents, book chapters, and papers newer than the registry index
 * legitimately fail to resolve, and a tool that cries wolf on those will be
 * ignored when it matters. 'mismatch' is the strong signal — a real identifier
 * pointing at a different paper is the shape a hallucinated citation takes.
 */
export function verificationWording(
  status: VerificationStatus,
  ui: Translate = inEnglish,
): { label: string; description: string } {
  switch (status) {
    case 'verified':
      return { label: ui('Verified'), description: ui('Resolved to a matching record in PubMed or Crossref.') };
    case 'mismatch':
      return {
        label: ui('Does not match'),
        description: ui(
          'The identifier resolves, but to a different paper than the one cited. Treat this reference as unreliable.',
        ),
      };
    case 'not_found':
      return {
        label: ui('Not found'),
        description: ui(
          'No matching record was found. Guidelines, book chapters and very recent papers may legitimately not resolve — check it yourself before relying on it.',
        ),
      };
    case 'unchecked':
      return {
        label: ui('Not checked'),
        description: ui('The lookup could not be completed. This says nothing about whether the source is real.'),
      };
  }
}

/** How each status is presented, in English. */
export const VERIFICATION_PRESENTATION: Record<
  VerificationStatus,
  { label: string; description: string; tone: 'positive' | 'warning' | 'danger' | 'neutral' }
> = {
  verified: { ...verificationWording('verified'), tone: 'positive' },
  mismatch: { ...verificationWording('mismatch'), tone: 'danger' },
  not_found: { ...verificationWording('not_found'), tone: 'warning' },
  unchecked: { ...verificationWording('unchecked'), tone: 'neutral' },
};

/**
 * Widens citations to the generated `Json` column type.
 *
 * Supabase's `Json` only admits object types carrying an index signature,
 * which a named interface never does. The values are plain strings and numbers
 * that round-trip through jsonb unchanged, so the assertion is kept to this one
 * boundary rather than repeated at each call site.
 */
export function citationsToJson(citations: Citation[]): Json {
  return citations as unknown as Json;
}

/**
 * Canonical link for a citation, preferring the registry record once one has
 * actually been found.
 *
 * Only 'verified' and 'mismatch' mean an identifier resolved to a real record.
 * A 'not_found' PMID is one the registry has no entry for, and a 'unchecked'
 * one was never looked up — building a PubMed URL from either would replace
 * the model's own link with a dead page and imply the identifier is
 * authoritative when it is precisely the thing in doubt.
 *
 * Linking a mismatch to the registry is deliberate: seeing which paper the
 * identifier really points at is the whole reason that status exists.
 */
export function citationHref(citation: Citation): string | undefined {
  const v = citation.verification;
  const resolved = v?.status === 'verified' || v?.status === 'mismatch';

  if (resolved && v?.pmid) return `https://pubmed.ncbi.nlm.nih.gov/${v.pmid}/`;
  if (resolved && v?.doi) return `https://doi.org/${v.doi}`;
  // Unverified: the URL is whatever the model wrote, so only an http(s) link
  // becomes an href.
  return httpHref(citation.url);
}

export interface VerificationSummary {
  total: number;
  verified: number;
  problems: number;
  checked: boolean;
}

export function summarizeVerification(citations: Citation[]): VerificationSummary {
  const withStatus = citations.filter((c) => c.verification);
  return {
    total: citations.length,
    verified: citations.filter((c) => c.verification?.status === 'verified').length,
    // Mismatches and not-founds are counted together for the headline: both
    // mean "do not lean on this without looking". 'unchecked' is excluded —
    // failing to check a source is not evidence against it.
    problems: citations.filter(
      (c) => c.verification?.status === 'mismatch' || c.verification?.status === 'not_found',
    ).length,
    // Every citation, not merely some. A headline reading "1/3 verified" over
    // a list where two were never examined presents them as failures. The
    // per-citation badges stay accurate regardless; it is only the aggregate
    // that would mislead, so the aggregate is withheld.
    checked: citations.length > 0 && withStatus.length === citations.length,
  };
}

/**
 * Verifies a citation list, returning the input unchanged if the check fails.
 *
 * Never throws. A verification outage must not break the answer a clinician is
 * reading — unverified citations are the status quo everywhere else in this
 * app, so degrading to it is safe.
 */
export async function verifyCitations(citations: Citation[]): Promise<Citation[]> {
  if (citations.length === 0) return citations;
  try {
    const { data, error } = await supabase.functions.invoke('verify-citations', {
      body: { citations },
    });
    if (error) throw error;
    const verified = (data as { citations?: Citation[] } | null)?.citations;
    return Array.isArray(verified) && verified.length === citations.length ? verified : citations;
  } catch (e) {
    console.warn('citation verification failed', e);
    return citations;
  }
}
