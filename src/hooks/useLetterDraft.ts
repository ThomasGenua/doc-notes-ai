import { useEffect, useRef, useState } from 'react';
import { apiPost } from '@/lib/api/client';
import { nextDraftAttempt, sameChart, type DraftAttempt } from '@/lib/letterDraftSession';

export interface LetterDraftPayload {
  title: string;
  text: string;
  fileName: string;
  documentLanguage: 'en' | 'fr';
  recipient: string;
  contactId: string | null;
  contactSnapshot: Record<string, string>;
  templateId: string | null;
  templateVersion: number | null;
  templateName: string;
  sourceNoteId: string | null;
  fields: Record<string, unknown>;
  attachmentIds: string[];
  derivedFromLetterId: string | null;
  applySignature: boolean;
}

export interface LetterDraftNotice {
  source: 'unchanged' | 'changed' | 'missing';
  chartChanged: boolean;
  contactChanged: boolean;
}

interface DraftRow extends LetterDraftPayload {
  id: string;
  patient_id: string;
  kind: 'referral_letter' | 'work_note';
  version: number;
  title: string;
  text: string;
  file_name: string;
  document_language: 'en' | 'fr';
  recipient: string;
  contact_id: string | null;
  contact_snapshot: Record<string, string> | null;
  template_id: string | null;
  template_version: number | null;
  template_name: string;
  source_note_id: string | null;
  fields: Record<string, unknown> | null;
  attachment_ids: string[] | null;
  derived_from_letter_id: string | null;
  apply_signature: boolean;
  updated_at: string;
}

function fromRow(row: DraftRow): LetterDraftPayload {
  return {
    title: row.title ?? '', text: row.text ?? '', fileName: row.file_name ?? '', documentLanguage: row.document_language ?? 'en',
    recipient: row.recipient ?? '', contactId: row.contact_id, contactSnapshot: row.contact_snapshot ?? {},
    templateId: row.template_id, templateVersion: row.template_version, templateName: row.template_name ?? '',
    sourceNoteId: row.source_note_id, fields: row.fields ?? {}, attachmentIds: row.attachment_ids ?? [],
    derivedFromLetterId: row.derived_from_letter_id, applySignature: Boolean(row.apply_signature),
  };
}

export function useLetterDraft(options: {
  patientId: string;
  kind: 'referral_letter' | 'work_note';
  payload: LetterDraftPayload | null;
  onRestore: (payload: LetterDraftPayload) => void;
}) {
  const { patientId, kind, payload, onRestore } = options;
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [draftId, setDraftId] = useState<string | null>(null);
  const [available, setAvailable] = useState<Array<{ id: string; title: string; updated_at: string }>>([]);
  const [notice, setNotice] = useState<LetterDraftNotice | null>(null);
  const [conflict, setConflict] = useState(false);
  const version = useRef(0);
  const attempt = useRef<DraftAttempt | null>(null);
  const savedKey = useRef<string | null>(null);
  const generation = useRef(0);
  const payloadRef = useRef(payload);
  payloadRef.current = payload;

  useEffect(() => {
    const mine = ++generation.current;
    setDraftId(null); version.current = 0; attempt.current = null; savedKey.current = null; setStatus('idle'); setNotice(null); setConflict(false);
    if (!patientId) { setAvailable([]); return; }
    void apiPost<{ items: Array<{ id: string; title: string; updated_at: string }> }>('/clinical/letters/draft-list', { patientId, kind }).then(result => {
      if (mine !== generation.current) return;
      setAvailable(result.data?.items ?? []);
    });
  }, [patientId, kind]);

  const applyLoaded = (row: DraftRow, warnings?: LetterDraftNotice) => {
    const next = fromRow(row);
    setDraftId(row.id);
    version.current = row.version;
    savedKey.current = JSON.stringify(next);
    attempt.current = null;
    setNotice(warnings ?? null);
    setConflict(false);
    setStatus('saved');
    onRestore(next);
  };

  const resume = async (id: string) => {
    const mine = generation.current;
    const requested = patientId;
    const result = await apiPost<{ draft: DraftRow; warnings: LetterDraftNotice }>('/clinical/letters/draft-load', { patientId, id });
    if (mine !== generation.current || !sameChart(requested, patientId) || !result.data || result.data.draft.patient_id !== requested) return;
    applyLoaded(result.data.draft, result.data.warnings);
  };

  const save = async (forceKey?: string) => {
    const current = payloadRef.current;
    if (!patientId || !current) return;
    const key = forceKey ?? JSON.stringify(current);
    if (key === savedKey.current) return;
    const requested = patientId;
    const mine = generation.current;
    const next = nextDraftAttempt(attempt.current, key);
    attempt.current = next;
    const id = draftId ?? crypto.randomUUID();
    setStatus('saving');
    const result = await apiPost<{ draft: DraftRow; error?: string }>('/clinical/letters/draft-save', {
      id, patientId, expectedVersion: version.current, mutationId: next.mutationId, kind,
      title: current.title, text: current.text, fileName: current.fileName, documentLanguage: current.documentLanguage,
      recipient: current.recipient, contactId: current.contactId, contactSnapshot: current.contactSnapshot,
      templateId: current.templateId, templateVersion: current.templateVersion, templateName: current.templateName,
      sourceNoteId: current.sourceNoteId, fields: current.fields, attachmentIds: current.attachmentIds,
      derivedFromLetterId: current.derivedFromLetterId, applySignature: current.applySignature,
    });
    if (mine !== generation.current || !sameChart(requested, patientId)) return;
    if (result.error || !result.data?.draft?.version) {
      setConflict(result.error?.message?.includes('another tab') ?? false);
      setStatus('failed');
      return;
    }
    setDraftId(result.data.draft.id);
    version.current = result.data.draft.version;
    savedKey.current = key;
    setConflict(false);
    setStatus('saved');
    setAvailable(items => items.some(item => item.id === result.data!.draft.id) ? items : [{ id: result.data!.draft.id, title: current.title, updated_at: new Date().toISOString() }, ...items]);
  };

  useEffect(() => {
    if (!patientId || !payload || !payload.text.trim()) return;
    const key = JSON.stringify(payload);
    if (key === savedKey.current) return;
    const handle = window.setTimeout(() => { void save(key); }, 800);
    return () => window.clearTimeout(handle);
    // save closes over the latest refs; re-creating it would restart the debounce every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId, payload, kind]);

  const discard = async () => {
    if (!draftId || !patientId) return;
    const result = await apiPost<{ draft: DraftRow | null }>('/clinical/letters/draft-discard', {
      id: draftId, patientId, expectedVersion: version.current, mutationId: crypto.randomUUID(),
    });
    if (result.error) { setStatus('failed'); return; }
    setDraftId(null); version.current = 0; savedKey.current = null; setStatus('idle');
    setAvailable(items => items.filter(item => item.id !== draftId));
  };

  return { status, draftId, available, notice, conflict, resume, retry: () => save(), discard, reload: () => draftId && resume(draftId) };
}
