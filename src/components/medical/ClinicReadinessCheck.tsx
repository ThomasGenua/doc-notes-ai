import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useDesktop } from '@/hooks/useDesktop';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { apiPost, checkRealtimeConnection } from '@/lib/api/client';
import { checkBrowserUpload } from '@/lib/clinicUpload';
import { rememberClinicSnapshot, STORAGE_RESULTS, type ClinicSnapshot, type StorageResult } from '@/lib/supportDiagnostics';
import type { CaptureMode } from '@/lib/captureSources';
import { CallAudioCheck } from './CallAudioCheck';

export function ClinicReadinessCheck({ deviceId, mode, enabled }: { deviceId: string | null; mode: CaptureMode; enabled: boolean }) {
  const ui = useUiTranslation(), { user } = useAuth(), desktop = useDesktop();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [snapshot, setSnapshot] = useState<ClinicSnapshot | null>(null);
  const [now, setNow] = useState(Date.now()), [online, setOnline] = useState(navigator.onLine);
  const pending = useRef<AbortController | null>(null), generation = useRef(0);
  const stop = useCallback(() => { ++generation.current; pending.current?.abort(); pending.current = null; setBusy(false); }, []);
  useEffect(() => {
    setSnapshot(null); rememberClinicSnapshot(null);
    const changed = () => { setOnline(navigator.onLine); setSnapshot(null); rememberClinicSnapshot(null); stop(); };
    window.addEventListener('online', changed); window.addEventListener('offline', changed); window.addEventListener('gptdoc:desktop-lock', changed);
    return () => { stop(); window.removeEventListener('online', changed); window.removeEventListener('offline', changed); window.removeEventListener('gptdoc:desktop-lock', changed); };
  }, [user?.id, stop]);
  useEffect(() => { if (!enabled || !open) stop(); }, [enabled, open, stop]);
  useEffect(() => { if (!open) return; const timer = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(timer); }, [open]);

  async function run() {
    if (pending.current || !enabled || !user || !online) return;
    const controller = new AbortController(), request = ++generation.current; pending.current = controller;
    setBusy(true); setSnapshot(null); rememberClinicSnapshot(null);
    const timer = setTimeout(() => controller.abort(), 45_000);
    try {
      // Resolve on abort even if a legacy auth-refresh transport has not returned.
      const cancelled = new Promise<null>(resolve => controller.signal.addEventListener('abort', () => resolve(null), { once: true }));
      const checks = async () => {
        // Complete the API client's normal token refresh before the handshake.
        const api = await apiPost<{ schemaVersion: number; storage: StorageResult }>('/scribe/clinic-check', {}, controller.signal);
        const authRequired = api.error?.status === 401 || api.error?.status === 403;
        const [realtime, browserUpload] = await Promise.all([
          authRequired ? 'auth_required' as const : checkRealtimeConnection(controller.signal),
          api.error || controller.signal.aborted ? 'unavailable' as const : checkBrowserUpload(controller.signal),
        ]);
        return [api, realtime, browserUpload] as const;
      };
      const results = await Promise.race([checks(), cancelled]);
      if (request !== generation.current) return;
      const result: ClinicSnapshot = { checkedAt: new Date().toISOString(),
        api: !results ? 'timeout' : results[0].error ? results[0].error.status === 401 || results[0].error.status === 403 ? 'auth_required' : results[0].error.status === 429 ? 'rate_limited' : 'unavailable' : results[0].data?.schemaVersion === 1 ? 'connected' : 'unavailable',
        storage: results?.[0].data?.schemaVersion === 1 && STORAGE_RESULTS.includes(results[0].data.storage) ? results[0].data.storage : 'unavailable',
        realtime: results?.[1] ?? 'timeout',
        browserUpload: results?.[2] ?? 'unavailable',
      };
      setSnapshot(result); rememberClinicSnapshot(result); setNow(Date.now());
    } catch {
      if (request === generation.current) { const result: ClinicSnapshot = { checkedAt: new Date().toISOString(), api: 'unavailable', storage: 'unavailable', realtime: 'unavailable' }; setSnapshot(result); rememberClinicSnapshot(result); }
    } finally {
      clearTimeout(timer);
      if (request === generation.current) { pending.current = null; setBusy(false); }
    }
  }
  const storage: Record<StorageResult, string> = {
    not_checked: ui('Not checked'), passed: ui('Synthetic write, verification and cleanup passed'),
    not_configured: ui('Storage configuration needs operator attention'), write_failed: ui('Storage write was not confirmed'),
    verify_failed: ui('Stored content could not be verified'), cleanup_failed: ui('Synthetic object cleanup was not confirmed'), unavailable: ui('Storage check unavailable'),
  };
  const connection = (value: ClinicSnapshot['api'] | undefined) => value === 'connected' ? ui('Connected') : value === 'auth_required' ? ui('Sign in again before checking')
    : value === 'rate_limited' ? ui('Wait a minute before trying again') : value === 'timeout' ? ui('Check timed out') : value === 'unavailable' ? ui('Connection unavailable') : ui('Not checked');
  return <details className="rounded border p-3 text-sm" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">{ui('Ready for clinic')}</summary>
    {open && <div className="mt-3 space-y-3">
      <p>{ui('Technical checks only, not approval for clinical use. No patient data or AI provider calls are needed.')}</p>
      <CallAudioCheck key={user?.id} deviceId={deviceId} mode={mode} enabled={enabled} />
      <p>{ui('Connection checks upload fixed synthetic text from this browser, verify it and attempt cleanup. They do not test real audio, transcription accuracy or EMR filing.')}</p>
      {!online && <p role="status">{ui('This device reports being offline. Reconnect before running connection checks.')}</p>}
      {!enabled && <p>{ui('Stop the active encounter operation before running checks.')}</p>}
      <Button type="button" variant="outline" disabled={!enabled || !user || !online || busy} onClick={() => void run()}>{busy ? ui('Checking connections…') : ui('Check connections')}</Button>
      {busy && <Button type="button" variant="ghost" onClick={stop}>{ui('Cancel')}</Button>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2" aria-live="polite">
        <dt>{ui('API connection')}</dt><dd>{connection(snapshot?.api)}</dd>
        <dt>{ui('Server storage')}</dt><dd>{storage[snapshot?.storage ?? 'not_checked']}</dd>
        <dt>{ui('Browser upload')}</dt><dd>{storage[snapshot?.browserUpload ?? 'not_checked']}</dd>
        <dt>{ui('Realtime connection')}</dt><dd>{connection(snapshot?.realtime)}</dd>
        <dt>{ui('Recovery protection')}</dt><dd>{!desktop.available ? ui('Browser: only uploaded audio has server recovery protection') : desktop.error || !desktop.ready ? ui('Desktop recovery is locked or unavailable') : ui('Desktop recovery is unlocked; disk writes have not been tested here')}</dd>
      </dl>
      {snapshot && <p>{ui('Checked at {time}', { time: new Date(snapshot.checkedAt).toLocaleTimeString() })}{now - Date.parse(snapshot.checkedAt) >= 300_000 && <> · {ui('Results are older than five minutes. Run the checks again.')}</>}</p>}
      {snapshot && (snapshot.api !== 'connected' || snapshot.storage !== 'passed' || snapshot.browserUpload !== 'passed' || snapshot.realtime !== 'connected') && <p role="status">{ui('A check needs attention. Retry after checking your connection, or preview the technical report under Report a problem for your operator.')}</p>}
    </div>}
  </details>;
}
