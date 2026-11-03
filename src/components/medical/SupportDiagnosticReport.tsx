import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useDesktop } from '@/hooks/useDesktop';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { resetSupportSession, supportReport } from '@/lib/supportDiagnostics';

export function SupportDiagnosticReport({ screen }: { screen: 'scribe' | 'note' }) {
  const ui = useUiTranslation(), desktop = useDesktop();
  const [preview, setPreview] = useState<string | null>(null), [failed, setFailed] = useState(false);
  function prepare() {
    setFailed(false);
    setPreview(JSON.stringify(supportReport({ screen, online: navigator.onLine, desktop: desktop.available,
      recoveryReady: desktop.ready, recoveryError: Boolean(desktop.error), userAgent: navigator.userAgent,
      build: typeof __GPTDOC_BUILD__ === 'undefined' ? undefined : __GPTDOC_BUILD__,
    }), null, 2));
  }
  function download() {
    if (!preview) return;
    let url: string | undefined;
    try {
      url = URL.createObjectURL(new Blob([preview], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = 'gptdoc-technical-report.json';
      link.click(); setFailed(false);
    } catch { setFailed(true); }
    finally { if (url) { const released = url; setTimeout(() => URL.revokeObjectURL(released), 1000); } }
  }
  return <section className="space-y-2 border-t pt-3" aria-label={ui('Technical support report')}>
    <h3 className="font-medium">{ui('Technical support report')}</h3>
    <p className="text-sm text-muted-foreground">{ui('Preview a local report of build, connection checks and recent technical failures. No patient identifiers, text, audio, tokens, URLs or raw logs are included. Downloading does not send it to support.')}</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" onClick={prepare}>{ui('Preview technical report')}</Button>
      <Button type="button" variant="ghost" onClick={() => { resetSupportSession(); setPreview(null); setFailed(false); }}>{ui('Clear technical history')}</Button>
    </div>
    {preview && <>
      <pre aria-label={ui('Technical report preview')} tabIndex={0} className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 text-xs">{preview}</pre>
      <Button type="button" variant="outline" onClick={download}>{ui('Download technical report')}</Button>
    </>}
    {failed && <p role="alert">{ui('Download unavailable. You can select and copy the preview instead.')}</p>}
  </section>;
}
