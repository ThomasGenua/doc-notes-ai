/**
 * OHIP claims from the browser's side.
 *
 * Row shapes mirror ohip_claims / ohip_claim_batches; the health-number check
 * digit is mirrored from server/src/billing/ohip.ts so a mistyped card is
 * caught while the patient is still in the room. The server remains the
 * authority — everything here is re-validated before a file is built.
 */

import type { VisitAccountRow } from './api/database.types';
import { supabase } from '@/integrations/supabase/client';
import { apiGet, apiPost, apiPostText } from '@/lib/api/client';

export interface OhipServiceItem {
  feeCode: string;
  feeCents: number;
  services: number;
  serviceDate: string;
  diagnosticCode?: string;
}

export type OhipClaimStatus = 'draft' | 'ready' | 'batched' | 'submitted' | 'paid' | 'rejected';

export interface OhipClaim {
  id: string;
  physician_id: string;
  patient_id: string;
  note_id: string | null;
  health_number: string;
  version_code: string;
  patient_dob: string;
  payment_program: 'HCP' | 'RMB';
  payee: 'P' | 'S';
  referring_provider_number: string;
  facility_number: string;
  admission_date: string | null;
  service_location: string;
  items: OhipServiceItem[];
  status: OhipClaimStatus;
  batch_id: string | null;
  disposition: string | null;
  created_at: string;
  updated_at: string;
}

export interface OhipClaimBatch {
  id: string;
  physician_id: string;
  batch_date: string;
  batch_sequence: number;
  group_number: string;
  provider_number: string;
  specialty_code: string;
  moh_office_code: string;
  file_name: string;
  file_sha256: string;
  claim_count: number;
  total_fee_cents: number;
  status: 'generated' | 'submitted';
  submitted_at: string | null;
  created_at: string;
}

export interface OhipProviderParticulars {
  groupNumber: string;
  providerNumber: string;
  specialtyCode: string;
  mohOfficeCode: string;
}

