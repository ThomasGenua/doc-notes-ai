/** In-memory only. Never copy clinical content into browser storage. */
export interface UnsavedWork {
  dirty: () => boolean;
  save: () => Promise<boolean>;
  discard: () => Promise<void>;
  abandon?: () => void;
  /** Whether the server already holds this work and will offer it back, so that signing out does not lose it. */
  kept?: () => boolean;
}
export function createUnsavedWorkController() {
  const entries = new Map<symbol, UnsavedWork>();
  const listeners = new Set<() => void>();
  let pending: Array<{ action: () => void; resolve: (allowed:boolean) => void }> = [];
  let busy = false, error = false;
  let generation=0;
  const notify = () => listeners.forEach(fn => fn());
  const dirty = () => [...entries.values()].filter(entry => entry.dirty());
  return {
    register(entry: UnsavedWork) { const key=Symbol(); entries.set(key,entry); return () => { entries.delete(key); }; },
    subscribe(fn:()=>void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    getSnapshot: () => `${pending.length>0}:${busy}:${error}`,
    hasDirty: () => dirty().length>0,
    /** Work that would be gone if the session ended now. */
    wouldBeLost: () => dirty().some(entry => !entry.kept?.()),
    /** Work nobody has saved, held on the server for its author to come back to. */
    hasKept: () => dirty().some(entry => entry.kept?.()),
    /** Security logout/expiry must not be delayed by a clinical editor. */
    abandon() { generation++;busy=false;for(const entry of entries.values())entry.abandon?.();entries.clear();const queue=pending;pending=[];error=false;notify();queue.forEach(p=>p.resolve(false)); },
    request(action:()=>void):Promise<boolean> {
      if (!dirty().length && !pending.length) { action(); return Promise.resolve(true); }
      return new Promise(resolve => { pending.push({action,resolve}); error=false; notify(); });
    },
    async decide(choice:'stay'|'save'|'discard') {
      if (busy) return;
      if (choice==='stay') { const queue=pending; pending=[]; error=false; notify(); queue.forEach(p=>p.resolve(false)); return; }
      const mine=generation;
      busy=true; error=false; notify();
      try {
        for (const entry of dirty()) {
          if (choice==='save') { const saved=await entry.save();if(mine!==generation)return;if (!saved) { error=true; return; } }
          else await entry.discard();
          if(mine!==generation)return;
        }
        // Another writer may have edited during an asynchronous save.
        if (dirty().length) { error=true; return; }
        const queue=pending; pending=[];
        for (const item of queue) { item.action(); item.resolve(true); }
      } catch { if(mine===generation)error=true; }
      finally { if(mine===generation){busy=false;notify();} }
    },
  };
}
export const unsavedWork = createUnsavedWorkController();
