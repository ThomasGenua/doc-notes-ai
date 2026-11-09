import { useLayoutEffect, useRef } from 'react';
import { notifyUpdateSafety, registerReloadBlocker } from '@/lib/updateSafety';

export function useReloadBlocker(blocked: () => boolean): void {
  const current = useRef(blocked); current.current = blocked;
  useLayoutEffect(() => {
    const unregister = registerReloadBlocker(() => current.current());
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!current.current()) return;
      event.preventDefault(); event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => { unregister(); window.removeEventListener('beforeunload', beforeUnload); };
  }, []);
  useLayoutEffect(notifyUpdateSafety);
}
