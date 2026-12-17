import { useCallback, useEffect, useRef, useState } from 'react';
import { apiPost } from '@/lib/api/client';
import { workspaceSignature, type ScribeWorkspace, type ScribeWorkspacePayload } from '@/lib/scribeWorkspace';
import { useUnsavedWork } from './useUnsavedWork';

type Status = 'idle' | 'loading' | 'resume' | 'unsaved' | 'saving' | 'saved' | 'failed' | 'conflict' | 'closed' | 'unavailable';
interface Session {
  captureId: string;
  recoveryPending?: Record<string, unknown>;
  recovering?: boolean;
  identity: string; sessionId: string; ready: boolean; current: ScribeWorkspace | null;
  saved: string; desired: ScribeWorkspacePayload; dirty: boolean; blocked: boolean;
  /** The saved-visit service could not be reached. Recording carries on, unsaved. */
  localOnly: boolean;
  pending: Record<string, unknown> | null; saving: Promise<ScribeWorkspace | null> | null;
  closing?: { action: string; body: Record<string, unknown> };
  abandoned?: boolean;
  initial?: ScribeWorkspacePayload;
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
  // Bumped when a retried load succeeds with text already on screen, so the
  // autosave effect runs again and writes it as the visit's first save.
  const [reconnected, setReconnected] = useState(0);
  const session = useRef<Session | null>(null);
  const restore = useRef(onRestore); restore.current = onRestore;
  const latestPayload = useRef(payload); latestPayload.current = payload;
  const identityRef = useRef(identity); identityRef.current = identity;
  const recoveryEpoch = useRef(0);
  useEffect(() => {
    const lock = () => { ++recoveryEpoch.current; };
    window.addEventListener('gptdoc:desktop-lock', lock);
    return () => { lock(); window.removeEventListener('gptdoc:desktop-lock', lock); };
  }, []);
  const publish = (s: Session) => !s.abandoned && session.current === s && identityRef.current === s.identity;
  const scope = useCallback(() => ({ patientId, appointmentId: appointmentId ?? null }), [patientId, appointmentId]);

  const load = useCallback(async () => {
    if (!patientId || !physicianId) return;
    // A retry after a failed first load: whatever was recorded or typed in the
    // meantime is not the empty editor the server would assume.
    const carried = session.current?.localOnly === true && session.current.identity === identity;
    // Still local-only while the retry is in flight: the controls must not flip
    // to disabled under a recording that is running.
    const s: Session = { identity, captureId: carried ? session.current!.captureId : crypto.randomUUID(), sessionId: crypto.randomUUID(), ready: false, current: null, saved: '', desired: latestPayload.current, dirty: false, blocked: false, localOnly: carried, pending: null, saving: null };
    s.initial = structuredClone(carried ? session.current!.initial ?? latestPayload.current : latestPayload.current);
    session.current = s; setError(null); setRow(null); setDirty(false); setPendingClose(null);
    if (!carried) setStatus('loading');
    const result = await apiPost<ScribeWorkspace | null>('/scribe/workspace/load', scope());
    if (!publish(s)) return;
    if (result.error) {
      // Not a reason to lock the scribe: the recording is the one thing that
      // cannot be redone, and saved visits are a convenience around it. Local
      // only, with the reason on screen and a retry.
      s.localOnly = true; setStatus('unavailable'); setError(result.error.message); return;
    }
    s.localOnly = false;
    if (result.data) s.captureId = result.data.id;
    if (result.data && result.data.state !== 'active') {
      // The visit was already attached (or discarded) — typically an attach
      // whose acknowledgement was lost. Show it closed; never an empty editor.
      s.current = result.data; s.saved = workspaceSignature(latestPayload.current);
      setRow(result.data); setStatus('closed'); return;
    }
    s.current = result.data; s.ready = !result.data;
    // Empty editors need no durable row. The first edit creates one atomically.
    s.saved = carried && !result.data ? '' : workspaceSignature(latestPayload.current);
    setRow(result.data); setStatus(result.data ? 'resume' : 'idle');
    if (carried && !result.data) setReconnected(value => value + 1);
  }, [identity, patientId, physicianId, scope]);

