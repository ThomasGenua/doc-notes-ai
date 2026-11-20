import { useEffect, useRef, useState } from 'react';
import { readRegister, type Register } from '@/lib/guidanceRegister';

/** Only a visible, open panel polls. Never keep a last-known-good approval
 * through an error, local clock rollover, disconnect, or return from sleep. */
export function useGuidanceRegister(open: boolean) {
  const [snapshot,setSnapshot]=useState<Register|null>(null);
  const highest=useRef(0n);
  useEffect(()=>{
    setSnapshot(null);
    if(!open) return;
    let active=true, ticket=0, timer=0, timeout=0, controller: AbortController|undefined;
    function reset() {
      ticket++; window.clearTimeout(timer); window.clearTimeout(timeout); controller?.abort(); setSnapshot(null);
    }
    async function refresh() {
      reset();
      if (!active || document.visibilityState==='hidden' || navigator.onLine===false) return;
      const seq=ticket; const current=new AbortController(); controller=current;
      timeout=window.setTimeout(()=>current.abort(),4_000);
      let delay=30_000;
      try {
        const next=await readRegister(current.signal);
        if (active && seq===ticket && !current.signal.aborted && next && next.revision>=highest.current && Date.now()<next.deadline) {
          highest.current=next.revision; setSnapshot(next); delay=next.deadline-Date.now();
        }
      } catch { /* Fail closed. Publication links are still available. */ }
      finally {
        if(active && seq===ticket){window.clearTimeout(timeout); timer=window.setTimeout(refresh,Math.max(1,delay));}
      }
    }
    void refresh();
    window.addEventListener('focus',refresh); window.addEventListener('online',refresh);
    window.addEventListener('offline',reset); window.addEventListener('pageshow',refresh);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{active=false;reset();window.removeEventListener('focus',refresh);window.removeEventListener('online',refresh);
      window.removeEventListener('offline',reset);window.removeEventListener('pageshow',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[open]);
  return open && snapshot && Date.now()<snapshot.deadline ? snapshot : null;
}