/** Mirror of the server's mod-10 check — same algorithm, same verdicts. */
export function healthNumberValid(healthNumber: string): boolean {
  if (!/^\d{10}$/.test(healthNumber)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let digit = healthNumber.charCodeAt(i) - 48;
    if (i % 2 === 0) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

export function downloadOhipFile(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.download = name;
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Cents to a display dollar string without float drift. */
export function formatCents(cents: number): string {
  const dollars = Math.trunc(Math.abs(cents) / 100);
  const rest = Math.abs(cents % 100)
    .toString()
    .padStart(2, '0');
  return `${cents < 0 ? '-' : ''}$${dollars}.${rest}`;
}

export function claimTotalCents(claim: Pick<OhipClaim, 'items'>): number {
  return (claim.items ?? []).reduce((sum, item) => sum + (item.feeCents || 0), 0);
}

export async function fetchClaims(): Promise<{ data: OhipClaim[]; error: string | null }> {
  const { data, error } = await supabase
    .from('ohip_claims')
    .select('*')
    .order('created_at', { ascending: false });
  return { data: (data as unknown as OhipClaim[] | null) ?? [], error: error?.message ?? null };
}

export async function fetchBatches(): Promise<{ data: OhipClaimBatch[]; error: string | null }> {
  const { data, error } = await supabase
    .from('ohip_claim_batches')
    .select('*')
    .order('created_at', { ascending: false });
  return { data: (data as OhipClaimBatch[] | null) ?? [], error: error?.message ?? null };
}

export function validateClaimRemote(claim: {
  healthNumber: string;
  versionCode: string;
  patientDob: string;
  paymentProgram: string;
  payee: string;
  referringProviderNumber?: string;
  items: OhipServiceItem[];
}): Promise<{ data: { issues: string[] } | null; error: { message: string } | null }> {
  return apiPost<{ issues: string[] }>('/billing/ohip/validate', { claim });
}

export interface GeneratedBatch {
  batchId: string;
  fileName: string;
  fileSha256: string;
  content: string;
  claimCount: number;
  totalFeeCents: number;
}

export function generateBatch(
  claimIds: string[],
  provider: OhipProviderParticulars,
): Promise<{ data: GeneratedBatch | null; error: { message: string } | null }> {
  return apiPost<GeneratedBatch>('/billing/ohip/batch', { claimIds, provider });
}

export function markBatchSubmitted(
  batchId: string,
): Promise<{ data: { ok: boolean } | null; error: { message: string } | null }> {
  return apiPost<{ ok: boolean }>(`/billing/ohip/batch/${batchId}/submitted`, {});
}

export interface ImportedRemittance {
  imported: boolean;
  remittanceId: string | null;
  kind: 'ra' | 'batch_edit';
  period: string;
  lineCount: number;
  matchedCount: number;
  unmatchedCount: number;
  ambiguousCount: number;
  warnings: string[];
}

/**
 * The ministry's answer is a file, so the body is the file's text, not JSON.
 * The server refuses an unrecognised header rather than guessing at a layout.
 */
export function importRemittance(
  text: string,
): Promise<{ data: ImportedRemittance | null; error: { message: string } | null }> {
  return apiPostText<ImportedRemittance>('/billing/ohip/remittances', text);
}

export interface ReconciliationLine {
  id: string;
  claimId: string | null;
  healthNumber: string;
  serviceDate: string;
  feeCode: string;
  submittedCents: number;
  paidCents: number;
  adjustmentCents: number;
  rejectionCode: string | null;
  rejectionText: string | null;
  matchStatus: 'matched' | 'unmatched' | 'ambiguous';
}

export interface OhipReconciliation {
  period: string;
  totals: {
    submittedCents: number;
    paidCents: number;
    rejectedCents: number;
    adjustedCents: number;
  };
  counts: { lines: number; matched: number; unmatched: number; ambiguous: number };
  lines: ReconciliationLine[];
  unmatchedLines: ReconciliationLine[];
  ambiguousLines: ReconciliationLine[];
  topRejectionCodes: { code: string; count: number; submittedCents: number }[];
  signedUnbilled: {
    count: number;
    notes: { noteId: string; patientId: string; signedAt: string }[];
  };
}

export function fetchReconciliation(
  period: string,
): Promise<{ data: OhipReconciliation | null; error: { message: string } | null }> {
  return apiGet<OhipReconciliation>(`/billing/ohip/reconciliation?period=${encodeURIComponent(period)}`);
}

/**
 * Where the clinician's own billing particulars live between sessions. Not
 * PHI — provider number, group, specialty — but inventoried in phiStorage's
 * terms as deliberately non-clinical.
 */
const PARTICULARS_KEY = 'gptdoc.ohipProviderParticulars';

export function loadProviderParticulars(): OhipProviderParticulars {
  try {
    const raw = localStorage.getItem(PARTICULARS_KEY);
    if (raw) return { ...EMPTY_PARTICULARS, ...(JSON.parse(raw) as OhipProviderParticulars) };
  } catch {
    // Fall through to the empty shape.
  }
  return { ...EMPTY_PARTICULARS };
}

export function saveProviderParticulars(particulars: OhipProviderParticulars): void {
  localStorage.setItem(PARTICULARS_KEY, JSON.stringify(particulars));
}

const EMPTY_PARTICULARS: OhipProviderParticulars = {
  groupNumber: '0000',
  providerNumber: '',
  specialtyCode: '00',
  mohOfficeCode: 'P',
};

export const CLAIM_STATUS_LABELS: Record<OhipClaimStatus, string> = {
  draft: 'Draft',
  ready: 'Ready to batch',
  batched: 'File generated',
  submitted: 'Submitted to MC EDT',
  paid: 'Paid',
  rejected: 'Rejected',
};

/** Keep the first payment when a rejected line is being corrected. Count
 * each visit once, even when multiple files or adjustments are on record. */
export function ohipBalances(visits: readonly VisitAccountRow[]) {
  const rows = visits.filter((v) => v.localRevision);
  const totals = { preparing: 0, submitted: 0, paid: 0, difference: 0, rejected: 0, awaiting: 0 };
  const buckets = [0, 0, 0, 0];
  for (const v of rows) {
    const pending = ['draft', 'ready', 'batched'].includes(v.local ?? '');
    const sent = pending ? (v.carriedFee ?? 0) : v.amount;
    totals.preparing += v.amount - sent;
    totals.submitted += sent;
    totals.paid += v.paid;
    if (v.local === 'submitted') {
      const balance = sent - (v.carriedFee ?? 0);
      totals.awaiting += balance;
      buckets[v.age < 30 ? 0 : v.age < 60 ? 1 : v.age < 90 ? 2 : 3] += balance;
    }
    const rejected = v.rejectedFee ?? 0;
    totals.rejected += rejected;
    totals.difference +=
      sent - v.paid - rejected - (v.local === 'submitted' ? sent - (v.carriedFee ?? 0) : 0);
  }
  return { rows, totals, buckets };
}
