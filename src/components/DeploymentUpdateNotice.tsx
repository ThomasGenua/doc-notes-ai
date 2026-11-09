import { useEffect, useState, useSyncExternalStore } from 'react';
import { API_URL } from '@/lib/api/client';
import { deploymentDiffers } from '@/lib/deploymentVersion';
import { requestSafeReload, subscribeUpdateSafety, updateSnapshot } from '@/lib/updateSafety';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from './ui/button';

export function DeploymentUpdateNotice() {
  const ui = useUiTranslation();
  const [mismatch, setMismatch] = useState(false), [busy, setBusy] = useState(false);
  const [chunk, blocked] = useSyncExternalStore(subscribeUpdateSafety, updateSnapshot, updateSnapshot).split(':');
  useEffect(() => {
    let active: AbortController | null = null, stopped = false, last = -Infinity;
    const check = async () => {
      if (stopped || active || Date.now() - last < 60_000 || document.visibilityState === 'hidden') return;
      last = Date.now(); active = new AbortController();
      try {
        const response = await fetch(`${API_URL}/version`, { credentials: 'omit', referrerPolicy: 'no-referrer',
          cache: 'no-store', redirect: 'error', signal: AbortSignal.any([active.signal, AbortSignal.timeout(5_000)]) });
        if (!response.ok) return;
        const body: unknown = await response.json();
        if (!stopped) setMismatch(deploymentDiffers(body, typeof __GPTDOC_BUILD__ === 'undefined' ? null : __GPTDOC_BUILD__.revision));
      } catch { /* Old/offline API: unknown, not evidence of a mismatch. */ }
      finally { active = null; }
    };
    void check(); const timer = setInterval(() => void check(), 5 * 60_000);
    const focus = () => void check(); window.addEventListener('focus', focus);
    return () => { stopped = true; active?.abort(); clearInterval(timer); window.removeEventListener('focus', focus); };
  }, []);
  if (!mismatch && chunk !== 'true') return null;
  return <aside role="status" className="border-b bg-amber-50 p-3 text-sm text-slate-900">
    <p>{ui(chunk === 'true' ? 'Part of the app could not load. Your tab has not been reloaded.' : 'This tab and the API are running different builds. Your tab has not been reloaded.')}</p>
    <p>{ui('Finish or discard active audio and save your work before reloading. If the warning remains, contact your operator.')}</p>
    <Button type="button" variant="outline" disabled={blocked === 'true' || busy} onClick={async () => {
      setBusy(true); try { await requestSafeReload(); } finally { setBusy(false); }
    }}>{ui('Reload when ready')}</Button>
  </aside>;
}
