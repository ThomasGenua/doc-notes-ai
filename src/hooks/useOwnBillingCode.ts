import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import { scheduleBillingCode, type BillableService, type ScheduleEntry } from '@/lib/provinces';

/**
 * The code the doctor marked in their own fee schedule for this service, or ''
 * (none marked, still loading, demo mode, or the lookup failed — in every case
 * the screen falls back to the provincial default and the doctor can type one).
 */
export function useOwnBillingCode(service: BillableService, physicianId: string | undefined, disabled = false): string {
  const [code, setCode] = useState('');
  useEffect(() => {
    if (!physicianId || disabled) { setCode(''); return; }
    let live = true;
    void api.from('fee_schedules')
      .select('cpt_code, service_key, payer_id, effective_date, termination_date')
      .eq('physician_id', physicianId)
      .then(({ data, error }) => {
        if (!live) return;
        const today = new Date().toLocaleDateString('en-CA');
        setCode(error || !data ? '' : scheduleBillingCode(data as unknown as ScheduleEntry[], service, today));
      });
    return () => { live = false; };
  }, [service, physicianId, disabled]);
  return code;
}
