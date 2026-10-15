import { useCallback, useEffect, useRef, useState } from 'react';
import { apiPost } from './api/client';
export interface ClinicalSource { id: string; kind: 'note'|'document'; label: string; date: string }
export interface IntakeSelection { id: string; appointmentId: string; hash: string; fields: IntakeKey[] }
export const intakeKeys = ['concerns','timeline','medications','allergies','changes','questions'] as const;
export type IntakeKey = typeof intakeKeys[number];
export const intakeLabels: Record<IntakeKey, string> = { concerns: 'Main concerns', timeline: 'When symptoms started and how they changed', medications: 'Medicines you report taking', allergies: 'Allergies you report', changes: 'Other changes since your last visit', questions: 'Questions for your clinician' };
export function useWorkflowClient(scope: string) {
  const epoch = useRef(0), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const invalidate = useCallback(() => { epoch.current++; }, []);
  useEffect(() => { invalidate(); setBusy(false); setError(''); return invalidate; }, [scope, invalidate]);
  async function run<T>(path: string, body: unknown): Promise<T | null> {
    const current = ++epoch.current; setBusy(true); setError('');
    try {
      const result = await apiPost<T>(`/clinical/connected/${path}`, body);
      if (current !== epoch.current) return null;
      if (result.error || !result.data) { setError(result.error?.message ?? 'The operation could not be confirmed. Reload before retrying.'); return null; }
      return result.data;
    } catch { if (current === epoch.current) setError('The operation could not be confirmed. Your input has been kept for retry.'); return null; }
    finally { if (current === epoch.current) setBusy(false); }
  }
  return { run, busy, error, setError, invalidate };
}
export function saveWorkflowPdf(data: { pdfBase64: string; fileName: string }) {
  const bytes = Uint8Array.from(atob(data.pdfBase64), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = data.fileName; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
