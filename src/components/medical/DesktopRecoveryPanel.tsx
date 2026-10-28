import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useDesktop } from '@/hooks/useDesktop';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { desktopBridge, orderedRecovery, recoveryPcm, type RecoverySegment } from '@/lib/desktop';
import { apiPost, transcribeAudio } from '@/lib/api/client';
import { encodeWav } from '@/lib/audio';

export function DesktopRecoveryPanel({ patientId, appointmentId = null, visitId = null, language = null, consented, disabled, refresh, currentRecordingId, onRestore, onWorkingChange, importPending = false }: {
  patientId: string | null; consented: boolean; disabled: boolean; refresh: number;
  appointmentId?: string | null; visitId?: string | null; language?: string | null;
  currentRecordingId?: string; onRestore: (text: string, source: { recordingId: string; visitId: string }) => Promise<void>;
  onWorkingChange?: (working: boolean) => void;
  importPending?: boolean;
}) {
  const ui = useUiTranslation();
  const desktop = useDesktop(), bridge = desktopBridge();
  const [rows, setRows] = useState<RecoverySegment[]>([]), [error, setError] = useState('');
  const [working, setWorking] = useState(false), [draft, setDraft] = useState('');
  const [source, setSource] = useState<string | null>(null), [refreshLocal, setRefreshLocal] = useState(0);
  const [emptyParts, setEmptyParts] = useState<number[]>([]);
  const epoch = useRef(0), operating = useRef(false), restored = useRef(new Set<string>());
  useEffect(() => { onWorkingChange?.(working); return () => onWorkingChange?.(false); }, [working, onWorkingChange]);
  useEffect(() => {
    if (!consented) { ++epoch.current; setDraft(''); setSource(null); }
  }, [consented]);
  useEffect(() => {
    const request = ++epoch.current; setRows([]); setDraft(''); setSource(null);
    if (bridge && desktop.ready && patientId) void bridge.listRecovery().then(result => {
      if (request === epoch.current) setRows(result.filter(row => row.patientId === patientId && (row.appointmentId ?? null) === appointmentId));
    }).catch(() => { if (request === epoch.current) setError('Local recovery could not be read. Nothing has been discarded.'); });
    // epoch counts requests rather than pointing at a rendered node; the cleanup must bump its latest value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { ++epoch.current; };
  }, [bridge, desktop.ready, patientId, appointmentId, visitId, refresh, refreshLocal]);
  // Invalidate an in-flight result immediately when the OS locks, even before
  // React processes its context update. Never import into a different chart.
  useEffect(() => { const lock = () => { ++epoch.current; setDraft(''); setSource(null); };
    window.addEventListener('gptdoc:desktop-lock', lock); return () => window.removeEventListener('gptdoc:desktop-lock', lock);
  }, []);
  if (!bridge || !patientId) return null;
  const groups = [...new Set(rows.map(row => row.recordingId))];
  const recover = async (recordingId: string) => {
    if (!desktop.ready || !consented || disabled || operating.current || importPending) return;
    operating.current = true; setWorking(true); setError(''); setDraft(''); setSource(null);
    const request = epoch.current;
    try {
      const parts = orderedRecovery(rows.filter(row => row.recordingId === recordingId), patientId);
      const originalVisit = parts[0].visitId;
      if (!originalVisit || (visitId && visitId !== originalVisit)) throw Error(ui('This recording is not bound to this visit. Open the original saved visit; older unbound recordings cannot be imported automatically.'));
      const status = await apiPost<{ imported: boolean; available: boolean }>('/scribe/workspace/recovery-status', { patientId, appointmentId, createId: originalVisit, recordingId });
      if (request !== epoch.current) return;
      if (status.error || !status.data) throw Error(ui('The saved recovery status could not be checked. Reconnect and retry.'));
      if (status.data.imported || !status.data.available) throw Error(ui('This recording was already imported, or its original visit is no longer empty. Open the saved visit instead.'));
      const text: string[] = [], empty: number[] = [];
      for (const [index, part] of parts.entries()) {
        if (request !== epoch.current) return;
        const saved = await bridge.readRecovery(part.id);
        if (request !== epoch.current) return;
        if (saved.patientId !== patientId || saved.visitId !== originalVisit || saved.appointmentId !== appointmentId || saved.recordingId !== recordingId || saved.sequence !== index) throw Error(ui('Recovery identity changed'));
        const response = await transcribeAudio(encodeWav([recoveryPcm(saved.bytes)]), `desktop-recovery-${index + 1}.wav`, patientId, language, true);
        if (response.error) throw Error(ui('Transcription failed at part {part} of {total}. Reconnect and retry; no partial text was imported.', { part: index + 1, total: parts.length }));
        if (response.data?.text?.trim()) text.push(response.data.text.trim()); else empty.push(index + 1);
      }
      if (request !== epoch.current) return;
      if (!text.length) throw Error(ui('No speech was returned. The audio has not been deleted.'));
      setDraft(text.join('\n\n')); setSource(recordingId); setEmptyParts(empty);
    } catch (cause) { if (request === epoch.current) setError(cause instanceof Error ? cause.message : ui('Recovery failed')); }
    finally { operating.current = false; setWorking(false); }
  };
  const importDraft = async () => {
    if (!source || restored.current.has(source) || operating.current || disabled || !desktop.ready || !consented || !draft.trim()) return;
    const originalVisit = rows.find(row => row.recordingId === source)?.visitId;
    if (!originalVisit) return;
    const request = epoch.current, recordingId = source;
    operating.current = true; setWorking(true); setError('');
    try {
      await onRestore(draft.trim(), { recordingId, visitId: originalVisit });
      if (request !== epoch.current) return;
      restored.current.add(recordingId); setDraft(''); setSource(null);
    } catch { if (request === epoch.current) setError(ui('The import was not confirmed. Retry to check the same saved import; do not start a duplicate visit.')); }
    finally { operating.current = false; setWorking(false); }
  };
  const discard = async (recordingId: string) => {
    if (!desktop.ready || working || disabled || importPending || recordingId === currentRecordingId || operating.current ||
      !window.confirm(ui('Permanently delete these encrypted local audio segments? Confirm the note is saved or this recovery is no longer needed.'))) return;
    operating.current = true; setWorking(true); setError('');
    try { for (const row of rows.filter(row => row.recordingId === recordingId)) await bridge.removeRecovery(row.id); }
    catch { setError(ui('Deletion was not fully confirmed. Refresh and check remaining segments.')); }
    finally { operating.current = false; setWorking(false); setRefreshLocal(n => n + 1); }
  };
  return <section aria-label={ui('Encrypted desktop recovery')} className="space-y-2 rounded border p-3 text-sm">
    <h3 className="font-medium">{ui('Encrypted desktop recovery')}</h3>
    <p>{ui('Audio is saved locally about every 30 seconds, not synced to another device. AI transcription requires reconnection. A crash can lose the unflushed tail; verify the entire visit before using any recovered text.')}</p>
    <p>{ui('Recovery stays bound to its original patient and visit. Imports are saved with a durable receipt before confirmation. Audio still expires 24 hours after its first segment.')}</p>
    <Button type="button" variant="outline" size="sm" disabled={!desktop.ready || working || importPending} onClick={() => setRefreshLocal(n => n + 1)}>{ui('Refresh local recovery')}</Button>
    {!consented && <p>{ui('Confirm current AI-recording consent before sending recovered audio for transcription.')}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {groups.map(id => {
      const parts = rows.filter(row => row.recordingId === id);
      return <div key={id} className="flex flex-wrap items-center gap-2 border-t pt-2">
        <span>{ui('Original visit')}: {parts[0].visitId ?? ui('Unbound legacy recording')}</span>
        <span>{ui('{date} · {seconds} seconds · {parts} parts', { date: new Date(parts[0].createdAt).toLocaleString(), seconds: Math.round(parts.reduce((n, row) => n + row.durationSeconds, 0)), parts: parts.length })}</span>
        <Button type="button" size="sm" disabled={!desktop.ready || !consented || disabled || working || importPending || id === currentRecordingId || restored.current.has(id) || !parts[0].visitId || Boolean(visitId && visitId !== parts[0].visitId)} onClick={() => void recover(id)}>{ui('Transcribe for review')}</Button>
        <Button type="button" size="sm" variant="outline" disabled={!desktop.ready || disabled || working || importPending || id === currentRecordingId} onClick={() => void discard(id)}>{ui('Delete local audio')}</Button>
      </div>;
    })}
    {working && <p role="status">{ui('Processing recovery…')}</p>}
    {draft && source && <>
      <p>{ui('Review the patient and every word. This has not been added to the chart. If this recording was already transcribed or attached, discard this duplicate draft instead.')}</p>
      {emptyParts.length > 0 && <p role="alert">{ui('No speech was returned for parts {parts}. Check for missing clinical content.', { parts: emptyParts.join(', ') })}</p>}
      <Textarea aria-label={ui('Recovered transcript for review')} disabled={working || importPending} value={draft} onChange={e => setDraft(e.target.value)} />
      <Button type="button" disabled={!desktop.ready || !consented || disabled || working || !draft.trim()} onClick={() => void importDraft()}>{ui('Use reviewed transcript in empty visit')}</Button>
      <Button type="button" variant="outline" disabled={working || importPending} onClick={() => { setDraft(''); setSource(null); }}>{ui('Discard draft only')}</Button>
    </>}
  </section>;
}
