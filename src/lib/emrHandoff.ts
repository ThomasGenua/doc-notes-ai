import { supabase } from '@/integrations/supabase/client';

export type EmrHandoffStatus = 'approved' | 'export_attempted' | 'export_confirmed';

export type EmrExportMethod = 'download' | 'print' | 'clipboard' | 'manual' | 'interface';

export type EmrFailureCode = 'network' | 'rejected' | 'mismatch' | 'timeout' | 'other';

export interface EmrHandoff {
  id: string;
  note_id: string;
  physician_id: string;
  appointment_id: string | null;
  patient_id: string | null;
  status: EmrHandoffStatus;
  destination: string;
  method: EmrExportMethod | null;
  document_hash: string | null;
  attempted_at: string | null;
  attempted_by: string | null;
  confirmed_at: string | null;
  confirmed_by: string | null;
  failure_code: EmrFailureCode | null;
  retry_count: number;
  created_at: string;
  updated_at: string;
}

export const DEFAULT_EMR_DESTINATION = 'clinic EMR';

export async function fetchEmrHandoff(noteId: string): Promise<{
  data: EmrHandoff | null;
  error: { message: string } | null;
}> {
  const { data, error } = await supabase
    .from('emr_handoffs')
    .select('*')
    .eq('note_id', noteId)
    .maybeSingle();
  return { data: (data as EmrHandoff | null) ?? null, error: error ? { message: error.message } : null };
}

export async function recordEmrExportAttempt(args: {
  noteId: string;
  destination?: string;
  method: EmrExportMethod;
  documentHash?: string | null;
  failureCode?: EmrFailureCode | null;
}): Promise<{ data: EmrHandoff | null; error: { message: string } | null }> {
  const { data, error } = await supabase.rpc('record_emr_export_attempt', {
    p_note_id: args.noteId,
    p_destination: args.destination?.trim() || DEFAULT_EMR_DESTINATION,
    p_method: args.method,
    p_document_hash: args.documentHash ?? null,
    p_failure_code: args.failureCode ?? null,
  });
  return { data: (data as EmrHandoff | null) ?? null, error: error ? { message: error.message } : null };
}

export async function confirmEmrExport(args: {
  noteId: string;
  destination?: string;
  method?: EmrExportMethod | null;
  documentHash?: string | null;
}): Promise<{ data: EmrHandoff | null; error: { message: string } | null }> {
  const { data, error } = await supabase.rpc('confirm_emr_export', {
    p_note_id: args.noteId,
    p_destination: args.destination?.trim() || null,
    p_method: args.method ?? null,
    p_document_hash: args.documentHash ?? null,
  });
  return { data: (data as EmrHandoff | null) ?? null, error: error ? { message: error.message } : null };
}

export function handoffLabel(status: EmrHandoffStatus | null | undefined): string {
  if (status === 'export_confirmed') return 'Filed in clinic EMR';
  if (status === 'export_attempted') return 'Export attempted';
  return 'Awaiting EMR handoff';
}
