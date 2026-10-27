import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useDesktop } from '@/hooks/useDesktop';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { desktopBridge, orderedRecovery, recoveryPcm, type RecoverySegment } from '@/lib/desktop';
import { transcribeAudio } from '@/lib/api/client';
import { encodeWav } from '@/lib/audio';

export function DesktopRecoveryPanel({ patientId, consented, disabled, refresh, currentRecordingId, onRestore }: {
  patientId: string | null; consented: boolean; disabled: boolean; refresh: number;
  currentRecordingId?: string; onRestore: (text: string) => void;
}) {
  const ui = useUiTranslation();
  const desktop = useDesktop(), bridge = desktopBridge();
  const [rows, setRows] = useState<RecoverySegment[]>([]), [error, setError] = useState('');
  const [working, setWorking] = useState(false), [draft, setDraft] = useState('');
  const [source, setSource] = useState<string | null>(null), [refreshLocal, setRefreshLocal] = useState(0);
  const [emptyParts, setEmptyParts] = useState<number[]>([]);
  const epoch = useRef(0), operating = useRef(false), restored = useRef(new Set<string>());
  useEffect(() => {
    const request = ++epoch.current; setRows([]); setDraft(''); setSource(null); setError('');
    if (bridge && desktop.ready && patientId) void bridge.listRecovery().then(result => {
      if (request === epoch.current) setRows(result.filter(row => row.patientId === patientId));
    }).catch(() => { if (request === epoch.current) setError('Local recovery could not be read. Nothing has been discarded.'); });
    // epoch counts requests rather than pointing at a rendered node; the cleanup must bump its latest value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { ++epoch.current; };
  }, [bridge, desktop.ready, patientId, refresh, refreshLocal]);
  // Invalidate an in-flight result immediately when the OS locks, even before
  // React processes its context update. Never import into a different chart.
  useEffect(() => { const lock = () => { ++epoch.current; setDraft(''); setSource(null); };
    window.addEventListener('gptdoc:desktop-lock', lock); return () => window.removeEventListener('gptdoc:desktop-lock', lock);
  }, []);
  if (!bridge || !patientId) return null;
  const groups = [...new Set(rows.map(row => row.recordingId))];
  const recover = async (recordingId: string) => {
    if (!desktop.ready || !consented || disabled || operating.current) return;
    operating.current = true; setWorking(true); setError(''); setDraft(''); setSource(null);
    const request = epoch.current;
    try {
      const parts = orderedRecovery(rows.filter(row => row.recordingId === recordingId), patientId);
      const text: string[] = [], empty: number[] = [];
      for (const [index, part] of parts.entries()) {
        if (request !== epoch.current) return;
        const saved = await bridge.readRecovery(part.id);
        if (request !== epoch.current) return;
        if (saved.patientId !== patientId || saved.recordingId !== recordingId || saved.sequence !== index) throw Error(ui('Recovery identity changed'));
        const response = await transcribeAudio(encodeWav([recoveryPcm(saved.bytes)]), `desktop-recovery-${index + 1}.wav`, patientId, null, true);
        if (response.error) throw Error(ui('Transcription failed at part {part} of {total}. Reconnect and retry; no partial text was imported.', { part: index + 1, total: parts.length }));
        if (response.data?.text?.trim()) text.push(response.data.text.trim()); else empty.push(index + 1);
      }
      if (request !== epoch.current) return;
      if (!text.length) throw Error(ui('No speech was returned. The audio has not been deleted.'));
      setDraft(text.join('\n\n')); setSource(recordingId); setEmptyParts(empty);
    } catch (cause) { if (request === epoch.current) setError(cause instanceof Error ? cause.message : ui('Recovery failed')); }
    finally { operating.current = false; setWorking(false); }
  };
  const discard = async (recordingId: string) => {
    if (!desktop.ready || working || disabled || recordingId === currentRecordingId || operating.current ||
      !window.confirm(ui('Permanently delete these encrypted local audio segments? Confirm the note is saved or this recovery is no longer needed.'))) return;
    operating.current = true; setWorking(true); setError('');
    try { for (const row of rows.filter(row => row.recordingId === recordingId)) await bridge.removeRecovery(row.id); }
    catch { setError(ui('Deletion was not fully confirmed. Refresh and check remaining segments.')); }
    finally { operating.current = false; setWorking(false); setRefreshLocal(n => n + 1); }
  };
  return <section aria-label={ui('Encrypted desktop recovery')} className="space-y-2 rounded border p-3 text-sm">
    <h3 className="font-medium">{ui('Encrypted desktop recovery')}</h3>
    <p>{ui('Audio is saved locally about every 30 seconds, not synced to another device. AI transcription requires reconnection. A crash can lose the unflushed tail; verify the entire visit before using any recovered text.')}</p>
    <p>{ui('Only this signed-in account’s recordings for the selected patient appear here. Audio expires 24 hours after its first segment; deletion runs while the app is open or on its next launch.')}</p>
    <Button type="button" variant="outline" size="sm" disabled={!desktop.ready || working} onClick={() => setRefreshLocal(n => n + 1)}>{ui('Refresh local recovery')}</Button>
    {!consented && <p>{ui('Confirm current AI-recording consent before sending recovered audio for transcription.')}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {groups.map(id => {
      const parts = rows.filter(row => row.recordingId === id);
      return <div key={id} className="flex flex-wrap items-center gap-2 border-t pt-2">
        <span>{ui('{date} · {seconds} seconds · {parts} parts', { date: new Date(parts[0].createdAt).toLocaleString(), seconds: Math.round(parts.reduce((n, row) => n + row.durationSeconds, 0)), parts: parts.length })}</span>
        <Button type="button" size="sm" disabled={!desktop.ready || !consented || disabled || working || id === currentRecordingId || restored.current.has(id)} onClick={() => void recover(id)}>{ui('Transcribe for review')}</Button>
        <Button type="button" size="sm" variant="outline" disabled={!desktop.ready || disabled || working || id === currentRecordingId} onClick={() => void discard(id)}>{ui('Delete local audio')}</Button>
      </div>;
    })}
    {working && <p role="status">{ui('Processing recovery…')}</p>}
    {draft && source && <>
      <p>{ui('Review the patient and every word. This has not been added to the chart. If this recording was already transcribed or attached, discard this duplicate draft instead.')}</p>
      {emptyParts.length > 0 && <p role="alert">{ui('No speech was returned for parts {parts}. Check for missing clinical content.', { parts: emptyParts.join(', ') })}</p>}
      <Textarea aria-label={ui('Recovered transcript for review')} value={draft} onChange={e => setDraft(e.target.value)} />
      <Button type="button" disabled={!desktop.ready || !consented || disabled || working || !draft.trim()} onClick={() => {
        if (!source || restored.current.has(source)) return;
        restored.current.add(source); onRestore(draft.trim()); setDraft(''); setSource(null);
      }}>{ui('Use reviewed transcript in empty visit')}</Button>
      <Button type="button" variant="outline" onClick={() => { setDraft(''); setSource(null); }}>{ui('Discard draft only')}</Button>
    </>}
  </section>;
}
