import { z } from 'zod';
import type { ProvincialFormularyBadge } from '../provincial-formulary.js';
import { parse, WorkflowError } from './shared.js';
import type { ResearchSource } from './research.js';

export const pmidSchema = z.string().regex(/^[1-9][0-9]{0,8}$/);
export const plainQuestionSchema = z
  .string()
  .trim()
  .min(5)
  .max(800)
  .refine((v) => Array.from(v).every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127));

export type EvidenceTier = 'guideline' | 'systematic_review' | 'randomized_trial' | 'observational_or_other';

export interface DeepResearchSource extends ResearchSource {
  pmcid: string | null;
  openAccessExcerpt: string | null;
  evidenceTier: EvidenceTier;
}

/** An Ontario ODB match from the bundled snapshot. Field names are unchanged. */
export interface OdbBadgeMatch {
  term: string;
  status: 'listed' | 'limited-use' | 'non-benefit' | 'not-found' | 'outdated';
  sampleDin: string | null;
  sampleName: string | null;
  criteriaGroup: string | null;
  effective: string | null;
}

/**
 * A province outside Ontario has no bundled snapshot, so the only honest
 * answer is a labelled link-out. It deliberately carries no Ontario status,
 * sample DIN, criteria group or effective date.
 */
export type { ProvincialFormularyBadge };

/** What a formulary badge result may be: an Ontario match or a non-answer. */
export type FormularyBadgeMatch = OdbBadgeMatch | ProvincialFormularyBadge;

export interface DeepBriefClaim {
  index: number;
  pmid: string;
  sourceType: 'abstract' | 'pmc_oa';
  quote: string;
  statement: string;
}

export interface DeepBriefTableRow {
  pmid: string;
  studyLabel: string;
  design: string;
  population: string;
  intervention: string;
  keyOutcome: string;
  harmsAndLimits: string;
  quote: string;
}

export interface DeepEvidenceBriefResult {
  summary: string;
  claims: DeepBriefClaim[];
  comparisonTable: DeepBriefTableRow[];
  followUpQuestions: string[];
  odbBadges: FormularyBadgeMatch[];
  generatedAt: string;
}

export function classifyEvidenceTier(publicationTypes: readonly string[]): EvidenceTier {
  const joined = publicationTypes.join(' ').toLowerCase();
  if (/practice guideline|guideline|consensus development/.test(joined)) return 'guideline';
  if (/meta-analysis|systematic review/.test(joined)) return 'systematic_review';
  if (/randomized controlled trial|clinical trial/.test(joined)) return 'randomized_trial';
  return 'observational_or_other';
}

/** Extracts `PMC\d+` identifiers by PMID from raw MEDLINE text. */
export function extractPmcIdsFromMedline(medlineText: string): Record<string, string> {
  const map: Record<string, string> = {};
  let currentPmid = '';
  for (const line of medlineText.replace(/\r/g, '').split('\n')) {
    const pmidMatch = /^PMID\s*-\s*([1-9][0-9]{0,8})\s*$/.exec(line);
    if (pmidMatch) {
      currentPmid = pmidMatch[1]!;
      continue;
    }
    const pmcMatch = /^PMC\s*-\s*(PMC\d+)\s*$/i.exec(line);
    if (pmcMatch && currentPmid) {
      map[currentPmid] = pmcMatch[1]!.toUpperCase();
    }
  }
  return map;
}

/**
 * Extracts readable plain text from PMC Open Access JATS XML (Results /
 * Discussion / Conclusions sections first) bounded to 8,000 characters.
 */
const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

