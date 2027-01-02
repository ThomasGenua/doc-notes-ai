import { useCallback, useEffect, useRef, useState } from 'react';
import { apiPost } from './api/client';
import { downloadBase64 } from './pdfFile';
export interface ClinicalSource { id: string; kind: 'note'|'document'; label: string; date: string }
export interface IntakeSelection { id: string; appointmentId: string; hash: string; fields: IntakeKey[] }
export const intakeKeys = ['concerns','timeline','medications','allergies','changes','questions'] as const;
export type IntakeKey = typeof intakeKeys[number];
export const intakeLabels: Record<IntakeKey, string> = { concerns: 'Main concerns', timeline: 'When symptoms started and how they changed', medications: 'Medicines you report taking', allergies: 'Allergies you report', changes: 'Other changes since your last visit', questions: 'Questions for your clinician' };
export function useWorkflowClient(scope: string) {
  const epoch = useRef(0), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [retryAt, setRetryAt] = useState(0);
  const invalidate = useCallback(() => { epoch.current++; }, []);
  useEffect(() => { invalidate(); setBusy(false); setError(''); setRetryAt(0); return invalidate; }, [scope, invalidate]);
  const run = useCallback(async function run<T>(path: string, body: unknown): Promise<T | null> {
    const current = ++epoch.current; setBusy(true); setError('');
    try {
      const result = await apiPost<T>(`/clinical/connected/${path}`, body);
      if (current !== epoch.current) return null;
      if (result.error || !result.data) {
        if (result.error?.status === 429) {
          const seconds = result.error.retryAfterSeconds;
          setRetryAt(Date.now() + (Number.isFinite(seconds) && seconds! > 0 ? Math.ceil(seconds!) : 60) * 1000);
        }
        setError(result.error?.message ?? 'The operation could not be confirmed. Reload before retrying.'); return null;
      }
      return result.data;
    } catch { if (current === epoch.current) setError('The operation could not be confirmed. Your input has been kept for retry.'); return null; }
    finally { if (current === epoch.current) setBusy(false); }
  }, []);
  return { run, busy, error, setError, invalidate, retryAt };
}
export function saveWorkflowPdf(data: { pdfBase64: string; fileName: string }) {
  downloadBase64(data.fileName, data.pdfBase64);
}
