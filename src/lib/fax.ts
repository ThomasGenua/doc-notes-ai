/**
 * Outbound fax from the browser's side.
 *
 * Sending happens on the server (/fax/send), which writes the job ledger and
 * the PHI-disclosure audit row before anything leaves — this module is only
 * the call and the queue read. A 503 means "no provider configured": the
 * document is queued, not sent, and the screen must say so.
 */

import { supabase } from '@/integrations/supabase/client';
import { apiPost } from '@/lib/api/client';

export type FaxJobStatus = 'queued' | 'sending' | 'sent' | 'failed';

export interface FaxJob {
  id: string;
  physician_id: string;
  patient_id: string | null;
  recipient_name: string;
  recipient_fax: string;
  document_kind: 'referral' | 'prescription' | 'letter' | 'other';
  subject: string;
  body_sha256: string;
  page_estimate: number;
  status: FaxJobStatus;
  provider_job_id: string | null;
  failure_detail: string | null;
  created_at: string;
  updated_at: string;
}

export interface SendFaxInput {
  recipientName: string;
  recipientFax: string;
  subject: string;
  contentText: string;
  patientId?: string | null;
  documentKind: FaxJob['document_kind'];
  referralId?: string | null;
}

export interface SendFaxOutcome {
  ok: boolean;
  /** Present whenever the server accepted the request far enough to ledger it. */
  jobId?: string;
  status?: FaxJobStatus;
  /** True specifically when no fax provider is configured (HTTP 503). */
  unconfigured?: boolean;
  error?: string;
}

export async function sendFax(input: SendFaxInput): Promise<SendFaxOutcome> {
  const { data, error } = await apiPost<{
    ok?: boolean;
    jobId?: string;
    status?: FaxJobStatus;
  }>('/fax/send', input);

  if (data?.ok) return { ok: true, jobId: data.jobId, status: data.status ?? 'sent' };
  return {
    ok: false,
    unconfigured: error?.status === 503,
    error: error?.message ?? 'Fax failed',
  };
}

export async function fetchFaxJobs(): Promise<{ data: FaxJob[]; error: string | null }> {
  const { data, error } = await supabase
    .from('fax_jobs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  return { data: (data as FaxJob[] | null) ?? [], error: error?.message ?? null };
}

export const FAX_STATUS_LABELS: Record<FaxJobStatus, string> = {
  queued: 'Queued — no provider configured',
  sending: 'Sending',
  sent: 'Accepted by fax provider',
  failed: 'Failed',
};