export function extractPmcOpenAccessExcerpt(xml: string, maxChars = 8000): string | null {
  if (!xml || !xml.includes('<article')) return null;
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(xml);
  const raw = bodyMatch?.[1] ?? '';
  if (!raw.trim()) return null;
  const cleaned = raw
    .replace(/<table-wrap[\s\S]*?<\/table-wrap>/gi, ' ')
    .replace(/<fig[\s\S]*?<\/fig>/gi, ' ')
    .replace(/<xref\b[^>]*>[\s\S]*?<\/xref>/gi, '')
    .replace(/<\/(?:p|title|sec)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    // One pass over the entities: chained replacements would turn the text
    // "&amp;lt;" into "<" by decoding the result of an earlier decode.
    .replace(/&(amp|lt|gt|quot|#39);/g, (entity: string, name: string) => XML_ENTITIES[name] ?? entity)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (cleaned.length < 120) return null;
  return cleaned.slice(0, maxChars).trim();
}

const STOP_WORDS = new Set(
  'what is are the for in of with on to a an and or vs versus how should can does do when best first line treatment management therapy drug medication guidelines evidence clinical adult adults patient patients ontario canada'.split(
    ' ',
  ),
);

/**
 * Turns a natural clinical question into an explicit, inspectable PubMed query
 * (preserving Boolean/filter clarity so the clinician sees exactly what goes
 * to NCBI before confirming).
 */
export function buildNaturalPubmedQuery(
  question: string,
  design: 'any' | 'trial' | 'review' | 'guideline' = 'any',
  since = '',
): string {
  const words = (question.toLowerCase().match(/[a-z0-9][a-z0-9-]{2,}/g) ?? []).filter(
    (w) => !STOP_WORDS.has(w),
  );
  const unique = [...new Set(words)].slice(0, 8);
  const base = unique.length >= 2 ? unique.map((w) => `${w}[Title/Abstract]`).join(' AND ') : question.trim();
  const filters: string[] = [`(${base})`];
  if (design === 'trial') filters.push('("Randomized Controlled Trial"[Publication Type])');
  else if (design === 'review') filters.push('("Systematic Review"[Publication Type] OR "Meta-Analysis"[Publication Type])');
  else if (design === 'guideline') filters.push('("Practice Guideline"[Publication Type] OR "Guideline"[Publication Type])');
  if (/^(?:19|20)\d{2}$/.test(since)) filters.push(`("${since}/01/01"[Date - Publication] : "3000"[Date - Publication])`);
  return filters.join(' AND ');
}

export const deepBriefWireSchema = z
  .object({
    summary: z.string().trim().min(10).max(4000),
    claims: z
      .array(
        z
          .object({
            index: z.number().int().min(1).max(20),
            pmid: pmidSchema,
            sourceType: z.enum(['abstract', 'pmc_oa']),
            quote: z.string().trim().min(15).max(500),
            statement: z.string().trim().min(5).max(800),
          })
          .strict(),
      )
      .max(15),
    comparisonTable: z
      .array(
        z
          .object({
            pmid: pmidSchema,
            studyLabel: z.string().trim().min(2).max(160),
            design: z.string().trim().min(2).max(120),
            population: z.string().trim().min(2).max(240),
            intervention: z.string().trim().min(2).max(240),
            keyOutcome: z.string().trim().min(2).max(320),
            harmsAndLimits: z.string().trim().min(2).max(320),
            quote: z.string().trim().min(15).max(500),
          })
          .strict(),
      )
      .max(10),
    followUpQuestions: z.array(z.string().trim().min(5).max(300)).max(5),
    mentionedDrugs: z.array(z.string().trim().min(3).max(60)).max(10).optional().default([]),
  })
  .strict();

export function verifyDeepEvidenceBrief(
  raw: unknown,
  sources: readonly DeepResearchSource[],
): z.infer<typeof deepBriefWireSchema> {
  const parsed = parse(deepBriefWireSchema, raw);
  const checkQuote = (pmid: string, quote: string, sourceType?: 'abstract' | 'pmc_oa') => {
    const src = sources.find((s) => s.pmid === pmid);
    if (!src) throw new WorkflowError(422, `Citation PMID ${pmid} was not among the retrieved sources.`);
    const hay =
      sourceType === 'pmc_oa'
        ? (src.openAccessExcerpt ?? '')
        : sourceType === 'abstract'
          ? src.abstract
          : `${src.abstract}\n${src.openAccessExcerpt ?? ''}`;
    if (!hay.includes(quote)) {
      throw new WorkflowError(422, 'A deep-brief citation quote could not be verified verbatim against its retrieved source.');
    }
  };
  for (const claim of parsed.claims) checkQuote(claim.pmid, claim.quote, claim.sourceType);
  for (const row of parsed.comparisonTable) checkQuote(row.pmid, row.quote);
  return parsed;
}
