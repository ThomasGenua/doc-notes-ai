import { z } from 'zod';
import { artifactReferenceSchema, verifyEvidenceFile } from './evidence-files.js';
import { candidateSchema, scopeIdSchema, timestampSchema } from './pilot-metrics.js';

// Evidence inventory, NOT a legal opinion, certification or program approval.
export const ONTARIO_GATES = [
  'privacy-impact-assessment', 'threat-risk-assessment', 'independent-security-assurance',
  'processor-contracts-and-residency', 'consent-and-clinician-review', 'retention-and-deletion',
  'incident-response', 'backup-restore', 'clinical-audio-qualification',
  'windows-signing-and-device-tests', 'macos-notarization-and-device-tests',
  'accessibility-review', 'procurement-program-decision',
] as const;
export const ontarioEvidenceSchema = z.object({
  schemaVersion: z.literal(1), candidate: candidateSchema, environmentId: scopeIdSchema,
  reviews: z.array(z.object({
    gate: z.enum(ONTARIO_GATES), candidate: candidateSchema, environmentId: scopeIdSchema,
    reviewer: z.string().trim().min(1).max(180), outcome: z.enum(['accepted', 'rejected']),
    reviewedAt: timestampSchema, validUntil: timestampSchema, evidence: artifactReferenceSchema,
  }).strict()).max(ONTARIO_GATES.length),
}).strict().refine(value => new Set(value.reviews.map(row => row.gate)).size === value.reviews.length, 'Duplicate gate');

export async function evaluateOntarioEvidence(input: unknown, directory: string, candidate: string, environmentId: string, now = Date.now()) {
  const parsed = ontarioEvidenceSchema.safeParse(input);
  const manifest = parsed.success ? parsed.data : null;
  const scopeMatches = manifest?.candidate === candidate && manifest?.environmentId === environmentId;
  const gates = await Promise.all(ONTARIO_GATES.map(async id => {
    const result = (status: 'recorded' | 'blocked' | 'rejected', reason: string) => ({ id, status, reason });
    if (!manifest) return result('blocked', 'invalid_manifest');
    if (!scopeMatches) return result('blocked', 'candidate_or_environment_mismatch');
    const review = manifest.reviews.find(row => row.gate === id);
    if (!review) return result('blocked', 'review_missing');
    if (review.candidate !== candidate || review.environmentId !== environmentId) return result('blocked', 'review_scope_mismatch');
    if (Date.parse(review.reviewedAt) > now || Date.parse(review.validUntil) <= now || Date.parse(review.validUntil) <= Date.parse(review.reviewedAt)) return result('blocked', 'review_expired_or_invalid');
    if (review.outcome !== 'accepted') return result('rejected', 'review_rejected');
    try { await verifyEvidenceFile(directory, review.evidence); }
    catch { return result('blocked', 'evidence_missing_unsafe_or_changed'); }
    return result('recorded', 'review_and_artifact_recorded_not_independently_verified');
  }));
  return {
    schemaVersion: 1, evidenceComplete: gates.every(gate => gate.status === 'recorded'),
    qualification: 'not_determined_by_software', gates,
    notice: 'This checks evidence presence, integrity, scope and dates only. It does not authenticate an assessor, certify PHIPA compliance, verify vendor-program acceptance, or authorize clinical use.',
  };
}
