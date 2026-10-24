/** Vendor-neutral contracts only. No vendor is approved or enabled by this code. */
import {EMR_SANDBOX_SCENARIOS} from './emr-contract.js';
export type CanadianEmr = 'oscar-pro' | 'ps-suite' | 'accuro' | 'med-access';
export interface EmrPatientLink { localPatientId: string; externalPatientId: string; clinicId: string; verifiedAt: string }
export interface ReviewedEmrDocument {
  noteId: string; documentHash: string; reviewedHash: string; content: string;
  idempotencyKey: string; patient: EmrPatientLink;
}
export interface EmrReceipt { externalDocumentId: string; documentHash: string; acceptedAt: string }
export interface EmrAdapter {
  vendor: CanadianEmr;
  /** Read only after a verified chart match and locally authorised consent. */
  readContext(patient: EmrPatientLink, signal: AbortSignal): Promise<{ sourceVersion: string; retrievedAt: string; text: string }>;
  /** A timeout is unknown, never "filed". Reconcile the same key before retrying. */
  fileReviewedDocument(document: ReviewedEmrDocument, signal: AbortSignal): Promise<EmrReceipt>;
  reconcile(idempotencyKey: string, signal: AbortSignal): Promise<EmrReceipt | null>;
}
export function emrReadiness() {
  return {
    live: false as const,
    status: 'vendor-access-required' as const,
    requirements: ['clinic-vendor-and-province', 'approved-sandbox-and-api-documentation',
      'privacy-and-hosting-approval', 'verified-patient-matching', 'reviewed-writeback-and-receipt-tests'],
    // Export profiles are formatting helpers, NOT registered live adapters.
    configuredVendors: [] as CanadianEmr[],
    sandboxScenarios: EMR_SANDBOX_SCENARIOS,
  };
}
export function requireEmrAdapter(_vendor: unknown): never {
  throw Object.assign(new Error('No live EMR adapter is approved. Use the manual handoff workflow.'), { status: 503 });
}