  const save = useCallback(async (): Promise<ScribeWorkspace | null> => {
    const s = session.current;
    if (!s || s.identity !== identity || !s.ready || s.blocked || s.recovering || s.recoveryPending) throw new Error('Resolve the saved visit before editing');
    if (s.saving) return s.saving;
    if (s.closing) return s.current;
    const run = async () => {
      if (!s.dirty && !s.pending) return s.current;
      if (publish(s)) { setStatus('saving'); setError(null); }
      do {
        s.pending ??= { ...scope(), id: s.current?.id, createId: s.current ? undefined : s.captureId, sessionId: s.sessionId, expectedVersion: s.current?.version ?? 0, mutationId: crypto.randomUUID(), payload: structuredClone(s.desired) };
        const request = s.pending;
        const result = await apiPost<ScribeWorkspace>('/scribe/workspace/save', request);
        if (s.abandoned) return null;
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
        s.current = result.data; s.captureId = result.data.id; s.pending = null; s.saved = workspaceSignature(request.payload as ScribeWorkspacePayload);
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
        if (!s.abandoned && s.ready && s.dirty && !s.blocked) void save().catch(() => undefined);
        session.current = null;
      }
    };
  }, [identity, load, save]);
  useEffect(() => {
    const s = session.current;
    if (!s || s.identity !== identity || !s.ready || s.blocked || s.closing || s.recovering || s.recoveryPending || s.current?.state === 'attached') return;
    s.desired = payload;
    s.dirty = workspaceSignature(payload) !== s.saved;
    setDirty(s.dirty);
    if (!s.dirty || s.saving || (!payload.transcript && !payload.note && !payload.markers?.length && !s.current)) return;
    setStatus('unsaved');
    const timer = setTimeout(() => { void save().catch(() => undefined); }, 1000);
    return () => clearTimeout(timer);
  }, [identity, payload, save, reconnected]);
  // With no server copy, closing the tab loses whatever is on screen.
  const unsavedLocally = status === 'unavailable' && Boolean(payload.transcript.trim() || payload.note.trim() || payload.markers?.length);
  useUnsavedWork(identity, {
    dirty: () => {
      const s = session.current;
      return !!s && !s.abandoned && (s.dirty || (s.localOnly && Boolean(latestPayload.current.transcript.trim() || latestPayload.current.note.trim() || latestPayload.current.markers?.length)));
    },
    save: async () => Boolean(await save()) && !session.current?.dirty,
    discard: async () => {
      const s = session.current;
      if (!s) return;
      try { await s.saving; } catch { /* Keep the last acknowledged version. */ }
      if (s.abandoned) return;
      s.pending = null; s.dirty = false;
      // Discarding navigation-time edits is not the destructive close endpoint.
      // A blocked editor keeps its server copy and can only be resumed explicitly.
      s.localOnly = false; setDirty(false);
      const confirmed = s.current?.payload ?? s.initial;
      if (confirmed) { s.desired = confirmed; s.saved = workspaceSignature(confirmed); latestPayload.current = confirmed; restore.current(confirmed); }
    },
    abandon: () => { const s = session.current; if (s) { s.abandoned = true; s.blocked = true; s.dirty = false; } },
  });
  useEffect(() => {
    if (!dirty && !unsavedLocally) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, unsavedLocally]);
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
    s.current = result.data; s.captureId = result.data.id; s.pending = null; s.blocked = false; s.ready = true;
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
  const recoverDesktop = async (text: string, source: { recordingId: string; visitId: string }) => {
    const s = session.current;
    if (!s || !publish(s) || !s.ready || s.blocked || s.saving || s.pending || s.closing || s.recovering) throw new Error('Resolve the saved visit before importing');
    if (latestPayload.current.transcript || latestPayload.current.note || (s.current && s.current.id !== source.visitId)) throw new Error('Recovery requires the original empty visit');
    s.recoveryPending ??= { ...scope(), id: s.current?.id, createId: s.current ? undefined : source.visitId,
      recordingId: source.recordingId, sessionId: s.sessionId, expectedVersion: s.current?.version ?? 0, mutationId: crypto.randomUUID(),
      payload: { ...structuredClone(latestPayload.current), transcript: text, note: '', aiDraft: '', turns: [], review: null } };
    if (s.recoveryPending.recordingId !== source.recordingId) throw new Error('Retry the unconfirmed import first');
    s.recovering = true; setStatus('saving'); setError(null);
    const epoch = recoveryEpoch.current;
    try {
      const result = await apiPost<ScribeWorkspace>('/scribe/workspace/recover', s.recoveryPending);
      if (!publish(s) || epoch !== recoveryEpoch.current) throw new Error('The selected visit changed or desktop locked; reload its saved draft');
      if (result.error || !result.data) {
        if ([400, 403, 404, 409, 413, 422].includes(result.error?.status ?? 0)) s.recoveryPending = undefined;
        throw new Error(result.error?.message ?? 'Recovery save was not confirmed; retry the import');
      }
      if (result.data.id !== source.visitId || result.data.patient_id !== patientId || result.data.appointment_id !== (appointmentId ?? null) || result.data.owner_session !== s.sessionId || result.data.state !== 'active') throw new Error('Recovery acknowledgement did not match this visit');
      s.current = result.data; s.captureId = result.data.id; s.desired = result.data.payload;
      s.saved = workspaceSignature(s.desired); s.dirty = false; s.recoveryPending = undefined;
      latestPayload.current = s.desired; restore.current(s.desired); setRow(result.data); setDirty(false); setStatus('saved');
    } catch (cause) {
      if (publish(s)) { setStatus('failed'); setError(cause instanceof Error ? cause.message : 'Recovery save failed'); }
      throw cause;
    } finally { s.recovering = false; }
  };
  const writable = !!session.current?.ready && !session.current.blocked && !session.current.recovering && !session.current.recoveryPending && session.current.identity === identity;
  const resetAfterClear = () => {
    const s = session.current;
    if (!s || s.blocked || s.saving || s.recovering || s.recoveryPending) return;
    // Without a server copy there is nothing to become writable; it stays local
    // until a retry reaches the service.
    if (s.localOnly) { s.captureId = crypto.randomUUID(); setDirty(false); return; }
    s.current = null; s.captureId = crypto.randomUUID(); s.pending = null; s.closing = undefined; s.saved = ''; s.ready = true; s.dirty = false;
    setRow(null); setDirty(false); setPendingClose(null); setError(null); setStatus('idle');
  };
  /** Loading the saved visit failed, so this session is recording without a server copy. */
  const localOnly = status === 'unavailable' && session.current?.localOnly === true && session.current.identity === identity;
  return { status, error, row, dirty, writable, localOnly, save, load, takeover, close, resetAfterClear, pendingClose,
    captureId: session.current?.identity === identity ? session.current.captureId : null, recoverDesktop,
    recoveryPending: !!session.current?.recoveryPending };
}
