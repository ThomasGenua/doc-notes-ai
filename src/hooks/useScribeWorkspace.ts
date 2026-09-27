import { useCallback, useEffect, useRef, useState } from 'react';
import { apiPost } from '@/lib/api/client';
import { workspaceSignature, type ScribeWorkspace, type ScribeWorkspacePayload } from '@/lib/scribeWorkspace';

type Status = 'idle' | 'loading' | 'resume' | 'unsaved' | 'saving' | 'saved' | 'failed' | 'conflict' | 'closed';
interface Session {
  identity: string; sessionId: string; ready: boolean; current: ScribeWorkspace | null;
  saved: string; desired: ScribeWorkspacePayload; dirty: boolean; blocked: boolean;
  pending: Record<string, unknown> | null; saving: Promise<ScribeWorkspace | null> | null;
  closing?: { action: string; body: Record<string, unknown> };
}

/** Every request retains its original visit identity and immutable retry payload. */
export function useScribeWorkspace(patientId: string | null, appointmentId: string | undefined, physicianId: string | null,
  payload: ScribeWorkspacePayload, onRestore: (value: ScribeWorkspacePayload) => void) {
  const identity = JSON.stringify([physicianId, patientId, appointmentId ?? null]);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  const [row, setRow] = useState<ScribeWorkspace | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pendingClose, setPendingClose] = useState<'attach' | 'discard' | null>(null);
  const session = useRef<Session | null>(null);
  const restore = useRef(onRestore); restore.current = onRestore;
  const latestPayload = useRef(payload); latestPayload.current = payload;
  const identityRef = useRef(identity); identityRef.current = identity;
  const publish = (s: Session) => session.current === s && identityRef.current === s.identity;
  const scope = useCallback(() => ({ patientId, appointmentId: appointmentId ?? null }), [patientId, appointmentId]);

  const load = useCallback(async () => {
    if (!patientId || !physicianId) return;
    const s: Session = { identity, sessionId: crypto.randomUUID(), ready: false, current: null, saved: '', desired: latestPayload.current, dirty: false, blocked: false, pending: null, saving: null };
    session.current = s; setStatus('loading'); setError(null); setRow(null); setDirty(false); setPendingClose(null);
    const result = await apiPost<ScribeWorkspace | null>('/scribe/workspace/load', scope());
    if (!publish(s)) return;
    if (result.error) { s.blocked = true; setStatus('failed'); setError(result.error.message); return; }
    s.current = result.data; s.ready = !result.data;
    // Empty editors need no durable row. The first edit creates one atomically.
    s.saved = workspaceSignature(latestPayload.current);
    setRow(result.data); setStatus(result.data ? 'resume' : 'idle');
  }, [identity, patientId, physicianId, scope]);

  const save = useCallback(async (): Promise<ScribeWorkspace | null> => {
    const s = session.current;
    if (!s || s.identity !== identity || !s.ready || s.blocked) throw new Error('Resolve the saved visit before editing');
    if (s.saving) return s.saving;
    if (s.closing) return s.current;
    const run = async () => {
      if (!s.dirty && !s.pending) return s.current;
      if (publish(s)) { setStatus('saving'); setError(null); }
      do {
        s.pending ??= { ...scope(), id: s.current?.id, sessionId: s.sessionId, expectedVersion: s.current?.version ?? 0, mutationId: crypto.randomUUID(), payload: structuredClone(s.desired) };
        const request = s.pending;
        const result = await apiPost<ScribeWorkspace>('/scribe/workspace/save', request);
        if (result.error || !result.data) {
          if (result.error?.status === 409) s.blocked = true;
          // A rejected payload never committed. Let corrected text replace it;
          // only ambiguous network/server failures retain the immutable retry.
          if ([400, 413, 422].includes(result.error?.status ?? 0)) s.pending = null;
          if (publish(s)) { setStatus(s.blocked ? 'conflict' : 'failed'); setError(result.error?.message ?? 'Workspace save could not be confirmed'); }
          throw new Error(result.error?.message ?? 'Workspace save could not be confirmed');
        }
        if (result.data.owner_session !== s.sessionId || result.data.state !== 'active') {
          s.blocked = true;
          if (publish(s)) { setStatus('conflict'); setError('This workspace is no longer editable here.'); }
          throw new Error('Workspace ownership changed');
        }
        s.current = result.data; s.pending = null; s.saved = workspaceSignature(request.payload as ScribeWorkspacePayload);
        s.dirty = s.saved !== workspaceSignature(s.desired);
      } while (s.dirty);
      if (publish(s)) { setRow(s.current); setDirty(s.dirty); setStatus(s.dirty ? 'unsaved' : 'saved'); }
      return s.current;
    };
    s.saving = run().finally(() => { s.saving = null; });
    return s.saving;
  }, [identity, scope]);

  useEffect(() => {
    void load();
    return () => {
      const s = session.current;
      if (s?.identity === identity) {
        if (s.ready && s.dirty && !s.blocked) void save().catch(() => undefined);
        session.current = null;
      }
    };
  }, [identity, load, save]);
  useEffect(() => {
    const s = session.current;
    if (!s || s.identity !== identity || !s.ready || s.blocked || s.closing || s.current?.state === 'attached') return;
    s.desired = payload;
    s.dirty = workspaceSignature(payload) !== s.saved;
    setDirty(s.dirty);
    if (!s.dirty || s.saving || (!payload.transcript && !payload.note && !s.current)) return;
    setStatus('unsaved');
    const timer = setTimeout(() => { void save().catch(() => undefined); }, 1000);
    return () => clearTimeout(timer);
  }, [identity, payload, save]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => {
    const timer = setInterval(async () => {
      const s = session.current;
      if (!s?.ready || !s.current || s.blocked || s.saving || s.closing || s.current.state !== 'active') return;
      const result = await apiPost<ScribeWorkspace>('/scribe/workspace/load', { ...scope(), id: s.current.id });
      if (!publish(s) || result.error) return;
      if (!result.data || result.data.owner_session !== s.sessionId || result.data.state !== 'active') {
        s.blocked = true; setStatus('conflict'); setError('This visit was taken over or closed on another device. Local text is still visible.');
      }
    }, 10000);
    return () => clearInterval(timer);
  }, [scope]);

  const takeover = async () => {
    const s = session.current;
    if (!s || s.saving) return;
    setStatus('loading'); setError(null);
    // Always fetch the latest version before asking the server to take over.
    const latest = await apiPost<ScribeWorkspace>('/scribe/workspace/load', { ...scope(), id: s.current?.id });
    if (!publish(s)) return;
    if (latest.error || !latest.data) { setStatus('conflict'); setError(latest.error?.message ?? 'Visit is no longer open'); return; }
    if (latest.data.state !== 'active') {
      s.current = latest.data; s.ready = false; s.blocked = false; s.closing = undefined; s.dirty = false;
      setRow(latest.data); setPendingClose(null); setDirty(false); setStatus('closed');
      setError('This workspace has already been closed. Check the patient notes before starting another visit.'); return;
    }
    const result = await apiPost<ScribeWorkspace>('/scribe/workspace/takeover', { ...scope(), id: latest.data.id, expectedVersion: latest.data.version, sessionId: s.sessionId, mutationId: crypto.randomUUID(), confirmPatient: true });
    if (!publish(s)) return;
    if (result.error || !result.data) { setStatus('conflict'); setError(result.error?.message ?? 'Takeover could not be confirmed'); return; }
    s.current = result.data; s.pending = null; s.blocked = false; s.ready = true;
    s.desired = result.data.payload; s.saved = workspaceSignature(s.desired); s.dirty = false;
    restore.current(s.desired); setRow(result.data); setDirty(false); setStatus('saved');
  };
  const close = async (action: 'discard' | 'attach', note?: Record<string, unknown>) => {
    const s = session.current;
    if (!s || !s.ready || s.blocked) throw new Error('Resolve workspace ownership first');
    await save();
    if (!publish(s)) throw new Error('The visit changed before the action could begin');
    if (!s.current) return;
    s.closing ??= { action, body: { ...scope(), id: s.current.id, expectedVersion: s.current.version, sessionId: s.sessionId, mutationId: crypto.randomUUID(), note } };
    setPendingClose(action);
    if (s.closing.action !== action) throw new Error('Retry the unconfirmed action before starting another');
    const result = await apiPost<ScribeWorkspace>(`/scribe/workspace/${action}`, s.closing.body);
    // A response for a previous chart must never close or disable the new one.
    if (!publish(s)) return;
    if (result.error || !result.data) {
      if (result.error?.status && result.error.status >= 400 && result.error.status < 500) {
        s.closing = undefined; setPendingClose(null);
        if (result.error.status === 409) { s.blocked = true; setStatus('conflict'); }
      }
      setError(result.error?.message ?? 'Closing the workspace could not be confirmed');
      throw new Error(result.error?.message ?? 'Closing the workspace could not be confirmed');
    }
    s.current = result.data; s.dirty = false; s.ready = false; s.closing = undefined;
    if (publish(s)) { setRow(result.data); setDirty(false); setPendingClose(null); setStatus('closed'); }
    return result.data;
  };
  const writable = !!session.current?.ready && !session.current.blocked && session.current.identity === identity;
  const resetAfterClear = () => {
    const s = session.current;
    if (!s || s.blocked || s.saving) return;
    s.current = null; s.pending = null; s.closing = undefined; s.saved = ''; s.ready = true; s.dirty = false;
    setRow(null); setDirty(false); setPendingClose(null); setError(null); setStatus('idle');
  };
  return { status, error, row, dirty, writable, save, load, takeover, close, resetAfterClear, pendingClose };
}
