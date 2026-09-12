import { useCallback, useEffect, useRef, useState } from 'react';
import { apiPost } from '@/lib/api/client';

export interface HandoutDraft {
  id: string; source_text: string; language: string; version: number;
  state: 'active' | 'submitted' | 'discarded'; request_key: string;
}
type Text = { sourceText: string; targetLanguage: string };
type Status = 'loading' | 'idle' | 'unsaved' | 'saving' | 'saved' | 'failed' | 'conflict';
const signature = (value: Text) => JSON.stringify(value);

/** PHI stays in memory until saved to the physician-scoped API; never localStorage. */
export function useInstructionDraft(patientId: string, noteId: string | null | undefined, enabled: boolean, initialText = '') {
  const [text, setText] = useState<Text>({ sourceText: initialText, targetLanguage: 'es' });
  const desired = useRef(text);
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [dirty, setDirty] = useState(false);
  const changed = useRef(false);
  const mounted = useRef(true);
  const loaded = useRef(false);
  const current = useRef<HandoutDraft | null>(null);
  const pending = useRef<{ payload: Text; mutationId: string; expectedVersion: number } | null>(null);
  const saving = useRef<Promise<HandoutDraft | null> | null>(null);

  const load = useCallback(async () => {
    if (saving.current) return;
    setStatus('loading'); setReady(false); setError(null);
    const result = await apiPost<HandoutDraft | null>('/instructions/draft-load', { patientId, noteId });
    if (!mounted.current) return;
    if (result.error) { setStatus('failed'); setError(result.error.message); return; }
    current.current = result.data; pending.current = null;
    const next = result.data?.state === 'active'
      ? { sourceText: result.data.source_text, targetLanguage: result.data.language }
      : { sourceText: loaded.current || result.data ? '' : initialText, targetLanguage: 'es' };
    desired.current = next; setText(next); changed.current = false; setDirty(false);
    loaded.current = true; setReady(true); setStatus(result.data?.state === 'active' ? 'saved' : 'idle');
  }, [patientId, noteId, initialText]);

  const save = useCallback(async (): Promise<HandoutDraft | null> => {
    if (saving.current) return saving.current;
    if (!loaded.current) throw new Error('Load the saved draft before editing');
    if (!changed.current && !pending.current && current.current?.state === 'active') return current.current;
    const run = async () => {
      if (mounted.current) { setStatus('saving'); setError(null); }
      do {
        // Reconcile an ambiguous previous response using its SAME mutation key
        // before saving later keystrokes. Never retry a version conflict blindly.
        pending.current ??= { payload: { ...desired.current }, mutationId: crypto.randomUUID(), expectedVersion: current.current?.version ?? 0 };
        const request = pending.current;
        const result = await apiPost<HandoutDraft>('/instructions/draft-save', { patientId, noteId, ...request.payload, mutationId: request.mutationId, expectedVersion: request.expectedVersion });
        if (result.error || !result.data) {
          if (mounted.current) { setStatus(result.error?.status === 409 ? 'conflict' : 'failed'); setError(result.error?.message ?? 'Draft save could not be confirmed'); }
          throw new Error(result.error?.message ?? 'Draft save could not be confirmed');
        }
        current.current = result.data; pending.current = null;
        // Another action (e.g. submit in a second tab) can supersede this exact
        // mutation. Do not turn its tombstone back into an active draft.
        if (result.data.state !== 'active') {
          if (mounted.current) { setStatus('conflict'); setError('Draft changed in another tab. Reload the saved draft before editing.'); }
          throw new Error('Draft changed in another tab. Reload the saved draft before editing.');
        }
        changed.current = signature(request.payload) !== signature(desired.current);
      } while (changed.current);
      if (mounted.current) { setDirty(false); setStatus('saved'); }
      return current.current;
    };
    saving.current = run().finally(() => { saving.current = null; });
    return saving.current;
  }, [patientId, noteId]);

  const update = (patch: Partial<Text>) => {
    desired.current = { ...desired.current, ...patch }; setText(desired.current);
    changed.current = true; setDirty(true); setStatus('unsaved');
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Best effort for in-app navigation. Tab termination is guarded below;
      // unsaved text is never advertised as recoverable before acknowledgement.
      if (loaded.current && changed.current && !saving.current) void save().catch(() => undefined);
    };
  }, [save]);
  useEffect(() => { if (enabled && !loaded.current) void load(); }, [enabled, load]);
  useEffect(() => {
    if (!ready || status !== 'unsaved') return;
    const timer = setTimeout(() => { void save().catch(() => undefined); }, 700);
    return () => clearTimeout(timer);
  }, [text, status, ready, save]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const discard = async () => {
    if (saving.current) await saving.current;
    const result = await apiPost<HandoutDraft | null>('/instructions/draft-discard', { patientId, noteId, expectedVersion: current.current?.version ?? 0, mutationId: crypto.randomUUID() });
    if (result.error) throw new Error(result.error.message);
    current.current = result.data; pending.current = null; changed.current = false;
    desired.current = { sourceText: '', targetLanguage: 'es' };
    if (mounted.current) { setText(desired.current); setDirty(false); setStatus('idle'); }
  };
  return { ...text, status, error, ready, dirty, update, save, load, discard };
}
