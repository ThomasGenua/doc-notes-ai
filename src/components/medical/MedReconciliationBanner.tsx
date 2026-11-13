import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle } from 'lucide-react';
import { api } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { ViewType } from '@/types/medical';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';
import { formatUiInstantDate } from '@/lib/clinicTime';
import { isViewEnabled } from '@/lib/viewReadiness';

interface Props {
  patientId?: string;
  onNavigate?: (view: ViewType) => void;
}

export function MedReconciliationBanner({ patientId, onNavigate }: Props) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  const reconciliationShips = isViewEnabled('med-reconciliation');
  const [state, setState] = useState<'loading' | 'ok' | 'stale'>('loading');
  const [loadedPatient, setLoadedPatient] = useState<string | undefined>();
  const [lastDate, setLastDate] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setState('loading'); setLastDate(null); setLoadedPatient(undefined);
    if (!patientId || !reconciliationShips) return;
    (async () => {
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await api
        .from('medication_reconciliations')
        .select('reconciled_at')
        .eq('patient_id', patientId)
        .gte('reconciled_at', sevenDaysAgo)
        .order('reconciled_at', { ascending: false })
        .limit(1);
      if (!current || error) return;
      setLoadedPatient(patientId);
      if (data && data.length > 0) {
        setLastDate(data[0].reconciled_at);
        setState('ok');
      } else {
        setState('stale');
      }
    })();
    return () => { current = false; };
  }, [patientId, reconciliationShips]);

  if (!reconciliationShips || !patientId || loadedPatient !== patientId || state === 'loading') return null;

  if (state === 'ok') {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground px-3 py-2 rounded-md bg-muted/40 border">
        <CheckCircle className="h-3.5 w-3.5 text-success" />
        {ui("Medications reconciled {when}", {
          when: lastDate ? formatUiInstantDate(lastDate, language) : ui("recently"),
        })}
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-md border border-warning/30 bg-warning/10">
      <div className="flex items-center gap-2 text-sm">
        <AlertTriangle className="h-4 w-4 text-warning" />
        <span>{ui("No medication reconciliation in the last 7 days for this patient.")}</span>
      </div>
      <Button size="sm" variant="outline" onClick={() => onNavigate?.('med-reconciliation')}>
        {ui("Reconcile now")}
      </Button>
    </div>
  );
}
