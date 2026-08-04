import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';

/**
 * Client-side view of citation verification.
 *
 * The statuses mirror supabase/functions/_shared/citations.ts. They are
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
 * How each status is presented.
 *
 * The wording is deliberate. 'not_found' is "not found", never "fabricated":
 * guideline documents, book chapters, and papers newer than the registry index
 * legitimately fail to resolve, and a tool that cries wolf on those will be
 * ignored when it matters. 'mismatch' is the strong signal — a real identifier
 * pointing at a different paper is the shape a hallucinated citation takes.
 */
export const VERIFICATION_PRESENTATION: Record<
  VerificationStatus,
  { label: string; description: string; tone: 'positive' | 'warning' | 'danger' | 'neutral' }
> = {
  verified: {
    label: 'Verified',
    description: 'Resolved to a matching record in PubMed or Crossref.',
    tone: 'positive',
  },
  mismatch: {
    label: 'Does not match',
    description:
      'The identifier resolves, but to a different paper than the one cited. Treat this reference as unreliable.',
    tone: 'danger',
  },
  not_found: {
    label: 'Not found',
    description:
      'No matching record was found. Guidelines, book chapters and very recent papers may legitimately not resolve — check it yourself before relying on it.',
    tone: 'warning',
  },
  unchecked: {
    label: 'Not checked',
    description: 'The lookup could not be completed. This says nothing about whether the source is real.',
    tone: 'neutral',
  },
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

/** Canonical link for a confirmed record, preferring the registry over the model's URL. */
export function citationHref(citation: Citation): string | undefined {
  const v = citation.verification;
  if (v?.pmid) return `https://pubmed.ncbi.nlm.nih.gov/${v.pmid}/`;
  if (v?.doi) return `https://doi.org/${v.doi}`;
  return citation.url;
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
    // mean "do not lean on this without looking".
    problems: citations.filter(
      (c) => c.verification?.status === 'mismatch' || c.verification?.status === 'not_found',
    ).length,
    checked: withStatus.length > 0,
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
