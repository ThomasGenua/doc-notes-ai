import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import type { Patient } from '@/types/medical';
import { fetchPatients, type PatientsClient } from '@/lib/patientRows';

/**
 * The clinician's active charts, every page of them, for a screen that has to
 * choose one. `patients` is null until the first read finishes; a failed read
 * is an error to show and retry, never an empty list — a picker that reads
 * "no patients" because the network dropped sends a clinician off to add
 * somebody who already exists.
 */
export function useActivePatients() {
  const { user } = useAuth();
  // The id, not the object: an effect keyed on the object re-runs whenever the
  // auth provider hands back a new one.
  const userId = user?.id ?? null;
  const [patients, setPatients] = useState<Patient[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!userId) return;
    setError(null);
    // Active charts only: an archived chart is not somebody to write a letter about.
    const { data, error: failure } = await fetchPatients(supabase as unknown as PatientsClient, userId);
    if (failure || !data) {
      setError(failure?.message ?? 'Patients could not be loaded');
      return;
    }
    setPatients(data);
  }, [userId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { patients, error, reload };
}
