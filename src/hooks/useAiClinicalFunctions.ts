import { useEffect, useState } from 'react';
import { fetchAiBoundary } from '@/lib/api/client';

/**
 * Whether the clinical-decision AI functions (treatment suggestions, coding
 * suggestions, patient insights) can run in this deployment.
 *
 * `null` while unknown or if the server cannot say. Callers show the feature
 * only on `true`: the pilot drafts documentation only, the server refuses
 * these with 403 unless AI_CLINICAL_FUNCTIONS_ENABLED is set, and an unknown
 * answer must not put a button on screen that can only fail. One request per
 * page load, shared by every caller.
 */
let pending: Promise<boolean | null> | null = null;

function load(): Promise<boolean | null> {
  pending ??= fetchAiBoundary().then(({ data }) => (data ? data.clinicalFunctionsEnabled === true : null));
  return pending;
}

/** Test seam: forget the shared answer. */
export function resetAiClinicalFunctions(): void {
  pending = null;
}

export function useAiClinicalFunctions(): boolean | null {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void load().then((value) => {
      if (!cancelled) setEnabled(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return enabled;
}
