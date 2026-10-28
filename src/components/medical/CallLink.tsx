import { forwardRef, useState, type ReactNode, type MouseEvent } from 'react';
import { desktopBridge } from '@/lib/desktop';
import { safeCallLink } from '@/lib/virtualVisit';
import { useUiTranslation } from '@/hooks/useUiTranslation';

/** Browser link stays a normal link. Native navigation remains contained. */
export const CallLink = forwardRef<HTMLAnchorElement, {
  href: string; children: ReactNode; className?: string; 'aria-label'?: string;
}>(function CallLink({ href, children, ...props }, ref) {
  const ui = useUiTranslation();
  const [failed, setFailed] = useState(false);
  const url = safeCallLink(href);
  if (!url) return null;
  const open = async (event: MouseEvent<HTMLAnchorElement>) => {
    const bridge = desktopBridge();
    if (!bridge) return;
    event.preventDefault(); setFailed(false);
    try {
      if (!bridge.openCall) throw new Error('Desktop update required');
      await bridge.openCall(url);
    } catch { setFailed(true); }
  };
  return <>
    <a {...props} ref={ref} href={url} target="_blank" rel="noopener noreferrer" onClick={event => void open(event)} onAuxClick={event => { if (desktopBridge()) event.preventDefault(); }}>{children}</a>
    {failed && <span role="alert" className="text-xs text-destructive">{ui('The call link could not be opened. Unlock the desktop app and try again.')}</span>}
  </>;
});
