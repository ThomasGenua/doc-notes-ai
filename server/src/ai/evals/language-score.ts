import { createHash } from 'node:crypto';
import { LANGUAGE_CASES } from './language-cases.js';
import { scoreCase } from './score.js';

export const outputHash = (text: string): string => createHash('sha256').update(text).digest('hex');
export const LANGUAGE_FIXTURE_HASH = outputHash(JSON.stringify(LANGUAGE_CASES));
export interface LanguageEvidence {
  model: string; revision: string; fixtureHash: string;
  outputs: Record<string, string>;
  reviews: Array<{ caseId: string; reviewer: string; reviewedAt: string; outputHash: string; approved: boolean; fixtureReviewed: boolean }>;
}
/** Software screening + operator-supplied review evidence, not clinical certification. */
export function languageQualityReport(evidence?: LanguageEvidence) {
  const identity = Boolean(typeof evidence?.model === 'string' && evidence.model.trim()
    && typeof evidence.revision === 'string' && evidence.revision.trim() && evidence.fixtureHash === LANGUAGE_FIXTURE_HASH);
  const reviews = Array.isArray(evidence?.reviews) ? evidence.reviews : [];
  const cases = LANGUAGE_CASES.map(fixture => {
    const output = evidence?.outputs?.[fixture.id];
    if (!identity || typeof output !== 'string' || !output.trim()) return { id: fixture.id, language: fixture.language, status: 'not_evaluated', missed: [], violations: [] };
    const score = scoreCase(fixture, output);
    const review = reviews.find(item => item && item.caseId === fixture.id && item.outputHash === outputHash(output)
      && item.approved === true && item.fixtureReviewed === true && typeof item.reviewer === 'string' && item.reviewer.trim()
      && typeof item.reviewedAt === 'string' && Number.isFinite(Date.parse(item.reviewedAt)) && Date.parse(item.reviewedAt) <= Date.now());
    return { id: fixture.id, language: fixture.language, status: !score.passed ? 'failed_screening' : review ? 'reviewed_pass' : 'needs_qualified_review', missed: score.missed, violations: score.violations };
  });
  const languages = [...new Set(LANGUAGE_CASES.map(item => item.language))].map(language => {
    const rows = cases.filter(item => item.language === language);
    return { language, cases: rows.length, reviewed: rows.filter(item => item.status === 'reviewed_pass').length,
      releaseReady: rows.every(item => item.status === 'reviewed_pass') };
  });
  return { fixtureHash: LANGUAGE_FIXTURE_HASH, model: evidence?.model ?? null, revision: evidence?.revision ?? null, cases, languages,
    releaseReady: languages.every(item => item.releaseReady), limitation: 'Conservative text-screening and operator-supplied review evidence. Not an acoustic test, clinical certification, proof of reviewer credentials, or a confidence score.' };
}
