import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAuth } from './useAuth';
import { desktopBridge } from '@/lib/desktop';
import { API_URL } from '@/lib/api/client';

const DesktopContext = createContext({ available: false, ready: false, error: '', unlock: async () => {} });
export const useDesktop = () => useContext(DesktopContext);

export function DesktopProvider({ children }: { children: ReactNode }) {
  const bridge = desktopBridge(); const { session, user } = useAuth();
  const [ready, setReady] = useState(false), [error, setError] = useState('');
  const generation = useRef(0); const locked = useRef(false);
  const unlock = useCallback(async () => {
    if (!bridge || !session || !user) return;
    const request = ++generation.current; setReady(false); setError('');
    try {
      // Main verifies its configured API, independently of renderer claims.
      const capabilities = await bridge.capabilities();
      if (capabilities.apiOrigin !== new URL(API_URL).origin) throw Error('Desktop API configuration does not match the web app');
      const verified = await bridge.bindSession(session.access_token);
      if (request !== generation.current) return;
      if (verified.userId !== user.id) throw Error('Account mismatch');
      locked.current = false; setReady(true);
    } catch {
      if (request === generation.current) setError('Desktop recovery is locked or unavailable. Reconnect and unlock before recording.');
    }
  }, [bridge, session, user]);
  useEffect(() => {
    if (!bridge) return;
    if (!session) { ++generation.current; setReady(false); void bridge.lock(); return; }
    if (!locked.current) void unlock();
  }, [bridge, session, unlock]);
  useEffect(() => {
    if (!bridge) return;
    const offLock = bridge.onLock(() => {
      ++generation.current; locked.current = true; setReady(false);
      window.dispatchEvent(new Event('gptdoc:desktop-lock'));
    });
    const offShortcut = bridge.onShortcut(() => {
      // Focus an existing scribe; never start capture from a global keypress.
      document.querySelector<HTMLElement>('[data-scribe-recording]')?.focus();
      window.dispatchEvent(new Event('gptdoc:desktop-shortcut'));
    });
    const offError = bridge.onRecoveryError(() => setError('Local recovery maintenance failed. Do not rely on recovery until the storage issue is resolved.'));
    return () => { offLock(); offShortcut(); offError(); };
  }, [bridge]);
  return <DesktopContext.Provider value={{ available: Boolean(bridge), ready, error, unlock }}>
    {bridge && <aside aria-label="Desktop development status" className="border-b bg-muted px-4 py-2 text-sm">
      <span>Desktop development build · {ready ? 'encrypted local recovery unlocked' : 'recovery locked'} · no automatic updates.</span>
      <span className="ml-2">Ctrl/Cmd+Shift+Space focuses the open scribe; recording still requires a click.</span>
      {!ready && user && <button className="ml-3 underline" onClick={() => void unlock()}>Unlock online</button>}
      {error && <p role="alert">{error}</p>}
      <span className="sr-only">API: {API_URL}</span>
    </aside>}
    {bridge ? <div hidden={Boolean(user && !ready)}>{children}</div> : children}
  </DesktopContext.Provider>;
}
