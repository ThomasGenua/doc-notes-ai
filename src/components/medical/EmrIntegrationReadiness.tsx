import { useState } from 'react';
import { apiGet } from '@/lib/api/client';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';

export function EmrIntegrationReadiness() {
  const ui = useUiTranslation();
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    const result = await apiGet<{ live: boolean; configuredVendors: string[] }>('/interop/emr/readiness');
    setBusy(false);
    setStatus(result.error || result.data?.live !== false ? ui('Could not verify EMR connection status.') : ui('No live EMR connection is configured. Manual export is available; it does not file automatically.'));
  };
  return <div className="space-y-2 text-xs">
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void check()}>{ui('Check live EMR readiness')}</Button>
    {status && <><p role="status">{status}</p><p>{ui('To connect: identify the clinic’s EMR and province, obtain approved sandbox/API access, then qualify patient matching, privacy, reviewed filing and receipts. Do not enter credentials here.')}</p></>}
  </div>;
}
