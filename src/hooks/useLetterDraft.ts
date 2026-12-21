import { useEffect, useRef, useState } from 'react';
import { apiPost } from '@/lib/api/client';
import { useUnsavedWork } from './useUnsavedWork';
import { unsavedWork } from '@/lib/unsavedWork';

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
  state?: string;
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
  const [status, setStatus] = useState<'idle' | 'saving' | 'failed' | {
    patientId: string; kind: typeof kind; saved: string | null;
  }>('idle');
  const [draftId, setDraftId] = useState<string | null>(null);
  const [available, setAvailable] = useState<Array<{ id: string; title: string; updated_at: string }>>([]);
  const [notice, setNotice] = useState<LetterDraftNotice | null>(null);
  const [conflict, setConflict] = useState(false);
  const version = useRef(0);
  const attempt = useRef<{ payload: LetterDraftPayload; mutationId: string; id: string; version: number } | null>(null);
  const idRef = useRef<string | null>(null);
  const saving = useRef<Promise<boolean> | null>(null);
  const blocked = useRef(false);
  const abandoned = useRef(false);
  const acknowledged = useRef<LetterDraftPayload | null>(null);
  const savedKey = useRef<string | null>(null);
  const generation = useRef(0);
  const payloadRef = useRef(payload);
  payloadRef.current = payload;

  useEffect(() => {
    const mine = ++generation.current;
    abandoned.current = false; blocked.current = false; idRef.current = null; saving.current = null;
    acknowledged.current = payloadRef.current; savedKey.current = JSON.stringify(payloadRef.current);
    setDraftId(null); version.current = 0; attempt.current = null; setStatus('idle'); setNotice(null); setConflict(false);
    if (!patientId) { setAvailable([]); return; }
    void apiPost<{ items: Array<{ id: string; title: string; updated_at: string }> }>('/clinical/letters/draft-list', { patientId, kind }).then(result => {
      if (mine !== generation.current) return;
      setAvailable(result.data?.items ?? []);
    });
    // generation counts requests rather than pointing at a rendered node; the cleanup must bump its latest value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { generation.current++; };
  }, [patientId, kind]);

  const applyLoaded = (row: DraftRow, warnings?: LetterDraftNotice) => {
    const next = fromRow(row);
    setDraftId(row.id);
    idRef.current = row.id; acknowledged.current = next; payloadRef.current = next; blocked.current = false;
    version.current = row.version;
    savedKey.current = JSON.stringify(next);
    attempt.current = null;
    setNotice(warnings ?? null);
    setConflict(false);
    setStatus({ patientId, kind, saved: savedKey.current });
    onRestore(next);
  };

  const resume = async (id: string) => {
    if (!await unsavedWork.request(() => {})) return;
    const mine = generation.current;
    const requested = patientId;
    const result = await apiPost<{ draft: DraftRow; warnings: LetterDraftNotice }>('/clinical/letters/draft-load', { patientId, id });
    if (mine !== generation.current || abandoned.current || !result.data || result.data.draft.patient_id !== requested) return;
    applyLoaded(result.data.draft, result.data.warnings);
  };

  const isDirty = () => !abandoned.current && !!patientId && !!payloadRef.current && JSON.stringify(payloadRef.current) !== savedKey.current;
  const save = (): Promise<boolean> => {
    if (saving.current) return saving.current;
    if (abandoned.current || blocked.current || !patientId || !payloadRef.current) return Promise.resolve(false);
    const mine = generation.current;
    const run = async () => {
      while (isDirty() || attempt.current) {
        idRef.current ??= crypto.randomUUID();
        attempt.current ??= { payload: structuredClone(payloadRef.current!), mutationId: crypto.randomUUID(), id: idRef.current, version: version.current };
        const request = attempt.current;
        setStatus('saving');
        const result = await apiPost<{ draft: DraftRow }>('/clinical/letters/draft-save', {
          ...request.payload, id: request.id, patientId, kind, expectedVersion: request.version, mutationId: request.mutationId,
        });
        if (mine !== generation.current || abandoned.current) return false;
        if (result.error || !result.data?.draft?.version || (result.data.draft.state && result.data.draft.state !== 'active')) {
          blocked.current = result.error?.status === 409 || Boolean(result.data?.draft?.state && result.data.draft.state !== 'active');
          if ([400, 413, 422].includes(result.error?.status ?? 0)) attempt.current = null;
          setConflict(blocked.current); setStatus('failed'); return false;
        }
        version.current = result.data.draft.version; setDraftId(result.data.draft.id);
        acknowledged.current = request.payload; savedKey.current = JSON.stringify(request.payload); attempt.current = null;
        setAvailable(items => items.some(item => item.id === request.id) ? items : [{ id: request.id, title: request.payload.title, updated_at: new Date().toISOString() }, ...items]);
      }
      setConflict(false);
      setStatus({ patientId, kind, saved: savedKey.current });
      return true;
    };
    const promise = run().catch(() => { if (mine === generation.current && !abandoned.current) setStatus('failed'); return false; });
    saving.current = promise;
    void promise.finally(() => { if (saving.current === promise) saving.current = null; });
    return promise;
  };

  useUnsavedWork(JSON.stringify([patientId, kind]), {
    dirty: isDirty,
    save,
    discard: async () => {
      await saving.current;
      if (abandoned.current) return;
      attempt.current = null;
      payloadRef.current = acknowledged.current;
      if (acknowledged.current) onRestore(acknowledged.current);
      setStatus(blocked.current ? 'failed' : idRef.current ? { patientId, kind, saved: savedKey.current } : 'idle');
    },
    abandon: () => { abandoned.current = true; blocked.current = true; generation.current++; },
  });

  useEffect(() => {
    if (!patientId || !payload || abandoned.current || blocked.current) return;
    const key = JSON.stringify(payload);
    if (key === savedKey.current) return;
    const handle = window.setTimeout(() => { void save(); }, 800);
    return () => window.clearTimeout(handle);
    // save closes over the latest refs; re-creating it would restart the debounce every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId, payload, kind]);

  const discard = async () => {
    await saving.current;
    if (abandoned.current) return;
    if (!draftId || !patientId) return;
    const result = await apiPost<{ draft: DraftRow | null }>('/clinical/letters/draft-discard', {
      id: draftId, patientId, expectedVersion: version.current, mutationId: crypto.randomUUID(),
    });
    if (result.error) { setStatus('failed'); return; }
    setDraftId(null); idRef.current = null; version.current = 0; attempt.current = null;
    acknowledged.current = payloadRef.current; savedKey.current = JSON.stringify(payloadRef.current); setStatus('idle');
    setAvailable(items => items.filter(item => item.id !== draftId));
  };

  /** Saves pending edits now rather than after the pause; resolves at once when nothing is pending. */
  const flush = (): Promise<boolean> => (isDirty() || attempt.current || saving.current ? save() : Promise.resolve(true));

  // The previous acknowledgement applies only to that exact draft. During
  // the debounce a newer edit must agree with the navigation guard immediately.
  // Store the acknowledged snapshot in React state as well as the async
  // guard. A fast save can batch "saving" and its response in a single render.
  const displayedStatus = typeof status === 'string' ? status
    : status.patientId !== patientId || status.kind !== kind ? 'idle' as const
    : JSON.stringify(payload) === status.saved ? 'saved' as const : 'unsaved' as const;
  return { status: displayedStatus, draftId, available, notice, conflict, resume, retry: () => save(), flush, discard, reload: () => draftId && resume(draftId) };
}
