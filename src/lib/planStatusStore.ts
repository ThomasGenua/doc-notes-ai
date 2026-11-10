import { useSyncExternalStore } from 'react';
import type { BillingStatus } from '@/lib/api/client';

/**
 * The account's plan as the server last reported it, shared by every screen.
 *
 * One copy, because several places need the same answer at once: the standing
 * notice, the scribe deciding whether a recording may start, the Subscription
 * screen. Whoever fetches it (the shell, and the Subscription screen after a
 * payment) puts it here; everything else only reads.
 *
 * Empty until the first answer arrives, and empty again if a fetch fails.
 * Readers treat that as "not known" and let the server decide.
 */
export interface PlanStatusSnapshot {
  status: BillingStatus | null;
  /** True once a fetch has been answered, whichever way. */
  settled: boolean;
}

let snapshot: PlanStatusSnapshot = { status: null, settled: false };
const listeners = new Set<() => void>();

function publish(next: PlanStatusSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

export const planStatusStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  get: (): PlanStatusSnapshot => snapshot,
  set(status: BillingStatus | null): void {
    publish({ status, settled: true });
  },
  /** On sign-out, so the next account never sees the last one's plan. */
  clear(): void {
    publish({ status: null, settled: false });
  },
};

export function usePlanStatus(): PlanStatusSnapshot {
  return useSyncExternalStore(planStatusStore.subscribe, planStatusStore.get, planStatusStore.get);
}
