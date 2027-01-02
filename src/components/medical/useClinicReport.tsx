import { useState, useRef, useCallback, useEffect } from 'react';
import { RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
export const centrePath = (action: string) => 'clinic-outcomes/centre-' + action;

export const stamp = (at: string) => new Date(at).toLocaleString();
export function useReport<T extends object>(path: string, body: object, watch = false) {
  const ui = useUiTranslation(),
    key = JSON.stringify(body),
    scope = path + key;
  const { run, busy, error } = useWorkflowClient(scope);
  const sequence = useRef(0);
  const [result, set] = useState<{ scope: string; data: T | null; unavailable: boolean }>();
  const current = result?.scope === scope ? result : undefined;
  const submit = useCallback(
    async (endpoint: string, payload: object, retain = false) => {
      const ticket = ++sequence.current;
      const value = await run<T | { clinic: null }>(endpoint, payload);
      if (ticket !== sequence.current) return;
      if (value && 'clinic' in value && value.clinic === null) set({ scope, data: null, unavailable: true });
      else if (value || !retain) set({ scope, data: value as T | null, unavailable: false });
    },
    [scope, run],
  );
  const reload = useCallback(() => submit(path, JSON.parse(key)), [key, path, submit]);
  useEffect(() => {
    void reload();
    if (!watch) return;
    const sync = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    const timer = setInterval(sync, 60000);
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [reload, watch]);
  const status = (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" type="button" size="sm" disabled={busy} onClick={() => void reload()}>
        <RotateCw className="mr-2 size-3" aria-hidden />
        {ui('Refresh')}
      </Button>
      {busy && <span role="status">{ui('Working…')}</span>}
      {error && <span role="alert">{error}</span>}
      {current?.unavailable && <span role="status">{ui('No active clinic')}</span>}
    </div>
  );
  return { data: current?.data, busy, error, submit, reload, status };
}
